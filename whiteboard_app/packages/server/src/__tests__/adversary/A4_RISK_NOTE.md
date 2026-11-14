# A4 — Sync / Protocol Correctness Adversary · Risk Note

**Target:** `packages/server/src/{store.ts, index.ts}` + `packages/client/src/core/SyncClient.ts`
(the server-sequenced per-shape LWW model and its client reconnection contract).
**Oracle:** build prompt §Collaboration + §Feature 1 (presence/sync) + §Feature 4 (shared timer);
`docs/ARCHITECTURE.md` §Sync + §"Collaboration model & source of truth" (ratified Checkpoint 0);
`shared/protocol.ts` doc-comments; `shared/types.ts` `timerRemainingMs`/`TimerState` contract.
**Method:** static source scan + concrete `vitest` repro tests driving the *real* `BoardStore`
(and a faithful in-test model of the `SyncClient` reconnect/flush path, which is pure protocol
logic). I cannot run `npm`; every finding ships as a runnable test encoding the **correct**
(convergent/durable) expectation, so each **FAILS against the current scaffold** = defect exposed.
**No fixes applied (expose-only charter).**

**Lane boundary.** A2 owns security/IP/egress/authz/audit; A3 owns rendering/viewport/culling &
zoom drift. A4 (this note) owns the *consistency* of the sync protocol: convergence under
concurrency & reorder/delete interleavings, client reconnection durability & idempotency, cascade
replay across the snapshot boundary, and timer authority. No overlap with A2/A3 findings.

Tests (all under `packages/server/src/__tests__/adversary/`, same vitest runner A2 uses):
- `sync_reconnect_idempotency.test.ts` — client reconnect replays, stale-rev drop, outbox durability.
- `sync_convergence_cascade.test.ts` — server-side LWW convergence, reorder-vs-delete, cascade replay, timer authority.

---

## Severity summary

| ID | Severity | Area | One-line |
|----|----------|------|----------|
| SC-1 | **P0** | Reconnect | `SyncClient` never `pull`s after reconnect — missed remote ops are lost until next snapshot; two replicas silently diverge |
| SC-2 | **P0** | Idempotency | `SyncClient` claims "apply idempotently / drop stale revs" but does neither — reconnect `snapshot` + `pull`/outbox replay double-applies ops |
| SC-3 | **P1** | Durability | Outbox is `splice()`-emptied at send time with no in-flight/unacked tracking — an op lost in a mid-flight socket drop is gone, contradicting "a brief disconnect loses no edits" |
| SC-4 | **P1** | Timer authority | Server trusts the client-supplied `endsAt`; a skewed/malicious client clock desyncs every participant's remaining time — violates "authoritative server timestamp" |
| CV-1 | **P1** | Convergence | `reorder` carries the full `order` array as LWW; a reorder concurrent with a peer's create/delete resurrects a deleted id or drops a new id from z-order (order desync vs shape set) |
| CV-2 | **P1** | Cascade replay | Dangling-connector cascade (Decision #1) is computed only at live delete time; a connector `upsert` that arrives *after* its endpoint was deleted (reconnect/offline edit) is never cascaded → permanently dangling connector |
| CV-3 | P2 | Replay fidelity | `reorder` replay trusts a persisted `order` that can reference ids absent from the snapshot/op-log (compaction race) → snapshot renders ghost ids / drops live ids |

---

## 1 · Client reconnection contract (SyncClient.ts)

**Clause.** `SyncClient.ts` header: *"applies server ops idempotently (drop stale revs); reconnects
with backoff and replays a local outbox so a brief disconnect loses no edits."* `protocol.ts`:
`pull { sinceRev }` exists precisely so a reconnecting peer catches up; server `index.ts` answers
`pull` via `opsSince`.

- **SC-1 · P0 — reconnect never pulls.** `onclose` just calls `connect()` again, which sends `join`.
  `join` returns a fresh **snapshot at the server's current rev** — but the client has no mechanism to
  detect/request the ops it missed *relative to what it had already applied*: it never sends
  `{ t:'pull', sinceRev: this.rev }`. The `pull` message type is implemented server-side and **never
  emitted by the client**. On a snapshot-less path (any board the client already had state for), missed
  remote ops are simply absent. Repro: `sync_reconnect_idempotency.test.ts` SC-1.

- **SC-2 · P0 — no idempotency / no stale-rev drop.** `onmessage` does
  `if ('rev' in m) this.rev = m.rev; this.onServer(m)` — it blindly forwards every op and monotonically
  overwrites `rev`. There is **no dedupe set and no `rev <= lastApplied` guard**, so the documented
  "apply idempotently; drop stale revs" (also in `protocol.ts` `ServerMsg` comment) is unimplemented.
  After a reconnect that both re-`join`s (snapshot at rev N) **and** flushes the outbox, ops with
  `rev <= N` that the snapshot already folded in are applied a second time. For `delete`/`reorder`/
  `timer` this is not naturally idempotent at the *document* level once interleaved with new local
  state. Repro: SC-2 (a stale op below the snapshot rev must be dropped, not re-applied).

- **SC-3 · P1 — outbox is not durable across an in-flight drop.** `flush()` does
  `for (const op of this.outbox.splice(0)) this.send(...)` — it **removes** ops from the outbox at the
  instant it hands them to `ws.send`, with no "unacked / in-flight" holding area and no server ack.
  If the socket drops *after* `splice` but *before* the bytes are actually delivered (or while buffered
  in a half-open socket), those ops are gone — directly contradicting "a brief disconnect loses no
  edits." A correct client keeps ops in an unacked set until the server echoes them (by `rev`) and
  re-sends the unacked set on reconnect. Repro: SC-3 models the splice-then-drop window.

## 2 · Server convergence & replay (store.ts)

**Clause.** ARCHITECTURE.md §Collaboration: *"Per-shape last-writer-wins, server-sequenced … clients
apply optimistically, then reconcile against the server's sequenced `rev`."* Decision #1: deleting a
bound shape deletes its connectors, *"so every live client AND every reconnecting client (via
pull/opsSince) converges identically."* Decision #2: whole-shape upsert.

- **CV-1 · P1 — reorder vs concurrent create/delete desync.** `reorder` is applied as
  `ord.length = 0; ord.push(...op.order)` — it **replaces** z-order wholesale with a client-captured
  snapshot of ids. If peer X reorders while peer Y concurrently creates `new` (or deletes `old`), the
  later-sequenced reorder clobbers the set: a freshly-created id vanishes from z-order (present in the
  shape map, absent from `order` → never rendered / lost on next snapshot), or a just-deleted id is
  reintroduced into `order` (references a shape no longer in the map). The shape **set** and the
  **order** are two LWW channels with no reconciliation. Repro: `sync_convergence_cascade.test.ts`
  CV-1 (after reorder∥create, every live shape id must appear exactly once in `order`, and `order`
  must contain no id absent from the shape set).

- **CV-2 · P1 — cascade not applied to late/offline connector upserts.** `applyOps` computes the
  dangling-connector cascade only when a `delete` is processed, by scanning connectors *present at that
  moment*. A connector created **after** its endpoint was deleted — the normal outcome of an offline
  edit replayed on reconnect, or a create op sequenced after a delete — is never cascaded and lives
  forever as a dangling connector pointing at a non-existent shape. Decision #1's invariant ("no
  connector references a missing endpoint") is therefore **not** maintained for this ordering. Repro:
  CV-2 (delete endpoint, then upsert a connector bound to it → invariant violated).

- **CV-3 · P2 — reorder replay trusts unvalidated persisted order.** `ensure()` replays stored ops
  verbatim, and `applyToState` sets `ord` to `op.order` with no filtering against the live shape map.
  Combined with debounced compaction (`SNAPSHOT_EVERY_MS`) pruning ops `<= rev`, a snapshot can embed a
  `reorder` order that references ids never materialized in that snapshot (or omits ids that are) →
  `snapshot()` emits ghost ids / drops live shapes. Repro: CV-3.

## 3 · Shared timer authority (store.ts + types.ts)

**Clause.** build prompt §Feature 4: *"driven by an authoritative server timestamp (clients compute
remaining time from `endsAt`, not by counting locally) so late-joiners and reconnects stay in sync."*
`types.ts` `timerRemainingMs`: while running, remaining is derived from `endsAt`.

- **SC-4 · P1 — `endsAt` is client-authoritative.** A `{ kind:'timer' }` op flows through
  `sanitizeTimerOp` (which only normalizes the `state` enum) and is stored **verbatim**, including the
  client-supplied `endsAt`. The server never (re)stamps `endsAt = Date.now() + remaining` from its own
  clock. A client whose wall-clock is skewed by Δ (or a malicious client) sets `endsAt` in its own
  frame; every other participant then computes `endsAt - Date.now()` against the *server/their* clock
  and sees a different remaining time — exactly the desync the clause forbids. Late-joiners inherit the
  skewed `endsAt` from the snapshot. Repro: `sync_convergence_cascade.test.ts` SC-4 (a running-timer op
  must have its `endsAt` re-derived from the server clock + `remainingMs`/`durationMs`, so two clocks
  agree on remaining within a small tolerance).

---

## How to run (when `npm` is available)

```bash
cd packages/server
npx vitest run src/__tests__/adversary/sync_reconnect_idempotency.test.ts \
               src/__tests__/adversary/sync_convergence_cascade.test.ts
```

Expected on the current scaffold: **SC-1, SC-2, SC-3, SC-4, CV-1, CV-2, CV-3 FAIL**, each message
naming the clause + the missing consistency guarantee. The `[regression]` assertions
(persist-before-broadcast, upsert idempotency by id, cascade for the *live* delete ordering) **pass**
and lock in the behaviour that is already correct.

## Prioritised fix order (recommendation, not implemented)
1. **P0 reconnect/idempotency (SC-1/SC-2):** on reconnect send `pull{ sinceRev:this.rev }`; apply ops
   through a monotonic `rev` guard + dedupe; treat `join` snapshot rev as the new floor.
2. **P1 durability (SC-3):** hold ops in an unacked set until the server echoes their `rev`; re-send
   the unacked set (not a drained outbox) on reconnect.
3. **P1 timer authority (SC-4):** server re-stamps `endsAt` from its own clock on every running-timer
   op; clients never supply absolute time.
4. **P1 convergence (CV-1/CV-2):** reconcile the `order` array against the live shape set on every
   `reorder`/create/delete; re-run the dangling-connector cascade whenever a connector upsert lands on
   a missing endpoint (and on replay).
5. **P2 replay fidelity (CV-3):** filter `reorder` order against the shape map at apply + snapshot time.
