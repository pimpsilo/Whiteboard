import { DatabaseSync } from 'node:sqlite'; // Node >=22. (Fallback note below.)
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DocOp } from '@wb/shared';

/**
 * DB adapter — ALL on the company host. Implemented with SQLite (node:sqlite, zero external dep)
 * so the scaffold persists end-to-end with no services to install. For Postgres, implement the
 * same `Db` interface against `pg` and select by WB_DB_URL scheme.
 *
 * Fallback: if your Node is <22 (no node:sqlite), `npm i better-sqlite3` and swap the import —
 * the API used here (prepare/run/get/all) is compatible.
 *
 * Schema:
 *   boards(id PK, name, classification, snapshot JSON, snapshot_rev INT)
 *   board_ops(board_id, rev, op JSON, ts, PRIMARY KEY(board_id, rev))
 *   board_acl(board_id, principal, role)         -- SSO/ACL hook
 *   board_opids(board_id, op_id, rev, PRIMARY KEY(board_id, op_id)) -- idempotency keys
 *   audit_log(id, board_id, user, action, ts)    -- IP provenance
 */
export type AclRole = 'owner' | 'editor' | 'viewer';

export interface Db {
  load(boardId: string): { snapshot: any; rev: number } | null;
  appendOp(boardId: string, op: DocOp, rev: number): void;
  opsSince(boardId: string, sinceRev: number): { op: DocOp; rev: number }[];
  /** Lowest rev still retrievable from the op-log (ops with rev <= this were compacted away). */
  minOpRev(boardId: string): number;
  /** Snapshot rev persisted for a board (0 if none). A pull with sinceRev < this needs a re-snapshot. */
  snapshotRev(boardId: string): number;
  writeSnapshot(boardId: string, snapshot: unknown, rev: number): void;
  audit(boardId: string, user: string, action: string): void;
  // ── SSO / ACL hooks ──
  grant(boardId: string, principal: string, role?: string): void;
  isMember(boardId: string, principal: string): boolean;
  aclCount(boardId: string): number;
  // ── B8a: per-board ACL roles (board_acl table) ──
  /** Role for `principal` on `boardId`, or null if the principal has no ACL row. */
  getRole(boardId: string, principal: string): AclRole | null;
  /** Upsert `principal`'s role on `boardId` (board_acl PK is (board_id, principal)). */
  setRole(boardId: string, principal: string, role: AclRole): void;
  /** Remove `principal`'s ACL row on `boardId` entirely. */
  revokeRole(boardId: string, principal: string): void;
  /** All ACL rows for a board (used to detect "unclaimed" and for admin listing). */
  listAcl(boardId: string): { principal: string; role: AclRole }[];
  // ── Idempotency keys (outbox replay de-dup) ──
  revForOpId(boardId: string, opId: string): number | null;
  recordOpId(boardId: string, opId: string, rev: number): void;
  close(): void;
}

function fileFromUrl(url?: string): string {
  // sqlite://./data/whiteboard.db  -> ./data/whiteboard.db   (default if unset)
  if (!url || !url.startsWith('sqlite://')) return './data/whiteboard.db';
  return url.slice('sqlite://'.length);
}

export class SqliteDb implements Db {
  private db: DatabaseSync;
  constructor(url = process.env.WB_DB_URL) {
    const file = fileFromUrl(url);
    mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS boards(
        id TEXT PRIMARY KEY, name TEXT, classification TEXT, snapshot TEXT, snapshot_rev INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS board_ops(
        board_id TEXT, rev INTEGER, op TEXT, ts INTEGER, PRIMARY KEY(board_id, rev));
      CREATE TABLE IF NOT EXISTS board_acl(board_id TEXT, principal TEXT, role TEXT,
        PRIMARY KEY(board_id, principal));
      CREATE TABLE IF NOT EXISTS board_opids(board_id TEXT, op_id TEXT, rev INTEGER,
        PRIMARY KEY(board_id, op_id));
      CREATE TABLE IF NOT EXISTS audit_log(
        id INTEGER PRIMARY KEY AUTOINCREMENT, board_id TEXT, user TEXT, action TEXT, ts INTEGER);
    `);
  }

  load(boardId: string) {
    const row = this.db.prepare('SELECT snapshot, snapshot_rev FROM boards WHERE id=?').get(boardId) as
      { snapshot: string; snapshot_rev: number } | undefined;
    if (!row) return null;
    return { snapshot: row.snapshot ? JSON.parse(row.snapshot) : null, rev: row.snapshot_rev };
  }

  appendOp(boardId: string, op: DocOp, rev: number) {
    this.db.prepare('INSERT OR REPLACE INTO board_ops(board_id, rev, op, ts) VALUES(?,?,?,?)')
      .run(boardId, rev, JSON.stringify(op), Date.now());
  }

  opsSince(boardId: string, sinceRev: number) {
    const rows = this.db.prepare('SELECT rev, op FROM board_ops WHERE board_id=? AND rev>? ORDER BY rev')
      .all(boardId, sinceRev) as { rev: number; op: string }[];
    return rows.map(r => ({ rev: r.rev, op: JSON.parse(r.op) as DocOp }));
  }

  minOpRev(boardId: string): number {
    const row = this.db.prepare('SELECT MIN(rev) AS m FROM board_ops WHERE board_id=?').get(boardId) as
      { m: number | null } | undefined;
    return row?.m ?? 0;
  }

  snapshotRev(boardId: string): number {
    const row = this.db.prepare('SELECT snapshot_rev FROM boards WHERE id=?').get(boardId) as
      { snapshot_rev: number } | undefined;
    return row?.snapshot_rev ?? 0;
  }

  writeSnapshot(boardId: string, snapshot: unknown, rev: number) {
    const name = (snapshot as any)?.name ?? 'Board';
    const cls = (snapshot as any)?.classification ?? null;
    this.db.prepare(`INSERT INTO boards(id, name, classification, snapshot, snapshot_rev)
                     VALUES(?,?,?,?,?)
                     ON CONFLICT(id) DO UPDATE SET name=excluded.name, classification=excluded.classification,
                       snapshot=excluded.snapshot, snapshot_rev=excluded.snapshot_rev`)
      .run(boardId, name, cls, JSON.stringify(snapshot), rev);
    // Compact: once snapshotted at rev, older ops are redundant. We keep the op AT `rev` itself so
    // a client synced exactly to (rev-1) still gets a non-empty tail; everything strictly below is
    // folded into the snapshot. Clients whose sinceRev predates the snapshot rev are told to
    // re-snapshot (see BoardStore.pullSince), so no delta gap can silently diverge a replica.
    this.db.prepare('DELETE FROM board_ops WHERE board_id=? AND rev<?').run(boardId, rev);
  }

  audit(boardId: string, user: string, action: string) {
    this.db.prepare('INSERT INTO audit_log(board_id, user, action, ts) VALUES(?,?,?,?)')
      .run(boardId, user, action, Date.now());
  }

  // ── SSO / ACL ──
  grant(boardId: string, principal: string, role = 'editor') {
    this.db.prepare(`INSERT INTO board_acl(board_id, principal, role) VALUES(?,?,?)
                     ON CONFLICT(board_id, principal) DO UPDATE SET role=excluded.role`)
      .run(boardId, principal, role);
  }
  isMember(boardId: string, principal: string): boolean {
    const row = this.db.prepare('SELECT 1 FROM board_acl WHERE board_id=? AND principal=?')
      .get(boardId, principal) as { 1: number } | undefined;
    return !!row;
  }
  aclCount(boardId: string): number {
    const row = this.db.prepare('SELECT COUNT(*) AS c FROM board_acl WHERE board_id=?')
      .get(boardId) as { c: number } | undefined;
    return row?.c ?? 0;
  }

  // ── B8a: per-board ACL roles ──
  getRole(boardId: string, principal: string): AclRole | null {
    const row = this.db.prepare('SELECT role FROM board_acl WHERE board_id=? AND principal=?')
      .get(boardId, principal) as { role: string } | undefined;
    if (!row || !row.role) return null;
    return row.role as AclRole;
  }
  setRole(boardId: string, principal: string, role: AclRole): void {
    this.db.prepare(`INSERT INTO board_acl(board_id, principal, role) VALUES(?,?,?)
                     ON CONFLICT(board_id, principal) DO UPDATE SET role=excluded.role`)
      .run(boardId, principal, role);
  }
  revokeRole(boardId: string, principal: string): void {
    this.db.prepare('DELETE FROM board_acl WHERE board_id=? AND principal=?')
      .run(boardId, principal);
  }
  listAcl(boardId: string): { principal: string; role: AclRole }[] {
    const rows = this.db.prepare('SELECT principal, role FROM board_acl WHERE board_id=?')
      .all(boardId) as { principal: string; role: string }[];
    return rows.map(r => ({ principal: r.principal, role: r.role as AclRole }));
  }

  // ── Idempotency keys ──
  revForOpId(boardId: string, opId: string): number | null {
    const row = this.db.prepare('SELECT rev FROM board_opids WHERE board_id=? AND op_id=?')
      .get(boardId, opId) as { rev: number } | undefined;
    return row ? row.rev : null;
  }
  recordOpId(boardId: string, opId: string, rev: number) {
    this.db.prepare('INSERT OR IGNORE INTO board_opids(board_id, op_id, rev) VALUES(?,?,?)')
      .run(boardId, opId, rev);
  }

  close() { this.db.close(); }
}

/** Factory: SQLite today; add PostgresDb branch on WB_DB_URL scheme === 'postgres' later. */
export function createDb(url = process.env.WB_DB_URL): Db {
  if (url && url.startsWith('postgres'))
    throw new Error('TODO: PostgresDb — implement the Db interface against `pg`.');
  return new SqliteDb(url);
}
