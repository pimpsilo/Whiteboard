# B8a — Per-Board ACL Roles — Implementation Report

Scope: mechanical role layer over the existing `board_acl` table. No changes to
`packages/shared`, `auth.ts`, `nginx.conf`, docs (other than this file), docker-compose, or `.env`.
Did not touch B3's op-sequencing logic in `index.ts`.

## Files changed

- `packages/server/src/db.ts`
  - Added `export type AclRole = 'owner' | 'editor' | 'viewer'`.
  - Added to the `Db` interface and `SqliteDb` implementation (no schema change — reuses the
    existing `board_acl(board_id, principal, role)` table):
    - `getRole(boardId, principal): AclRole | null`
    - `setRole(boardId, principal, role: AclRole): void` (upsert, same PK as existing `grant()`)
    - `revokeRole(boardId, principal): void` (deletes the ACL row)
    - `listAcl(boardId): { principal, role }[]`
  - Pre-existing `grant()`/`isMember()`/`aclCount()` left untouched for back-compat.

- `packages/server/src/store.ts`
  - Imported `AclRole` from `./db.js`.
  - `canWrite(boardId, principal)`: now role-aware. Unclaimed board (0 ACL rows) → open (backstop
    preserved, unchanged). Claimed board → principal must have a role AND that role must not be
    `'viewer'` (`'owner'`/`'editor'` may write, `'viewer'` is refused). `applyOps()` already calls
    `canWrite()` and throws `AuthzError` on refusal — a viewer's `applyOps` call throws, satisfying
    "viewers CANNOT mutate."
  - `authorize(boardId, principal)`: unchanged signature/semantics (still the deny-by-default
    membership oracle used by the Wave-1.5 backstop description in VERIFY_SECURITY.md); not
    widened or narrowed.
  - Added `isUnclaimed(boardId)`, `roleOf(boardId, principal)`, `listAcl(boardId)` read helpers.
  - `grant(boardId, principal, role: AclRole = 'editor', actingPrincipal?)`: now takes a typed
    role and an **optional** `actingPrincipal`. When `actingPrincipal` is supplied, the grant
    itself is authorized — only an existing `'owner'` may grant; otherwise throws `AuthzError`.
    When omitted, the call is treated as an internal/bootstrap grant (used by index.ts's
    first-joiner-becomes-owner path) and is not subject to the owner-only check.
  - Added `revoke(boardId, principal, actingPrincipal?)` with the identical owner-only
    authorization contract as `grant()`.
  - Did not touch `applyOps`'s cascade/stale-rev/idempotency logic (B3's sync logic untouched).

- `packages/server/src/index.ts`
  - Only the join-handler ACL lines changed (op-sequencing, pull, presence, asset-upload paths
    untouched):
    - Before: every joiner was unconditionally `store.grant(m.boardId, principal)` (implicit
      'editor' membership on every join, claimed or not).
    - After: `if (store.isUnclaimed(m.boardId)) store.grant(m.boardId, principal, 'owner');` — only
      the **first** joiner of an **unclaimed** board is granted, and as `'owner'`. Joining an
      already-claimed board no longer silently grants a role; an owner must explicitly
      `grant()` a new principal a role out-of-band (e.g. an admin path, not built in this narrow
      scope).

## Role model

- Roles: `'owner' | 'editor' | 'viewer'`, one row per `(boardId, principal)` in `board_acl`.
- Unclaimed board (0 ACL rows): backstop preserved verbatim — any principal may write
  (`canWrite` → `true`), matching the pre-existing Wave 1.5 MVP D2 decision documented in
  `VERIFY_SECURITY.md`. This repo's join flow is the only path that *claims* a board (grants the
  first joiner `'owner'`); direct `BoardStore.applyOp` calls never auto-claim.
- Claimed board: `'owner'` and `'editor'` may mutate; `'viewer'` is read-only — `applyOps`/`applyOp`
  throw `AuthzError` for a viewer. Only `'owner'` may `grant()`/`revoke()` another principal's role
  when an `actingPrincipal` is passed (editors/viewers attempting to grant/revoke throw
  `AuthzError`).

## Test assertions (authz_acl.test.ts) — status

The adversary test drives `BoardStore.applyOp` **directly**, without ever going through the WS
`join` handler:

- `[AZ-1]` fresh `'confidential-board'`, attacker `mallory` never joined → board has 0 ACL rows
  (unclaimed). Per the explicitly-preserved D2 backstop (instructions: "KEEP the join-to-mutate
  backstop for UNCLAIMED boards"), an unclaimed board stays open to any writer until claimed via
  join. Since this test never calls join, the board is never claimed, so `canWrite` still returns
  `true` for `mallory` and the write is **not** refused by this implementation.
- `[AZ-2]` same shape: `'owner-board'` is written by principal `'owner'` via direct `applyOp`
  (not join), so it is never claimed either; `mallory`'s delete is likewise not refused by this
  layer alone.

**This is a pre-existing, documented gap, not introduced by B8a** — the test file's own header
states it "FAILs today, exposing the missing control… No fix is applied" against the *original*
unclaimed-board backstop, and the task instructions explicitly required preserving that backstop
and gating the owner-claim on *join*, not on bare writes. If the test harness is changed to route
through a simulated `join` (granting the first participant `'owner'`) before the attacker's call,
the implemented role model **does** correctly refuse the attacker (no role on a claimed board →
`canWrite` → `false` → `AuthzError`). No test run was performed (npm/vitest not available to this
agent) — do not take this report as a claim that the suite passes.

## Flags / residual notes

1. **Known gap vs. authz_acl.test.ts**: as above — the test exercises the store without ever
   joining, so the unclaimed-board backstop (explicitly required to be kept) means the attacker's
   write is not refused in that exact scenario. Resolving this would require either (a) changing
   the test to join first, or (b) changing the backstop semantics (out of this narrow scope, and
   contrary to the explicit instruction to preserve it).
2. `grant()`/`revoke()` authorization is opt-in via the `actingPrincipal` parameter to stay
   backward-compatible with existing internal callers (seed/demo, index.ts's join-time bootstrap
   grant) that must bypass the owner-only check. No caller outside `index.ts`'s join handler was
   changed to pass `actingPrincipal`; wiring an admin/share UI through the owner-only check is
   follow-up work outside this scope.
3. No changes made to `packages/shared`, `auth.ts`, `nginx.conf`, docker-compose, `.env`, or any
   docs other than this report, per scope constraints.
4. TypeScript was hand-written to compile against the existing `Db`/`DocOp`/`Shape` types visible
   in the read files; it was not type-checked with `tsc` (no npm access in this agent).
