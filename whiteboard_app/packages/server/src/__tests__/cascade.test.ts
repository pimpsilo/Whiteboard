import { describe, it, expect, afterAll } from 'vitest';
import { BoardStore } from '../store.js';
import { SqliteDb } from '../db.js';
import { defaultStyle, defaultTimer, type Shape } from '@wb/shared';
import { rmSync } from 'node:fs';

/**
 * B3 Sync & Persistence — extended coverage for the three durability guarantees:
 *   1. LWW rev ordering (monotonic, server-sequenced, last write wins)
 *   2. op-log catch-up via opsSince(sinceRev) — the reconnect pull path
 *   3. connector cascade-delete (Decision #1) applied server-side in the store
 *
 * NOTE: These tests are written and ready but have NOT been executed here (no npm in this
 * environment). Run with `npm --workspace @wb/server test` / `vitest`.
 */

const DBFILE = './data/test-cascade.db';
function freshStore() { return new BoardStore(new SqliteDb('sqlite://' + DBFILE)); }
afterAll(() => { try { rmSync(DBFILE, { force: true }); } catch {} });

const base = (over: Partial<Shape>): Shape => ({
  id: 'x', type: 'rect', x: 0, y: 0, width: 10, height: 10, rotation: 0,
  zIndex: 0, parentId: null, style: defaultStyle(), ...over,
} as Shape);

function connector(id: string, fromId: string | undefined, toId: string | undefined): Shape {
  return base({ id, type: 'connector', width: 0, height: 0,
    from: fromId ? { shapeId: fromId, port: 'E' } : { x: 0, y: 0 },
    to: toId ? { shapeId: toId, port: 'W' } : { x: 50, y: 50 },
    routing: 'elbow' });
}

describe('LWW rev ordering', () => {
  it('assigns strictly increasing, contiguous revs and keeps the last write', () => {
    const store = freshStore();
    const r1 = store.applyOp('ord', { kind: 'upsert', shape: base({ id: 'a', text: 'v1' }) });
    const r2 = store.applyOp('ord', { kind: 'upsert', shape: base({ id: 'a', text: 'v2' }) });
    const r3 = store.applyOp('ord', { kind: 'upsert', shape: base({ id: 'b', text: 'b1' }) });
    expect(r2).toBe(r1 + 1);
    expect(r3).toBe(r2 + 1);
    const shapes = store.snapshot('ord').shapes;
    expect(shapes.find(s => s.id === 'a')!.text).toBe('v2'); // last writer wins
    expect(store.snapshot('ord').rev).toBe(r3);
  });
});

describe('op-log catch-up (pull / opsSince)', () => {
  it('returns only ops strictly newer than sinceRev, in rev order', () => {
    const store = freshStore();
    const revs = [0, 1, 2].map(i =>
      store.applyOp('pull', { kind: 'upsert', shape: base({ id: 'p' + i }) }));
    const all = store.opsSince('pull', 0);
    expect(all.map(o => o.rev)).toEqual(revs);                 // full catch-up from 0
    const tail = store.opsSince('pull', revs[0]);              // reconnect at first rev
    expect(tail.map(o => o.rev)).toEqual(revs.slice(1));       // only missed ops
    expect(store.opsSince('pull', revs[revs.length - 1])).toHaveLength(0); // up to date
  });
});

describe('connector cascade-delete (Decision #1)', () => {
  it('deletes connectors bound to a deleted shape and sequences them as their own ops', () => {
    const store = freshStore();
    store.applyOp('cas', { kind: 'upsert', shape: base({ id: 'n1' }) });
    store.applyOp('cas', { kind: 'upsert', shape: base({ id: 'n2' }) });
    store.applyOp('cas', { kind: 'upsert', shape: connector('c1', 'n1', 'n2') }); // bound n1->n2
    store.applyOp('cas', { kind: 'upsert', shape: connector('c2', 'n2', undefined) }); // bound to n2 only
    store.applyOp('cas', { kind: 'upsert', shape: connector('c3', undefined, undefined) }); // free-floating

    const before = store.snapshot('cas').rev;
    const applied = store.applyOps('cas', { kind: 'delete', id: 'n1' });

    // Primary delete + one cascade delete for the connector bound to n1.
    expect(applied.map(a => a.op)).toEqual([
      { kind: 'delete', id: 'n1' },
      { kind: 'delete', id: 'c1' },
    ]);
    // Each cascade op gets its own sequential server rev.
    expect(applied.map(a => a.rev)).toEqual([before + 1, before + 2]);

    const ids = store.snapshot('cas').shapes.map(s => s.id);
    expect(ids).not.toContain('n1');
    expect(ids).not.toContain('c1'); // cascaded
    expect(ids).toContain('c2');     // still bound to the surviving n2
    expect(ids).toContain('c3');     // free-floating, untouched
  });

  it('emits cascade ops into the op-log so reconnecting peers converge via pull', () => {
    const store = freshStore();
    store.applyOp('cas2', { kind: 'upsert', shape: base({ id: 'm1' }) });
    store.applyOp('cas2', { kind: 'upsert', shape: connector('k1', 'm1', undefined) });
    const sinceRev = store.snapshot('cas2').rev;
    store.applyOps('cas2', { kind: 'delete', id: 'm1' });

    const missed = store.opsSince('cas2', sinceRev);
    expect(missed.map(o => o.op)).toEqual([
      { kind: 'delete', id: 'm1' },
      { kind: 'delete', id: 'k1' },
    ]);
  });

  it('deletes a connector bound on either end (from OR to)', () => {
    const store = freshStore();
    store.applyOp('cas3', { kind: 'upsert', shape: base({ id: 'left' }) });
    store.applyOp('cas3', { kind: 'upsert', shape: base({ id: 'right' }) });
    store.applyOp('cas3', { kind: 'upsert', shape: connector('e1', 'left', 'right') });
    // delete the `to` end target -> connector still dangles -> cascade
    const applied = store.applyOps('cas3', { kind: 'delete', id: 'right' });
    expect(applied.map(a => a.op)).toContainEqual({ kind: 'delete', id: 'e1' });
    expect(store.snapshot('cas3').shapes.map(s => s.id)).not.toContain('e1');
  });
});

describe('timer ops stay derived-expiry-friendly (Decision #4)', () => {
  it('persists only idle|running|paused and coerces an illegal/derived state', () => {
    const store = freshStore();
    const running = { ...defaultTimer(60000), state: 'running' as const, endsAt: Date.now() + 60000 };
    store.applyOp('tmr', { kind: 'timer', timer: running });
    expect(store.snapshot('tmr').timer.state).toBe('running');

    // A malformed client sends a derived 'expired' state — must be normalized before storage.
    store.applyOp('tmr', { kind: 'timer', timer: { ...running, state: 'expired' as any, endsAt: Date.now() - 1 } });
    const stored = store.snapshot('tmr').timer;
    expect(['idle', 'running', 'paused']).toContain(stored.state);
    expect(stored.state).toBe('idle');
    expect(stored.endsAt).toBeNull();
  });
});
