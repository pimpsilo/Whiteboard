import { describe, it, expect, afterAll } from 'vitest';
import { BoardStore } from '../store.js';
import { SqliteDb } from '../db.js';
import { defaultStyle } from '@wb/shared';
import { rmSync } from 'node:fs';

const DBFILE = './data/test-lww.db';
const store = new BoardStore(new SqliteDb('sqlite://' + DBFILE));
afterAll(() => { try { rmSync(DBFILE, { force: true }); } catch {} });

describe('per-shape LWW store (DB-backed)', () => {
  it('increments rev and last write wins', () => {
    const base = { type: 'rect', x: 0, y: 0, width: 10, height: 10, rotation: 0, zIndex: 0, parentId: null, style: defaultStyle() } as any;
    const r1 = store.applyOp('b', { kind: 'upsert', shape: { ...base, id: 'x', text: 'a' } });
    const r2 = store.applyOp('b', { kind: 'upsert', shape: { ...base, id: 'x', text: 'b' } });
    expect(r2).toBe(r1 + 1);
    expect(store.snapshot('b').shapes.find(s => s.id === 'x')!.text).toBe('b');
  });

  it('persists the op-log for catch-up (pull)', () => {
    const ops = store.opsSince('b', 0);
    expect(ops.length).toBeGreaterThanOrEqual(2);
    expect(ops[0].rev).toBe(1);
  });
});
