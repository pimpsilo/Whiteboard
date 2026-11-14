/**
 * ADVERSARY A4 — Server-side sync convergence, cascade replay, and timer authority.
 *
 * Drives the REAL BoardStore (store.ts) + SqliteDb (db.ts) exactly as index.ts does on a
 * 'op' message. Each test encodes the CONVERGENT / AUTHORITATIVE expectation mandated by the
 * oracle and therefore FAILS against the current scaffold, pinpointing the consistency defect.
 * No fixes applied (expose-only charter).
 *
 * Oracle clauses:
 *  - ARCHITECTURE.md §Collaboration: "Per-shape last-writer-wins, server-sequenced … converges
 *    identically" for live AND reconnecting clients.
 *  - Decision #1: deleting a shape bound to a connector deletes the connector (no dangling).
 *  - build prompt §Feature 4: timer "driven by an authoritative server timestamp … clients compute
 *    remaining from endsAt, not by counting locally, so late-joiners and reconnects stay in sync."
 *  - shared/types.ts timerRemainingMs: running => Math.max(0, endsAt - now).
 *
 * Run: cd packages/server && npx vitest run src/__tests__/adversary/sync_convergence_cascade.test.ts
 */
import { describe, it, expect, afterAll } from 'vitest';
import { BoardStore } from '../../store.js';
import { SqliteDb } from '../../db.js';
import { defaultStyle, timerRemainingMs, type DocOp, type Shape } from '@wb/shared';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'wb-a4-conv-'));
const dbFile = join(dir, 'conv.db');
const db = new SqliteDb('sqlite://' + dbFile);
const store = new BoardStore(db);
afterAll(() => { try { db.close(); } catch {} ; try { rmSync(dir, { recursive: true, force: true }); } catch {} });

const shape = (id: string, over: Partial<Shape> = {}): Shape => ({
  id, type: 'sticky', x: 0, y: 0, width: 10, height: 10,
  rotation: 0, zIndex: 0, parentId: null, style: defaultStyle(), text: id, ...over,
} as Shape);

const connector = (id: string, fromId: string, toId: string): Shape => ({
  id, type: 'connector', x: 0, y: 0, width: 0, height: 0, rotation: 0, zIndex: 0,
  parentId: null, style: defaultStyle(),
  from: { shapeId: fromId, port: 'E' }, to: { shapeId: toId, port: 'W' }, routing: 'elbow',
} as Shape);

/** Apply an op the way index.ts does, returning the applied (op,rev) list. */
const apply = (board: string, op: DocOp, user = 'owner') => store.applyOps(board, op, user);

/**
 * White-box read of the store's INTERNAL z-order array and shape map for a board. The convergence
 * invariant lives here, NOT in snapshot(): snapshot() maps `order -> map` and `.filter(Boolean)`,
 * which silently MASKS ghost ids (order entries with no live shape) and dropped ids (live shapes
 * missing from order). To assert the invariant we must inspect the stored order directly.
 * (Same white-box technique A2's tests use via `(store as any)` / `(db as any).db`.)
 */
function storedOrder(boardId: string): string[] {
  store.snapshot(boardId); // force hydrate
  return ((store as any).order.get(boardId) as string[]) ?? [];
}
function liveShapeIds(boardId: string): Set<string> {
  store.snapshot(boardId);
  const map = (store as any).shapes.get(boardId) as Map<string, Shape> | undefined;
  return new Set(map ? [...map.keys()] : []);
}

describe('A4 · server convergence (per-shape LWW, server-sequenced)', () => {
  // ─── REGRESSION · the parts that ARE correct, locked in ─────────────────────────────
  it('[regression] upsert is idempotent by id (re-applying same id does not duplicate)', () => {
    const b = 'reg-idemp';
    apply(b, { kind: 'upsert', shape: shape('a') });
    apply(b, { kind: 'upsert', shape: shape('a', { text: 'a2' }) });
    const snap = store.snapshot(b);
    expect(snap.shapes.filter((s) => s.id === 'a').length).toBe(1);
    expect(snap.shapes.find((s) => s.id === 'a')!.text).toBe('a2'); // last writer wins
  });

  it('[regression] live delete of a bound shape cascades its connector (Decision #1)', () => {
    const b = 'reg-cascade';
    apply(b, { kind: 'upsert', shape: shape('n1') });
    apply(b, { kind: 'upsert', shape: shape('n2') });
    apply(b, { kind: 'upsert', shape: connector('c1', 'n1', 'n2') });
    const applied = apply(b, { kind: 'delete', id: 'n1' });
    // primary delete + cascade delete of c1, both server-sequenced
    const deletedIds = applied.filter((a) => a.op.kind === 'delete').map((a) => (a.op as any).id);
    expect(deletedIds).toContain('n1');
    expect(deletedIds).toContain('c1');
    expect(store.snapshot(b).shapes.some((s) => s.id === 'c1')).toBe(false);
  });

  // ─── CV-1 · P1 · reorder concurrent with create/delete desyncs order vs shape set ───
  it('[P1][CV-1] after reorder∥create, z-order must list every live shape exactly once', () => {
    const b = 'cv1';
    // Initial set a,b,c all present and ordered.
    apply(b, { kind: 'upsert', shape: shape('a') });
    apply(b, { kind: 'upsert', shape: shape('b') });
    apply(b, { kind: 'upsert', shape: shape('c') });

    // Peer Y creates 'd' (optimistically) — server sequences it.
    apply(b, { kind: 'upsert', shape: shape('d') });
    // Peer X, who captured z-order BEFORE 'd' existed, sends a full-array reorder that OMITS 'd'
    // (classic concurrent-edit interleaving). Server applies it as whole-array LWW.
    apply(b, { kind: 'reorder', order: ['c', 'b', 'a'] });

    const order = storedOrder(b);
    const live = liveShapeIds(b);
    // 'd' is still a live shape — the whole-array reorder does not touch the shape map.
    expect(live.has('d')).toBe(true);
    // CONVERGENT EXPECTATION: stored z-order is a PERMUTATION of the live shape set — every live
    // shape appears exactly once. Today 'd' is absent from `order`, so it can never render and is
    // lost on the next compacted snapshot. (snapshot() masks this by filtering Boolean.)
    const counts = order.reduce<Record<string, number>>((m, id) => ((m[id] = (m[id] ?? 0) + 1), m), {});
    for (const id of ['a', 'b', 'c', 'd']) expect(counts[id]).toBe(1);
    expect(order.length).toBe(live.size);
  });

  it('[P1][CV-1b] reorder must not resurrect a concurrently-deleted id into z-order', () => {
    const b = 'cv1b';
    apply(b, { kind: 'upsert', shape: shape('x') });
    apply(b, { kind: 'upsert', shape: shape('y') });
    // Peer Y deletes 'x'.
    apply(b, { kind: 'delete', id: 'x' });
    // Peer X (stale) reorders with 'x' still in its captured order.
    apply(b, { kind: 'reorder', order: ['x', 'y'] });

    const order = storedOrder(b);
    const live = liveShapeIds(b);
    // CONVERGENT EXPECTATION: stored z-order references only live shapes — the ghost 'x' must not
    // linger. snapshot() hides it (filters Boolean), but the stored `order` keeps 'x', wasting a
    // z-slot and mis-seating future inserts — a latent divergence between order and shape set.
    expect(order).not.toContain('x');
    expect(order.length).toBe(live.size); // exactly the live shapes, no ghosts
  });

  // ─── CV-2 · P1 · cascade not applied to a connector upserted AFTER endpoint delete ──
  it('[P1][CV-2] a connector bound to an already-deleted shape must not persist dangling', () => {
    const b = 'cv2';
    apply(b, { kind: 'upsert', shape: shape('p') });
    apply(b, { kind: 'upsert', shape: shape('q') });
    apply(b, { kind: 'delete', id: 'p' });               // p is gone
    // Offline/late op (replayed on reconnect, sequenced after the delete): a connector bound to p.
    apply(b, { kind: 'upsert', shape: connector('c', 'p', 'q') });

    const snap = store.snapshot(b);
    const conn = snap.shapes.find((s) => s.id === 'c');
    const present = (id?: string) => !!id && snap.shapes.some((s) => s.id === id);
    // INVARIANT (Decision #1): no connector may reference a missing endpoint.
    // Current store only cascades at delete-time, so this connector dangles forever.
    const danglesOnMissing = !!conn && (!present(conn.from?.shapeId) || !present(conn.to?.shapeId));
    expect(danglesOnMissing).toBe(false);
  });

  // ─── CV-3 · P2 · reorder replay trusts unvalidated persisted order ──────────────────
  it('[P2][CV-3] z-order must never hold a ghost id from a stale/corrupt reorder', () => {
    const b = 'cv3';
    apply(b, { kind: 'upsert', shape: shape('m') });
    apply(b, { kind: 'upsert', shape: shape('n') });
    // A reorder that names an id ('zz') that was never a live shape (corrupt/stale client).
    apply(b, { kind: 'reorder', order: ['zz', 'n', 'm'] });
    const order = storedOrder(b);
    // CONVERGENT EXPECTATION: a reorder must be reconciled against the live shape set before it is
    // stored — 'zz' (never a live shape) must never enter z-order. Today it is stored verbatim and
    // only masked at snapshot() read time; it is then persisted into the next compacted snapshot.
    expect(order).not.toContain('zz');
    expect(new Set(order)).toEqual(new Set(['m', 'n']));
  });
});

describe('A4 · shared timer authority', () => {
  // ─── SC-4 · P1 · endsAt must be server-stamped, not client-supplied ─────────────────
  it('[P1][SC-4] running-timer op: server must re-derive endsAt from ITS clock', () => {
    const b = 'timer-skew';
    const CLIENT_SKEW_MS = 5 * 60_000; // client clock is 5 min ahead of the server
    const durationMs = 60_000;
    // Client computes endsAt against its own (skewed) wall clock.
    const clientNow = Date.now() + CLIENT_SKEW_MS;
    const clientEndsAt = clientNow + durationMs;

    apply(b, { kind: 'timer', timer: { durationMs, endsAt: clientEndsAt, state: 'running', remainingMs: durationMs } });

    const stored = store.snapshot(b).timer;
    // Every OTHER participant (and the server) computes remaining against the SERVER clock:
    const serverNow = Date.now();
    const remainingSeenByPeers = timerRemainingMs(stored, serverNow);

    // AUTHORITATIVE EXPECTATION: remaining ≈ durationMs (±2s for test latency), because the
    // server should have re-stamped endsAt = serverNow + durationMs. Today it stores the skewed
    // client endsAt verbatim, so peers see ~duration + skew (≈ 6 min) — a gross desync.
    expect(Math.abs(remainingSeenByPeers - durationMs)).toBeLessThan(2000);
  });

  it('[regression] paused timer keeps remainingMs and clears endsAt (already correct)', () => {
    const b = 'timer-pause';
    apply(b, { kind: 'timer', timer: { durationMs: 60_000, endsAt: null, state: 'paused', remainingMs: 42_000 } });
    const t = store.snapshot(b).timer;
    expect(t.state).toBe('paused');
    expect(timerRemainingMs(t, Date.now())).toBe(42_000);
  });
});
