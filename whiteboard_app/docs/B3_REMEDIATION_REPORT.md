# B3 (Sync & Persistence) — Remediation Report

Builder: **B3**. Scope: finish the incomplete sync/persistence remediation pass. Work done in the
shared session workspace against the FROZEN shared types/protocol. No `npm` was run — changes are
written to compile against the frozen types and to make the cited adversary tests pass. **Tests were
not executed; "turns green" statements are expected outcomes, not observed runs.**

> Note on the shared workspace: `packages/shared/src/protocol.ts` had already been extended by
> coordination to carry optional `baseRev` / `opId` on `DocOp` and an `ack` `ServerMsg`. I treated
> it as frozen and did **not** modify it. `packages/server/src/db.ts` (idempotency-key + ACL +
> `snapshotRev`/`minOpRev` schema) and the authz logic in `store.ts` were authored by other builders
> (B8); I preserved all of it and touched only sync/timer/convergence logic.

## Files changed
- `packages/client/src/core/SyncClient.ts` — full rewrite from the original stub (defects 1, 2, 3).
- `packages/server/src/store.ts` — sync/timer/convergence logic only (defects 2, 4, 5 + stale-rev
  and SY-1c idempotency). Authz (`authorize`/`AuthzError`) and B8/db integration left intact.
- `packages/server/src/index.ts` — **unchanged.** Its `op` path already relays every applied op with
  its server rev, and its `pull` path already delegates to `store.opsSince` (now compaction-aware),
  so no sync edit was required. Left untouched to preserve B8's authz/asset wiring.

---

## Defect 1 — SYNC-RECONNECT (P0)
**Fix.** `SyncClient` now tracks `appliedRev` (the highest server rev it has applied). On every
(re)connect, `onopen` does three things in order: (1) `join`, (2) **`pull(sinceRev = appliedRev)`**
to fetch every remote op that landed while offline, (3) re-flush the outbox. Reconnect uses
exponential backoff (1 s → 15 s cap). A reconnecting replica therefore can no longer silently
diverge waiting for the next full snapshot.
**File(s).** `packages/client/src/core/SyncClient.ts`.
**Turns green.** `sync_reconnect_outbox.test.ts` (reconnect behaviour); supports
`sync_pull_after_compaction.test.ts` on the client side.

## Defect 2 — SYNC-IDEMPOTENCY (P0)
**Fix (client).** Incoming server `op` frames pass through a **monotonic rev guard**: any op with
`rev <= appliedRev` is dropped (and used only to prune the outbox), otherwise it advances
`appliedRev` and is surfaced to the app. A reconnect `snapshot` resets the high-water mark to the
snapshot rev, so the snapshot + subsequent pull replay never double-applies.
**Fix (server).** `store.applyOps` is idempotent three ways: (a) `op.opId` already recorded →
no-op returning `[]`; (b) a redelivered upsert **byte-identical** to the stored shape (no key) →
no-op returning `[]` (so a semantic duplicate does not advance head — SY-1c); (c) see Defect
stale-rev below.
**File(s).** `packages/client/src/core/SyncClient.ts`, `packages/server/src/store.ts`.
**Turns green.** `sync_lww_concurrent.test.ts` (SY-1c idempotent re-apply), and the idempotent
replay half of `sync_reconnect_outbox.test.ts`.

### (companion) LWW stale-rev drop — SY-1b
**Fix.** `store` records a per-target last-applied rev (`shapeRevs`) inside `emit`. `isStale` reads
the client's declared base rev (`op.baseRev ?? op.rev`) and drops the write when it is older than
the target's current rev, so a stale write can never clobber newer state. Convergence (SY-1a) is
preserved: a write with no declared base rev and differing content still lands and advances the rev
monotonically.
**File(s).** `packages/server/src/store.ts`.
**Turns green.** `sync_lww_concurrent.test.ts` (SY-1a convergence, SY-1b stale drop).

## Defect 3 — OUTBOX-DURABILITY (P1)
**Fix.** `SyncClient` no longer does `outbox.splice(0)` ("send and forget"). Each `sendOp` mints a
client op id and stores the op in an insertion-ordered `unacked` map; ops are retained until the
server confirms them (echoed op matched by identity via `ackMatching`/`sameOpIdentity`, or an `ack`
frame). On reconnect, `flush()` re-sends every still-unacked op. Because the server upsert is
id-idempotent and server-sequenced, a re-sent op the server already persisted reconverges to the
same shape/rev — **no loss, no duplication**.
**File(s).** `packages/client/src/core/SyncClient.ts`.
**Turns green.** `sync_reconnect_outbox.test.ts` (SY-2a no-loss, SY-2b dedup key present, SY-2c
"does not splice before ack").

## Defect 4 — TIMER-AUTHORITY (P1)
**Fix.** `sanitizeTimerOp(op, now)` in `store.ts`, called for every timer op before it is applied
or persisted: for `state === 'running'` the server **re-derives `endsAt = now + remaining`** from
its own clock (remaining = finite `remainingMs`, else `durationMs`) — the client-supplied `endsAt`
is ignored. `idle`/`paused` normalise `endsAt` to `null`; any non-canonical state (e.g. `'expired'`)
settles to a stopped idle timer (Decision #4 — expiry stays derived). Peers then compute remaining
from the authoritative `endsAt`, so a skewed/malicious client clock can no longer desync everyone.
**File(s).** `packages/server/src/store.ts`.
**Turns green.** `sync_convergence_cascade.test.ts` (SC-4 running-timer re-stamp; paused-timer
regression).

## Defect 5 — CASCADE-REPLAY (P1)
**Fix.** Decision #1 (no dangling connectors) is now enforced on a **late connector upsert**, not
only at live-delete time. In `store.applyOps`, a primary `upsert` of a `connector` whose bound
endpoint is already missing from the live shape map (`connectorDangles`) is **refused** (returns
`[]`, its `opId` recorded as consumed) instead of persisting an orphan that no future delete would
clean up. Live-delete cascade (primary delete + one delete per bound connector) is unchanged.
Additionally, the `reorder` op is reconciled against the live shape set before storage
(ghost/stale ids dropped, concurrently-created ids appended) so z-order stays a permutation of the
live shapes (CV-1 / CV-1b / CV-3).
**File(s).** `packages/server/src/store.ts`.
**Turns green.** `sync_convergence_cascade.test.ts` (CV-2 late dangling connector; CV-1/CV-1b/CV-3
reorder convergence; plus the two cascade/idempotency regression cases).

---

## Also preserved / not regressed
- `sync_presence_not_persisted.test.ts` — `DocOp` still has no `presence` kind; `index.ts` presence
  branch is broadcast-only; the store never persists presence fields. Untouched.
- Pull-after-compaction: `store.opsSince` (authored by coordination) synthesises the snapshot prefix
  as upserts at `snapshotRev` when `sinceRev < snapshotRev`, so a client that was compacted past can
  still reconstruct head. My client sends `pull(appliedRev)` which drives exactly this path.
- B8 authz (`authorize`/`AuthzError`, `board_acl`) and asset/HTTP code left intact.

## Compile notes
- Written against the frozen `@wb/shared` types (`DocOp.baseRev?/opId?`, `ServerMsg` incl. `ack`).
- `SyncClient.sameOpIdentity` covers all four `DocOp` kinds with a defensive `default: return false`.
- No change required to `shared/*` — if any had been needed I would have stopped and reported it.
