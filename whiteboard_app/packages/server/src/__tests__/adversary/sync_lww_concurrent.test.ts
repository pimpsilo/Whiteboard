/**
 * ADVERSARY A1 (Sync/Concurrency) — Finding SY-1.
 *
 * CHARTER ITEM 1: two clients upsert the SAME shape concurrently — the
 * server-sequenced LWW must converge AND a stale-rev op must be dropped.
 *
 * Oracle clauses:
 *  - protocol.ts:  ServerMsg 'op' — "apply idempotently; drop stale revs".
 *  - ARCHITECTURE.md §Collaboration: "Per-shape last-writer-wins, server-sequenced.
 *      A shape is atomic: concurrent edits to the same shape are ordered by the
 *      server and the last write to land wins. Clients apply ops optimistically …,
 *      then reconcile against the server's sequenced `rev`."
 *  - protocol.ts DocOp carries an optional `rev?` — the hook by which a client
 *      declares the base revision its edit was computed against, so the server can
 *      reject an edit built on a stale view.
 *
 * DEFECT UNDER TEST:
 *  store.applyOps() assigns a fresh monotonic rev to EVERY incoming op and never
 *  inspects the client-supplied op.rev. There is therefore no stale-rev rejection:
 *  a client that computed its edit against rev N and submits it AFTER another
 *  client already advanced the shape to rev N+1 still "wins" unconditionally,
 *  clobbering the newer state. True server-sequenced LWW must be able to DROP a
 *  write whose declared base rev is older than the shape's current rev (or at
 *  minimum expose a convergence/rev contract that lets peers drop it). This test
 *  encodes that secure expectation and FAILS today.
 *
 * NOTE (expose-only): we assert the SECURE behaviour; no fix is applied.
 *
 * Run: cd packages/server && npx vitest run src/__tests__/adversary/sync_lww_concurrent.test.ts
 */
import { describe, it, expect, afterAll } from 'vitest';
import { BoardStore } from '../../store.js';
import { SqliteDb } from '../../db.js';
import { defaultStyle, type Shape } from '@wb/shared';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'wb-a1-lww-'));
const db = new SqliteDb('sqlite://' + join(dir, 'lww.db'));
const store = new BoardStore(db);
afterAll(() => { try { db.close(); } catch {} ; try { rmSync(dir, { recursive: true, force: true }); } catch {} });

function shape(id: string, text: string, x = 0): Shape {
  return {
    id, type: 'sticky', x, y: 0, width: 100, height: 100,
    rotation: 0, zIndex: 0, parentId: null, style: defaultStyle(), text,
  } as Shape;
}

describe('A1 · server-sequenced LWW convergence + stale-rev drop', () => {
  const boardId = 'lww-board';

  // ─── FINDING SY-1a · P1 · convergence: last write to LAND wins, rev is monotonic ───
  it('[P1][SY-1a] concurrent upserts of one shape converge; rev is strictly monotonic', () => {
    // Clients A and B both start from the same base snapshot (rev R0) and each
    // optimistically upsert the SAME shape id with different content.
    const a = store.applyOp(boardId, { kind: 'upsert', shape: shape('S1', 'from-A', 10) }, 'userA');
    const b = store.applyOp(boardId, { kind: 'upsert', shape: shape('S1', 'from-B', 20) }, 'userB');

    // Server sequencing: B landed after A, so revs must be strictly increasing.
    expect(b).toBeGreaterThan(a);

    // Convergence: the single persisted shape reflects the LAST write to land (B),
    // and there is exactly one shape with that id (atomic per-shape replace, not dup).
    const snap = store.snapshot(boardId);
    const matches = snap.shapes.filter((s) => s.id === 'S1');
    expect(matches.length).toBe(1);
    expect(matches[0].text).toBe('from-B');
    expect(matches[0].x).toBe(20);
    expect(snap.rev).toBe(b);
  });

  // ─── FINDING SY-1b · P1 · a STALE-rev op must be dropped (not clobber newer state) ───
  it('[P1][SY-1b] an op declaring a stale base rev must be dropped, not applied', () => {
    const id = 'S2';
    // Baseline write establishes the shape at some rev R1.
    store.applyOp(boardId, { kind: 'upsert', shape: shape(id, 'v1') }, 'userA');

    // A newer write advances the shape to the current head rev R2.
    const r2 = store.applyOp(boardId, { kind: 'upsert', shape: shape(id, 'v2-NEWEST') }, 'userB');
    expect(store.snapshot(boardId).shapes.find((s) => s.id === id)?.text).toBe('v2-NEWEST');

    // Now a slow client submits an edit it computed against the OLD base rev R1
    // (rev deliberately < current head). Per the protocol's "drop stale revs"
    // contract this write is stale and MUST NOT overwrite 'v2-NEWEST'.
    const staleBaseRev = r2 - 1;
    try {
      store.applyOp(boardId, { kind: 'upsert', shape: shape(id, 'v1-LATE-CLOBBER'), rev: staleBaseRev }, 'userA');
    } catch {
      /* acceptable: server may reject by throwing */
    }

    const head = store.snapshot(boardId).shapes.find((s) => s.id === id);
    // SECURE EXPECTATION: the stale write was dropped; newest content survives.
    // CURRENT BEHAVIOUR: applyOps ignores op.rev and clobbers → this FAILS.
    expect(head?.text).toBe('v2-NEWEST');
  });

  // ─── FINDING SY-1c · P2 · idempotent re-apply: resending the same op must not duplicate ───
  it('[P2][SY-1c] re-delivering an already-applied op is idempotent (no state churn/dup)', () => {
    const id = 'S3';
    const op = { kind: 'upsert', shape: shape(id, 'once') } as const;
    const r1 = store.applyOp(boardId, op, 'userA');

    // The same logical op redelivered (network retransmit / outbox replay) should
    // be idempotent per protocol.ts ("apply idempotently"). A correct server keys
    // idempotency off a client op id; today each call mints a brand-new rev, so the
    // op-log grows and rev advances for a semantically-duplicate write.
    const r2 = store.applyOp(boardId, op, 'userA');

    const snap = store.snapshot(boardId);
    expect(snap.shapes.filter((s) => s.id === id).length).toBe(1); // no dup shape (passes)
    // SECURE EXPECTATION: an idempotent redelivery does not advance the head rev.
    // CURRENT BEHAVIOUR: r2 === r1 + 1 → FAILS, proving no idempotency key exists.
    expect(r2).toBe(r1);
  });
});
