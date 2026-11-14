/**
 * ADVERSARY A2 — Audit-log completeness for IP provenance.
 *
 * Oracle clauses:
 *  - ARCHITECTURE.md §IP/data-sovereignty: "SSO/ACL + audit-log hooks in db.ts."
 *  - db.ts schema: "audit_log(id, board_id, user, action, ts)  -- IP provenance".
 *  - store.ts applyOp: `this.db.audit(boardId, user, op.kind)  // IP provenance`.
 *
 * Provenance defects exposed here:
 *  (AU-1) The audit row records only `op.kind` ("upsert"/"delete"/…) and a `user`
 *         string. For IP provenance it cannot answer "which shape/asset changed":
 *         no shapeId / assetId / rev is captured. A confidential-content leak is
 *         un-attributable at the object level.
 *  (AU-2) `user` is the server-minted random UUID (index.ts: `crypto.randomUUID()`
 *         on join), NOT an authenticated SSO principal. Every entry is an anonymous,
 *         un-correlatable id → provenance is effectively pseudonymous and resets per
 *         connection. The board_acl `principal` is never joined in.
 *  (AU-3) Asset uploads over HTTP call `store.audit(boardId,'http','asset.put')` with
 *         a literal 'http' user and no assetId — so an uploaded (potentially
 *         exfiltration-bearing) asset is not tied to a principal or an id.
 *
 * These tests encode the SECURE expectation (object-level + principal-level
 * provenance) and FAIL today. No fix applied.
 *
 * Run: cd packages/server && npx vitest run src/__tests__/adversary/audit_provenance.test.ts
 */
import { describe, it, expect, afterAll } from 'vitest';
import { BoardStore } from '../../store.js';
import { SqliteDb } from '../../db.js';
import { defaultStyle } from '@wb/shared';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'wb-a2-audit-'));
const dbFile = join(dir, 'audit.db');
const db = new SqliteDb('sqlite://' + dbFile);
const store = new BoardStore(db);
afterAll(() => { try { db.close(); } catch {} ; try { rmSync(dir, { recursive: true, force: true }); } catch {} });

function auditRows(boardId: string): { user: string; action: string }[] {
  // Read directly from the audit_log the store writes to.
  const raw = (db as any).db.prepare(
    'SELECT user, action FROM audit_log WHERE board_id=? ORDER BY id',
  ).all(boardId) as { user: string; action: string }[];
  return raw;
}

describe('A2 · audit-log completeness (IP provenance)', () => {
  it('[P2][AU-1] audit entry must identify WHICH object changed (shapeId/rev)', () => {
    const boardId = 'prov-1';
    store.applyOp(boardId, { kind: 'upsert', shape: {
      id: 'secret-shape', type: 'sticky', x: 0, y: 0, width: 10, height: 10,
      rotation: 0, zIndex: 0, parentId: null, style: defaultStyle(), text: 'IP',
    } as any }, 'user-A');

    const rows = auditRows(boardId);
    expect(rows.length).toBeGreaterThan(0);
    const last = rows[rows.length - 1];
    // SECURE EXPECTATION: the object identity is recoverable from the audit action.
    // Today `action` is just "upsert" with no shapeId → this assertion FAILS.
    expect(last.action).toMatch(/secret-shape/);
  });

  it('[P2][AU-2] audit entry must carry an authenticated principal, not an anon UUID', () => {
    const boardId = 'prov-2';
    store.applyOp(boardId, { kind: 'delete', id: 'x' }, 'user-A');
    const rows = auditRows(boardId);
    const last = rows[rows.length - 1];
    // SECURE EXPECTATION: `user` resolves to a stable SSO principal (e.g. contains
    // '@' or an ACL principal), never a bare random UUID or 'anon'.
    const looksLikeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(last.user);
    expect(looksLikeUuid).toBe(false);
    expect(last.user).not.toBe('anon');
    // Strong form: a resolvable principal.
    expect(last.user).toMatch(/@|principal:/);
  });

  it('[P2][AU-3] asset upload provenance must bind a principal AND the assetId', () => {
    const boardId = 'prov-3';
    // Mirror index.ts HTTP path exactly: store.audit(boardId,'http','asset.put').
    store.audit(boardId, 'http', 'asset.put');
    const rows = auditRows(boardId);
    const last = rows[rows.length - 1];
    // SECURE EXPECTATION: not the literal 'http', and the action names the asset.
    expect(last.user).not.toBe('http');
    expect(last.action).toMatch(/asset\.put:.+/); // e.g. "asset.put:<assetId>"
  });
});
