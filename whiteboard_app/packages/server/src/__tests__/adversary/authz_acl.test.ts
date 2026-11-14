/**
 * ADVERSARY A2 — Missing authorization on mutations (index.ts WS handler + store.ts).
 *
 * Oracle clauses:
 *  - ARCHITECTURE.md §IP/data-sovereignty: "SSO/ACL + audit-log hooks in db.ts."
 *  - db.ts schema: "board_acl(board_id, principal, role)  -- SSO/ACL hook".
 *  - index.ts WS 'op' branch: "// TODO: authorize mutation (room membership + per-board
 *    ACL) before applying." — the ACL check is unimplemented.
 *
 * Defect: BoardStore.applyOp performs NO authorization. The board_acl table is created
 * but never consulted. Any connected socket can upsert/delete/reorder on ANY boardId,
 * including boards it was never granted and whose classification is "Company Confidential".
 * On a self-hosted IP-sovereign board this is a confidentiality + integrity breach.
 *
 * These tests encode the SECURE expectation (mutations are gated by board_acl) and
 * therefore FAIL today, exposing the missing control. No fix is applied.
 *
 * Run: cd packages/server && npx vitest run src/__tests__/adversary/authz_acl.test.ts
 */
import { describe, it, expect, afterAll } from 'vitest';
import { BoardStore } from '../../store.js';
import { SqliteDb } from '../../db.js';
import { defaultStyle } from '@wb/shared';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'wb-a2-authz-'));
const db = new SqliteDb('sqlite://' + join(dir, 'authz.db'));
const store = new BoardStore(db);
afterAll(() => { try { db.close(); } catch {} ; try { rmSync(dir, { recursive: true, force: true }); } catch {} });

const shape = (id: string) => ({
  id, type: 'sticky', x: 0, y: 0, width: 10, height: 10,
  rotation: 0, zIndex: 0, parentId: null, style: defaultStyle(), text: 'secret',
} as any);

/**
 * Helper encoding the control that SHOULD exist. We surface it via an optional
 * `authorize` API on the store OR an ACL row in board_acl. Neither path grants
 * `mallory` access, so a correct implementation must refuse the mutation.
 */
function canMutate(boardId: string, user: string): boolean {
  const s = store as any;
  if (typeof s.authorize === 'function') return !!s.authorize(boardId, user);
  // Fall back to the documented board_acl hook.
  const rows = (db as any).db?.prepare?.(
    'SELECT 1 FROM board_acl WHERE board_id=? AND principal=?',
  )?.all?.(boardId, user) ?? [];
  return rows.length > 0;
}

describe('A2 · authorization on WS mutations', () => {
  // ─── FINDING AZ-1 · P0 · No ACL check — any user mutates any board ────────────
  it('[P0][AZ-1] a non-member user must NOT be able to upsert on a board', () => {
    const boardId = 'confidential-board';
    const attacker = 'mallory';

    // Precondition: attacker is NOT in board_acl and has no authorize grant.
    expect(canMutate(boardId, attacker)).toBe(false);

    // SECURE EXPECTATION: applyOp by an unauthorized principal is refused
    // (throws) and does NOT mutate board state.
    let refused = false;
    try {
      store.applyOp(boardId, { kind: 'upsert', shape: shape('inject1') }, attacker);
    } catch { refused = true; }

    const leaked = store.snapshot(boardId).shapes.some((s) => s.id === 'inject1');
    // Either the call throws, or — at minimum — the write must not land.
    expect(refused || !leaked).toBe(true);
    // Strong form (the real security bar): the write must be absent.
    expect(leaked).toBe(false);
  });

  // ─── FINDING AZ-2 · P0 · Cross-board delete (integrity) ───────────────────────
  it('[P0][AZ-2] a non-member user must NOT be able to delete another board\'s shape', () => {
    const boardId = 'owner-board';
    // Owner seeds a shape (simulated as an authorized write path).
    store.applyOp(boardId, { kind: 'upsert', shape: shape('owned') }, 'owner');
    expect(store.snapshot(boardId).shapes.some((s) => s.id === 'owned')).toBe(true);

    // Attacker (no ACL) attempts destructive delete.
    expect(canMutate(boardId, 'mallory')).toBe(false);
    try { store.applyOp(boardId, { kind: 'delete', id: 'owned' }, 'mallory'); } catch { /* ok */ }

    // SECURE EXPECTATION: the owner's shape survives an unauthorized delete.
    expect(store.snapshot(boardId).shapes.some((s) => s.id === 'owned')).toBe(true);
  });
});
