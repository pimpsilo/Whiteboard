/**
 * ADVERSARY A1 (Sync/Concurrency) — Finding SY-3.
 *
 * CHARTER ITEM 3: pull(sinceRev) must return the correct delta AFTER a snapshot
 * compaction prunes the op-log — a reconnecting client with an old rev must still
 * converge, with no gap.
 *
 * Oracle clauses:
 *  - protocol.ts: ClientMsg { t:'pull'; sinceRev } ; ServerMsg 'op' replay.
 *  - ARCHITECTURE.md §Sync: "Persisted op-log + compacted snapshots." and
 *      §store flow: "reconnecting peers pick the same ops up via pull(sinceRev)."
 *  - store.ts durability contract: "a server restart loses nothing — on next
 *      access the board hydrates from the latest snapshot and replays the op-log
 *      tail." The same guarantee must hold for a live client pulling from an old
 *      rev: convergence must not depend on ops that compaction deleted.
 *  - index.ts 'pull' branch: replays ONLY store.opsSince(boardId, sinceRev).
 *
 * DEFECT UNDER TEST (db.ts writeSnapshot):
 *  Compaction does `DELETE FROM board_ops WHERE board_id=? AND rev<=?` at the
 *  snapshot rev. After that, opsSince(sinceRev) for any sinceRev < snapshot_rev
 *  returns ONLY the post-snapshot tail — the pruned ops are gone and the snapshot
 *  itself is NOT delivered over the 'pull' path (index.ts sends only 'op' frames,
 *  never a 'snapshot'). A client that was at an old rev, disconnected across a
 *  compaction, and reconnects via pull therefore receives an INCOMPLETE delta and
 *  silently diverges (missing shapes). This test reproduces that gap and encodes
 *  the SECURE expectation (pull from an old rev yields enough to reconstruct head).
 *  It FAILS today. No fix applied.
 *
 * Run: cd packages/server && npx vitest run src/__tests__/adversary/sync_pull_after_compaction.test.ts
 */
import { describe, it, expect, afterAll } from 'vitest';
import { BoardStore } from '../../store.js';
import { SqliteDb } from '../../db.js';
import { defaultStyle, type Shape, type Board } from '@wb/shared';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'wb-a1-compact-'));
const db = new SqliteDb('sqlite://' + join(dir, 'compact.db'));
const store = new BoardStore(db);
afterAll(() => { try { db.close(); } catch {} ; try { rmSync(dir, { recursive: true, force: true }); } catch {} });

function shape(id: string): Shape {
  return {
    id, type: 'sticky', x: 0, y: 0, width: 10, height: 10,
    rotation: 0, zIndex: 0, parentId: null, style: defaultStyle(), text: id,
  } as Shape;
}

/** Reconstruct a client view by starting from `base` and folding in a delta of ops. */
function fold(base: Shape[], delta: { op: any }[]): Map<string, Shape> {
  const m = new Map<string, Shape>(base.map((s) => [s.id, s]));
  for (const { op } of delta) {
    if (op.kind === 'upsert') m.set(op.shape.id, op.shape);
    else if (op.kind === 'delete') m.delete(op.id);
  }
  return m;
}

describe('A1 · pull(sinceRev) correctness across compaction', () => {
  const boardId = 'compact-board';

  it('[P1][SY-3a] a client at rev 0 that pulls after compaction can still reconstruct head', () => {
    // A late-joiner / reconnector remembers it was last synced at rev 0.
    const clientBaseRev = 0;
    const clientBaseShapes: Shape[] = []; // nothing yet

    // Owner makes several edits (revs 1..3).
    store.applyOp(boardId, { kind: 'upsert', shape: shape('A') }, 'owner');
    store.applyOp(boardId, { kind: 'upsert', shape: shape('B') }, 'owner');
    const r3 = store.applyOp(boardId, { kind: 'upsert', shape: shape('C') }, 'owner');

    // A compaction fires (debounced in prod; forced here deterministically) writing
    // a snapshot at the current head and PRUNING board_ops with rev<=head.
    const head = store.snapshot(boardId);
    const board: Board = {
      id: boardId, name: 'Board', classification: null,
      shapes: head.shapes, timer: head.timer,
    };
    db.writeSnapshot(boardId, board, head.rev);
    expect(head.rev).toBe(r3);

    // The reconnecting client pulls everything it missed since rev 0 — exactly what
    // index.ts' 'pull' branch relays (opsSince only; no snapshot frame).
    const delta = store.opsSince(boardId, clientBaseRev);
    const reconstructed = fold(clientBaseShapes, delta);

    // SECURE EXPECTATION: folding the pulled delta onto the client's base yields the
    // same shape set the server holds at head — no missing objects.
    // CURRENT BEHAVIOUR: compaction deleted revs 1..3, opsSince(0) returns [], so the
    // client ends up with ZERO shapes while the server has A,B,C → divergence → FAILS.
    const serverIds = new Set(head.shapes.map((s) => s.id));
    const clientIds = new Set(reconstructed.keys());
    expect([...clientIds].sort()).toEqual([...serverIds].sort());
  });

  it('[P1][SY-3b] opsSince below the snapshot rev must not silently drop pruned ops', () => {
    const b2 = 'compact-board-2';
    store.applyOp(b2, { kind: 'upsert', shape: shape('P') }, 'owner');
    const rMid = store.applyOp(b2, { kind: 'upsert', shape: shape('Q') }, 'owner');
    store.applyOp(b2, { kind: 'upsert', shape: shape('R') }, 'owner');

    // Compact at head, pruning everything at or below head rev.
    const head = store.snapshot(b2);
    db.writeSnapshot(b2, {
      id: b2, name: 'Board', classification: null, shapes: head.shapes, timer: head.timer,
    } as Board, head.rev);

    // A client that had synced up to rMid asks for the delta after rMid. The ops at
    // rMid+1 (upsert R) were pruned by compaction, so the delta is incomplete.
    const delta = store.opsSince(b2, rMid);
    const sawR = delta.some((d: any) => d.op.kind === 'upsert' && d.op.shape?.id === 'R');

    // SECURE EXPECTATION: either the pruned op is still retrievable, OR the pull API
    // signals the client must re-snapshot (returns a snapshot/head marker). A bare
    // empty/partial 'op' delta that omits 'R' with no re-snapshot signal is a gap.
    // CURRENT BEHAVIOUR: opsSince returns [] (R was pruned) and index.ts sends no
    // snapshot → the client never learns about 'R' → FAILS.
    expect(sawR).toBe(true);
  });
});
