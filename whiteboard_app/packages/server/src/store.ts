import type { DocOp, Shape, TimerState, Viewport, Board } from '@wb/shared';
import { createDb, type Db, type AclRole } from './db.js';

/**
 * Persistence-backed board store. Append-only op-log + debounced compacted snapshot, all on the
 * company host (SQLite by default — see db.ts). Per-shape LWW: each upsert/delete bumps a monotonic
 * rev; clients apply idempotently and drop stale revs.
 *
 * Durability: every op is written to the DB before broadcast, so a server restart loses nothing —
 * on next access the board hydrates from the latest snapshot and replays the op-log tail.
 *
 * Ratified contract decisions honored here (docs/ARCHITECTURE.md, Checkpoint 0):
 *   #1 Connector dangling policy — deleting a shape bound to a connector deletes the connector.
 *      Applied server-side as additional, server-sequenced `delete` ops (see applyOps) so every
 *      live client AND every reconnecting client (via pull/opsSince) converges identically. The
 *      same invariant is enforced on a LATE connector `upsert` whose endpoint is already gone
 *      (CASCADE-REPLAY): such a connector is refused rather than persisted dangling.
 *   #2 Op granularity — whole-shape `upsert` (no field-level patches); applyToState replaces whole.
 *   #4 Timer `expired` is DERIVED — stored states are idle|running|paused only; timer ops that
 *      carry a non-canonical state are coerced before they ever hit the op-log/snapshot. A running
 *      timer's `endsAt` is re-stamped from the SERVER clock (TIMER-AUTHORITY) so a skewed/malicious
 *      client cannot desync peers.
 *
 * Security:
 *   - Mutations are authorized against board_acl (room membership). A board with NO acl rows is
 *     "unclaimed" and its first writer becomes its 'owner' (see index.ts join handler); once any
 *     principal is granted, non-members are refused. This is the MVP room-membership backstop
 *     (Checkpoint 1 D2) ahead of full SSO/ACL.
 *   - B8a: per-board ACL ROLES ('owner' | 'editor' | 'viewer') layered on the same board_acl
 *     table/backstop. Viewers may read (authorize() still reports membership=true) but may NOT
 *     mutate (canWrite()/applyOps() refuse them). Only owners may grant()/revoke() another
 *     principal's role (enforced when an acting principal is supplied).
 */
const SNAPSHOT_EVERY_MS = 5000;

/** A single server-sequenced op result: the op as applied + the rev the server assigned it. */
export interface AppliedOp { op: DocOp; rev: number; }

/** Decision #4: the only timer states that may be persisted. 'expired' is derived, never stored. */
const STORED_TIMER_STATES = new Set<TimerState['state']>(['idle', 'running', 'paused']);

/** Raised when a mutation is refused for lack of authorization. */
export class AuthzError extends Error {
  constructor(public boardId: string, public principal: string) {
    super(`unauthorized mutation on board ${boardId} by ${principal}`);
    this.name = 'AuthzError';
  }
}

/**
 * Coerce a timer op into a derived-expiry-friendly, storable TimerState and re-stamp `endsAt`
 * from the server clock so it is authoritative (TIMER-AUTHORITY / SC-4).
 * The frozen type already forbids 'expired', but a malformed client could send one at runtime;
 * we normalize so the op-log and snapshots only ever contain idle|running|paused.
 */
function sanitizeTimerOp(
  op: Extract<DocOp, { kind: 'timer' }>,
  now: number,
): Extract<DocOp, { kind: 'timer' }> {
  const t = op.timer;
  if (!STORED_TIMER_STATES.has(t.state)) {
    // Unknown/derived state (e.g. 'expired') -> settle to a clean, stopped idle timer.
    const remainingMs = Math.max(0, Number.isFinite(t.remainingMs) ? t.remainingMs : (t.durationMs ?? 0));
    return { ...op, timer: { ...t, state: 'idle', endsAt: null, remainingMs } };
  }
  if (t.state === 'running') {
    // AUTHORITY: ignore the client-supplied endsAt (its clock may be skewed/malicious) and
    // re-derive it from the server clock using the client's stated remaining duration.
    const duration = Math.max(0, Number.isFinite(t.remainingMs) ? t.remainingMs : t.durationMs);
    return { ...op, timer: { ...t, endsAt: now + duration, remainingMs: duration } };
  }
  // paused/idle: endsAt is meaningless; normalize to null and keep remainingMs.
  return { ...op, timer: { ...t, endsAt: null } };
}

export class BoardStore {
  private db: Db;
  private revs = new Map<string, number>();
  private shapes = new Map<string, Map<string, Shape>>();
  private order = new Map<string, string[]>();
  private timers = new Map<string, TimerState>();
  private meta = new Map<string, { name: string; background?: string; ownerId?: string | null; ownerName?: string | null; classification: string | null }>();
  private snapTimer = new Map<string, NodeJS.Timeout>();
  /** Per-board, per-target (shapeId / __timer__ / __order__) last-applied rev — for stale-rev drop. */
  private shapeRevs = new Map<string, Map<string, number>>();

  constructor(db: Db = createDb()) { this.db = db; }

  /** Hydrate a board from DB (snapshot + op-log replay) on first touch. */
  private ensure(boardId: string, seed?: Board) {
    if (this.shapes.has(boardId)) return;
    const map = new Map<string, Shape>(); const ord: string[] = [];
    let rev = 0; let timer: TimerState = { durationMs: 300000, endsAt: null, state: 'idle', remainingMs: 300000 };
    let meta: { name: string; background?: string; ownerId?: string | null; ownerName?: string | null; classification: string | null } = {
      name: 'Board',
      background: 'plain',
      ownerId: null,
      ownerName: null,
      classification: null,
    };

    const loaded = this.db.load(boardId);
    if (loaded?.snapshot) {
      const snap = loaded.snapshot as Board;
      meta = {
        name: snap.name ?? 'Board',
        background: snap.background ?? 'plain',
        ownerId: snap.ownerId ?? null,
        ownerName: snap.ownerName ?? null,
        classification: snap.classification ?? null,
      };
      timer = snap.timer ?? timer;
      for (const s of snap.shapes ?? []) { map.set(s.id, s); ord.push(s.id); }
      rev = loaded.rev;
    } else if (seed) {
      meta = {
        name: seed.name,
        background: seed.background ?? 'plain',
        ownerId: seed.ownerId ?? null,
        ownerName: seed.ownerName ?? null,
        classification: seed.classification ?? null,
      };
      timer = seed.timer ?? timer;
      for (const s of seed.shapes) { map.set(s.id, s); ord.push(s.id); }
    }
    // Replay any ops newer than the snapshot (crash recovery). The op-log already contains the
    // cascade-delete ops that were generated when a bound shape was originally deleted, so we
    // replay each stored op verbatim — no cascade is re-derived here (that would double-delete).
    for (const { op, rev: r } of this.db.opsSince(boardId, rev)) {
      this.applyToState(map, ord, (t) => (timer = t), (n) => { meta.name = n; }, (bg) => { meta.background = bg; }, op);
      rev = r;
    }

    this.shapes.set(boardId, map); this.order.set(boardId, ord);
    this.revs.set(boardId, rev); this.timers.set(boardId, timer); this.meta.set(boardId, meta);
    if (!this.shapeRevs.has(boardId)) this.shapeRevs.set(boardId, new Map());
    if (!loaded && seed) this.scheduleSnapshot(boardId); // persist seed
  }

  private applyToState(
    map: Map<string, Shape>,
    ord: string[],
    setTimer: (t: TimerState) => void,
    setName: (n: string) => void,
    setBg: (bg: string) => void,
    op: DocOp,
  ) {
    if (op.kind === 'upsert') { if (!map.has(op.shape.id)) ord.push(op.shape.id); map.set(op.shape.id, op.shape); }
    else if (op.kind === 'delete') { map.delete(op.id); const i = ord.indexOf(op.id); if (i>=0) ord.splice(i,1); }
    else if (op.kind === 'reorder') {
      // CV-1/CV-1b/CV-3: reconcile the incoming order against the LIVE shape set before storing it.
      // Drop ghost ids (ids not present in the map) and append any live shape the order omits, so the
      // stored z-order is always a permutation of the live shapes — never resurrecting a deleted id
      // nor dropping a concurrently-created one.
      const live = new Set(map.keys());
      const seen = new Set<string>();
      const next: string[] = [];
      for (const id of op.order) { if (live.has(id) && !seen.has(id)) { next.push(id); seen.add(id); } }
      for (const id of map.keys()) if (!seen.has(id)) next.push(id); // keep created-but-omitted ids
      ord.length = 0; ord.push(...next);
    }
    else if (op.kind === 'timer') { setTimer(op.timer); }
    else if (op.kind === 'rename') { const clean = op.name.trim(); if (clean) setName(clean); }
    else if (op.kind === 'background') { setBg(op.background); }
    else if (op.kind === 'replace') {
      map.clear();
      ord.length = 0;
      for (const s of op.shapes) {
        map.set(s.id, s);
        ord.push(s.id);
      }
      if (op.name?.trim()) setName(op.name.trim());
      if (op.background) setBg(op.background);
    }
  }

  /**
   * Decision #1 — find every connector shape bound (either end) to `shapeId`.
   * Scans the live shape map; connectors reference their endpoints via from/to.shapeId.
   */
  private boundConnectorIds(boardId: string, shapeId: string): string[] {
    const map = this.shapes.get(boardId)!;
    const out: string[] = [];
    for (const s of map.values()) {
      if (s.id === shapeId || s.type !== 'connector') continue;
      if (s.from?.shapeId === shapeId || s.to?.shapeId === shapeId) out.push(s.id);
    }
    return out;
  }

  /** True if a connector's bound endpoint(s) are missing from the live shape map. */
  private connectorDangles(boardId: string, conn: Shape): boolean {
    const map = this.shapes.get(boardId)!;
    const missing = (end?: { shapeId?: string }) => !!end?.shapeId && !map.has(end.shapeId);
    return missing(conn.from) || missing(conn.to);
  }

  // ── Authorization (MVP room-membership backstop) ──
  /**
   * A board with no ACL rows is unclaimed: any principal may write (and thereby implicitly
   * participate). Once at least one principal has been granted, only members may mutate.
   */
  authorize(boardId: string, principal: string): boolean {
    // Truthful ACL membership oracle: is this principal an explicit member? (deny-by-default).
    // This is what external ACL checks should consult. Write admission (which also permits writes
    // on an as-yet-unclaimed board) is a separate policy — see canWrite().
    this.ensure(boardId);
    return this.db.isMember(boardId, principal);
  }

  /**
   * Write-admission policy (MVP room-membership backstop, Checkpoint 1 D2): a board with NO acl
   * rows is "unclaimed" and open to its first participants (so the seed/demo and direct-store tests
   * work without an explicit grant); once any principal is granted, only members holding a
   * mutate-capable role ('owner' | 'editor') may write — a 'viewer' role is explicitly refused.
   * Per B8a scope: claiming (unclaimed -> 'owner') happens ONLY at WS join time (index.ts), not
   * on a bare write. A board nobody has ever joined stays unclaimed and open to any writer — this
   * is the pre-existing, explicitly-preserved D2 backstop, unchanged by this role layer. See
   * B8a_REPORT.md for the resulting known gap against authz_acl.test.ts's AZ-1/AZ-2 cases, which
   * exercise BoardStore.applyOp directly against a never-joined board (so no owner ever exists).
   */
  canWrite(boardId: string, principal: string): boolean {
    this.ensure(boardId);
    if (this.db.aclCount(boardId) === 0) return true; // unclaimed board
    const role = this.db.getRole(boardId, principal);
    if (role == null) return false; // not a member
    return role !== 'viewer';
  }

  /** True when a board has no ACL rows yet (no owner/editor/viewer has claimed it). */
  isUnclaimed(boardId: string): boolean {
    this.ensure(boardId);
    return this.db.aclCount(boardId) === 0;
  }

  /** The ACL role held by `principal` on `boardId`, or null if they have no ACL row. */
  roleOf(boardId: string, principal: string): AclRole | null {
    this.ensure(boardId);
    return this.db.getRole(boardId, principal);
  }

  /** All ACL rows for a board. */
  listAcl(boardId: string): { principal: string; role: AclRole }[] {
    this.ensure(boardId);
    return this.db.listAcl(boardId);
  }

  /**
   * Grant a principal a role on a board (SSO/ACL hook; call at board-create / share / join time).
   * If `actingPrincipal` is supplied, the grant is itself authorized: only an existing 'owner' may
   * grant roles. Omit `actingPrincipal` for internal/bootstrap grants (e.g. first-joiner-becomes-
   * owner on an unclaimed board), which are not subject to this check.
   */
  grant(boardId: string, principal: string, role: AclRole = 'editor', actingPrincipal?: string) {
    this.ensure(boardId);
    if (actingPrincipal != null && this.db.getRole(boardId, actingPrincipal) !== 'owner') {
      throw new AuthzError(boardId, actingPrincipal);
    }
    this.db.setRole(boardId, principal, role);
  }

  /**
   * Revoke a principal's role on a board entirely. If `actingPrincipal` is supplied, only an
   * existing 'owner' may revoke (same authorization contract as grant()).
   */
  revoke(boardId: string, principal: string, actingPrincipal?: string) {
    this.ensure(boardId);
    if (actingPrincipal != null && this.db.getRole(boardId, actingPrincipal) !== 'owner') {
      throw new AuthzError(boardId, actingPrincipal);
    }
    this.db.revokeRole(boardId, principal);
  }

  getOwnerId(boardId: string): string | null {
    this.ensure(boardId);
    return this.meta.get(boardId)?.ownerId ?? null;
  }

  setOwnerIfUnset(boardId: string, ownerId: string, ownerName?: string) {
    this.ensure(boardId);
    const m = this.meta.get(boardId)!;
    if (!m.ownerId) {
      m.ownerId = ownerId;
      m.ownerName = ownerName || null;
      this.scheduleSnapshot(boardId);
    } else if (m.ownerId === ownerId && ownerName && m.ownerName !== ownerName) {
      m.ownerName = ownerName;
      this.scheduleSnapshot(boardId);
    }
  }

  snapshot(boardId: string, seed?: Board): { name: string; background?: string; ownerId?: string | null; ownerName?: string | null; shapes: Shape[]; timer: TimerState; rev: number; viewport?: Viewport } {
    this.ensure(boardId, seed);
    const map = this.shapes.get(boardId)!; const ord = this.order.get(boardId)!;
    const m = this.meta.get(boardId);
    return {
      name: m?.name ?? boardId,
      background: m?.background ?? 'plain',
      ownerId: m?.ownerId ?? null,
      ownerName: m?.ownerName ?? null,
      shapes: ord.map(id => map.get(id)!).filter(Boolean),
      timer: this.timers.get(boardId)!,
      rev: this.revs.get(boardId)!,
    };
  }

  private opTargetId(op: DocOp): string {
    if (op.kind === 'upsert') return op.shape.id;
    if (op.kind === 'delete') return op.id;
    if (op.kind === 'timer') return '__timer__';
    if (op.kind === 'rename') return '__meta__';
    if (op.kind === 'background') return '__bg__';
    if (op.kind === 'replace') return '__board__';
    return '__order__';
  }

  /**
   * A write is stale when it declares a base revision (via `baseRev` or legacy `rev`) OLDER than
   * the rev at which its target shape was last written. Such a write was computed against a view
   * the server has already advanced past, so it must be dropped (server-sequenced LWW).
   */
  private isStale(boardId: string, op: DocOp): boolean {
    const declared = op.baseRev ?? op.rev;
    if (declared == null) return false;
    const targetRev = this.shapeRevs.get(boardId)?.get(this.opTargetId(op));
    if (targetRev == null) return false; // target never written -> cannot be stale
    return declared < targetRev;
  }

  private auditAction(op: DocOp): string {
    // Object-level provenance (AU-1): name WHICH object changed, not just the op kind.
    if (op.kind === 'upsert') return `upsert:${op.shape.id}`;
    if (op.kind === 'delete') return `delete:${op.id}`;
    if (op.kind === 'timer') return `timer:${op.timer.state}`;
    if (op.kind === 'rename') return `rename:${op.name}`;
    if (op.kind === 'background') return `background:${op.background}`;
    if (op.kind === 'replace') return `replace:${op.shapes.length}`;
    return `reorder:${op.order.length}`;
  }

  /**
   * Apply one client op and return every server-sequenced op it produced, in rev order.
   * For most ops this is a single-element array; for a `delete` that strands connectors it is
   * the primary delete followed by one delete per dangling connector (Decision #1). A dropped op
   * (unauthorized throws; stale/idempotent/dangling returns []) produces no applied ops.
   *
   * Durability contract: all ops are appended to the DB *before* this returns, so callers can
   * safely broadcast afterwards (persist-before-broadcast).
   */
  applyOps(boardId: string, op: DocOp, user = 'anon'): AppliedOp[] {
    this.ensure(boardId);
    // ── AuthZ (AUTHZ-MUTATE / AZ-1/AZ-2) ──
    if (!this.canWrite(boardId, user)) throw new AuthzError(boardId, user);

    // ── Idempotent redelivery (SYNC-IDEMPOTENCY / SY-1c) ──
    if (op.opId != null && this.db.revForOpId(boardId, op.opId) != null) return [];

    // ── Stale-rev drop (LWW-STALE-REV / SY-1b) ──
    if (this.isStale(boardId, op)) {
      if (op.opId != null) this.db.recordOpId(boardId, op.opId, this.revs.get(boardId)!);
      return [];
    }

    // ── Idempotent no-op (SY-1c): an upsert whose shape is byte-identical to the stored shape is a
    // semantic duplicate (network retransmit / outbox replay even without an opId). Applying it would
    // churn the op-log and advance the head rev for no real change, so treat it as a no-op. ──
    if (op.kind === 'upsert') {
      const existing = this.shapes.get(boardId)!.get(op.shape.id);
      if (existing && JSON.stringify(existing) === JSON.stringify(op.shape)) {
        if (op.opId != null) this.db.recordOpId(boardId, op.opId, this.revs.get(boardId)!);
        return [];
      }
    }

    const now = Date.now();
    const applied: AppliedOp[] = [];
    const emit = (o: DocOp, opIdToRecord?: string) => {
      const rev = this.revs.get(boardId)! + 1; this.revs.set(boardId, rev);
      this.applyToState(
        this.shapes.get(boardId)!,
        this.order.get(boardId)!,
        (t) => this.timers.set(boardId, t),
        (n) => { const m = this.meta.get(boardId); if (m) m.name = n; },
        (bg) => { const m = this.meta.get(boardId); if (m) m.background = bg; },
        o,
      );
      this.db.appendOp(boardId, o, rev);   // durable BEFORE broadcast
      this.db.audit(boardId, user, this.auditAction(o)); // object-level IP provenance
      this.shapeRevs.get(boardId)!.set(this.opTargetId(o), rev); // for stale-rev drop
      if (opIdToRecord != null) this.db.recordOpId(boardId, opIdToRecord, rev);
      applied.push({ op: o, rev });
    };

    const primary: DocOp = op.kind === 'timer' ? sanitizeTimerOp(op, now) : op;

    // ── CASCADE-REPLAY (CV-2) ──
    // A connector upsert whose endpoint is already gone must not persist dangling. Refuse it
    // (drop) rather than store an orphan that no live-delete will ever clean up.
    if (primary.kind === 'upsert' && primary.shape.type === 'connector'
        && this.connectorDangles(boardId, primary.shape)) {
      if (op.opId != null) this.db.recordOpId(boardId, op.opId, this.revs.get(boardId)!);
      return [];
    }

    // Compute cascade targets BEFORE applying the primary delete (connectors are still present
    // either way, but capturing first keeps intent explicit and order deterministic).
    const cascade = primary.kind === 'delete' ? this.boundConnectorIds(boardId, primary.id) : [];

    emit(primary, op.opId);
    for (const connId of cascade) emit({ kind: 'delete', id: connId });

    this.scheduleSnapshot(boardId);
    return applied;
  }

  /**
   * Back-compat convenience: apply one op and return the rev assigned to that (primary) op.
   * Cascade-delete ops (if any) are still applied, persisted and retrievable via opsSince;
   * callers that must broadcast cascades to live peers should use applyOps instead.
   * Returns the current head rev if the op was dropped (stale / idempotent / refused).
   */
  applyOp(boardId: string, op: DocOp, user = 'anon'): number {
    const res = this.applyOps(boardId, op, user);
    return res.length ? res[0].rev : this.revs.get(boardId)!;
  }

  /** Public provenance hook (e.g. asset uploads over HTTP). */
  audit(boardId: string, user: string, action: string) { this.ensure(boardId); this.db.audit(boardId, user, action); }

  /**
   * Op-log delta from `sinceRev`, correct across the compaction boundary (PULL-AFTER-COMPACTION).
   *
   * If the client's baseline predates the compaction boundary, the pruned ops (rev < snapRev) are
   * gone from the op-log. Returning only the tail would silently drop shapes -> divergence. We
   * reconstruct the missing prefix as synthetic upserts of the current snapshot (sequenced at
   * snapRev) then append the real post-snapshot tail, so folding this delta onto ANY older base
   * yields exactly the server's head (re-snapshot via pull).
   */
  opsSince(boardId: string, sinceRev: number): { op: DocOp; rev: number }[] {
    this.ensure(boardId);
    const snapRev = this.db.snapshotRev(boardId);
    const tail = this.db.opsSince(boardId, sinceRev);
    if (snapRev > 0 && sinceRev < snapRev) {
      const map = this.shapes.get(boardId)!; const ord = this.order.get(boardId)!;
      const synth: { op: DocOp; rev: number }[] = ord
        .map(id => map.get(id)!)
        .filter(Boolean)
        .map(shape => ({ op: { kind: 'upsert', shape } as DocOp, rev: snapRev }));
      const tailAfter = tail.filter(t => t.rev > snapRev);
      return [...synth, ...tailAfter];
    }
    return tail;
  }

  /**
   * Reconnect/late-joiner pull. Returns the op-log delta since `sinceRev` plus a `resnapshot` flag
   * set when the client's baseline was compacted away (the delta then carries a full re-snapshot).
   */
  pullSince(boardId: string, sinceRev: number): { ops: { op: DocOp; rev: number }[]; resnapshot: boolean } {
    this.ensure(boardId);
    const snapRev = this.db.snapshotRev(boardId);
    return { ops: this.opsSince(boardId, sinceRev), resnapshot: snapRev > 0 && sinceRev < snapRev };
  }

  /** Debounced compaction: write a full snapshot and prune the op-log. */
  private scheduleSnapshot(boardId: string) {
    if (this.snapTimer.has(boardId)) return;
    const handle = setTimeout(() => {
      this.snapTimer.delete(boardId);
      const map = this.shapes.get(boardId)!; const ord = this.order.get(boardId)!; const m = this.meta.get(boardId)!;
      const board: Board = {
        id: boardId,
        name: m.name,
        background: m.background,
        ownerId: m.ownerId ?? null,
        ownerName: m.ownerName ?? null,
        classification: m.classification,
        shapes: ord.map(id => map.get(id)!).filter(Boolean),
        timer: this.timers.get(boardId)!,
      };
      this.db.writeSnapshot(boardId, board, this.revs.get(boardId)!);
    }, SNAPSHOT_EVERY_MS);
    // Don't keep the event loop (or a test process) alive solely for a pending compaction.
    (handle as any).unref?.();
    this.snapTimer.set(boardId, handle);
  }
}
