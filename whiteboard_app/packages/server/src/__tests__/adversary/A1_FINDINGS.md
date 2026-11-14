# A1 — Sync / Concurrency Adversary · Findings

**Target:** `packages/server/src/{store.ts, index.ts, db.ts}` + `packages/client/src/core/SyncClient.ts`
**Oracle:** build prompt + `docs/ARCHITECTURE.md` (ratified Checkpoint-0 decisions) + `shared/src/protocol.ts` + `shared/src/types.ts`.
**Method:** red-team. I cannot run `npm`/`vitest`; every finding ships as a concrete, runnable `vitest` file encoding the **secure / ratified** expectation. Tests that target a defect **FAIL** against the current scaffold (defect exposed); tests that target a ratified-and-implemented control **PASS** and stand as regression gates. **No fixes applied** (expose-only charter). I did **not** modify or overwrite A2's files.

Tests added (all under `packages/server/src/__tests__/adversary/`, named `sync_*.test.ts`):
- `sync_lww_concurrent.test.ts`
- `sync_reconnect_outbox.test.ts`
- `sync_pull_after_compaction.test.ts`
- `sync_connector_cascade.test.ts`
- `sync_presence_not_persisted.test.ts`

---

## Severity summary

| ID | Severity | Area | Test name | One-line |
|----|----------|------|-----------|----------|
| SY-1b | **P1** | LWW / stale-rev | `sync_lww_concurrent` › `[P1][SY-1b]` | `applyOps` ignores client `op.rev`; a stale-based write clobbers newer state — no stale-rev drop. |
| SY-1c | P2 | Idempotency | `sync_lww_concurrent` › `[P2][SY-1c]` | No idempotency key: redelivering an identical op advances `rev` and re-logs it. |
| SY-1a | P1 (gate) | LWW convergence | `sync_lww_concurrent` › `[P1][SY-1a]` | Convergence + monotonic rev for concurrent same-shape upserts (expected PASS; gate). |
| SY-2a | **P1** | Reconnect / outbox | `sync_reconnect_outbox` › `[P1][SY-2a]` | `flush()` splices the outbox at send time; an op on a socket that drops mid-flight is lost — not replayed. |
| SY-2b | P2 | Replay dedup | `sync_reconnect_outbox` › `[P2][SY-2b]` | No op-id/ack mechanism → reconnect replay can duplicate ops the server already persisted. |
| SY-2c | P2 | Outbox lifetime | `sync_reconnect_outbox` › `[P2][SY-2c]` | Root cause: `outbox.splice(0)` discards ops before any delivery ack. |
| SY-3a | **P1** | Durability / pull | `sync_pull_after_compaction` › `[P1][SY-3a]` | Compaction prunes `board_ops rev<=snap`; `pull(sinceRev<snap)` returns an incomplete delta and the client diverges. |
| SY-3b | **P1** | Durability / pull | `sync_pull_after_compaction` › `[P1][SY-3b]` | `opsSince` below the snapshot rev silently drops pruned ops with no re-snapshot signal. |
| SY-4a | P1 (gate) | Connector cascade | `sync_connector_cascade` › `[P1][SY-4a]` | Bound-shape delete emits sequenced cascade delete; persisted state drops the connector (expected PASS; ratified Decision #1). |
| SY-4b | P1 (gate) | Cascade convergence | `sync_connector_cascade` › `[P1][SY-4b]` | Reconnecting peer converges via `opsSince` incl. the cascade (expected PASS; gate). |
| SY-5a | P1 (gate) | Presence ephemerality | `sync_presence_not_persisted` › `[P1][SY-5a]` | `DocOp` union has no `presence` kind — presence can't enter the op-log (expected PASS; gate). |
| SY-5b | P1 (gate) | Presence ephemerality | `sync_presence_not_persisted` › `[P1][SY-5b]` | `index.ts` presence branch is broadcast-only, no store/db write (expected PASS; gate). |
| SY-5c | P2 (gate) | Presence ephemerality | `sync_presence_not_persisted` › `[P2][SY-5c]` | Persisted snapshot carries no presence-only fields (expected PASS; gate). |

> P1 (gate) / P1 means: the row is a defect if its test fails. Rows marked **(gate)** encode a ratified control I expect to already hold; they are standing regressions, not new defects.

---

## 1 · Server-sequenced LWW + stale-rev drop *(charter item 1)*

**Clause:** `protocol.ts` ServerMsg 'op' — *"apply idempotently; drop stale revs."* `ARCHITECTURE.md §Collaboration` — *"Per-shape last-writer-wins, server-sequenced … concurrent edits to the same shape are ordered by the server and the last write to land wins … reconcile against the server's sequenced `rev`."* `DocOp` carries an optional `rev?` — the declared base revision an edit was computed against.

- **SY-1b · P1 — No stale-rev rejection.** `store.applyOps()` assigns a fresh monotonic `rev` to **every** op and **never reads the client-supplied `op.rev`.** A client that computed an edit against rev N and submits it *after* the shape already advanced to N+1 still "wins" and clobbers the newer content. The protocol's *"drop stale revs"* contract has no server enforcement (and `SyncClient.onmessage` only overwrites `this.rev`, it never drops). Test: `[P1][SY-1b]` asserts the stale write is dropped → **FAILS today**.
- **SY-1c · P2 — No idempotency key.** `applyOps` mints a new rev per call, so an identical op redelivered (retransmit / outbox replay) re-appends to the op-log and advances head rev, contradicting *"apply idempotently."* Test: `[P2][SY-1c]` asserts a redelivery does not advance head rev → **FAILS today**.
- **SY-1a · P1 (gate) — Convergence + monotonicity.** Concurrent same-shape upserts should converge on the last-landed write with a single shape instance and strictly increasing revs. Test `[P1][SY-1a]` encodes this; expected **PASS** (per-shape replace is implemented), standing as a convergence gate.

## 2 · Reconnect outbox replay — no loss / no duplication *(charter item 2)*

**Clause:** `SyncClient.ts` header — *"reconnects with backoff and replays a local outbox so a brief disconnect loses no edits."* `protocol.ts` — *"apply idempotently."*

- **SY-2a · P1 — Edits lost across a mid-flight drop.** `flush()` does `this.outbox.splice(0)` the instant ops are handed to `ws.send()`, with **no server ack**. An op put on the wire on a socket that then drops (before the server received/persisted it) is already gone from the outbox and is **never replayed** on reconnect → silent edit loss. Test: `[P1][SY-2a]` drives the real `SyncClient` against a fake socket, drops it post-send, reconnects, and asserts the edit is replayed → **FAILS today**.
- **SY-2b · P2 — Replay can duplicate.** With no per-op id or ack/prune handshake, reconnect blind-replays the outbox on top of the fresh `join` snapshot, so ops the server *did* persist before the drop can be applied twice. Test: `[P2][SY-2b]` asserts a dedup/ack mechanism exists in the client → **FAILS today**.
- **SY-2c · P2 — Eager splice is the root cause.** `[P2][SY-2c]` pins the specific `outbox.splice(0)` anti-pattern with no pending/unacked retention → **FAILS today**.

## 3 · pull(sinceRev) correctness across compaction *(charter item 3)*

**Clause:** `ARCHITECTURE.md §Sync` — *"Persisted op-log + compacted snapshots"*; store flow — *"reconnecting peers pick the same ops up via `pull(sinceRev)`"*; store durability — *"a server restart loses nothing … hydrates from the latest snapshot and replays the op-log tail."* `index.ts` 'pull' branch relays **only** `store.opsSince(boardId, sinceRev)` as `op` frames (never a `snapshot`).

- **SY-3a / SY-3b · P1 — Compaction opens a pull gap.** `db.writeSnapshot()` runs `DELETE FROM board_ops WHERE board_id=? AND rev<=?` at the snapshot rev. Afterwards `opsSince(sinceRev)` for any `sinceRev < snapshot_rev` returns **only the post-snapshot tail** — pruned ops are gone, and the 'pull' path sends no snapshot to fill the gap. A client that was at an old rev, disconnected across a compaction, and reconnects via `pull` receives an **incomplete delta** and silently diverges (missing shapes). Tests `[P1][SY-3a]` (fold pulled delta onto base must equal server head) and `[P1][SY-3b]` (pruned op must still be retrievable or a re-snapshot signalled) → **FAIL today**. The reconnection `pull` lacks the snapshot-fallback that only the initial `join` path provides.

## 4 · Connector cascade on bound-shape delete *(charter item 4 — ratified Decision #1)*

**Clause:** `types.ts` — *"DANGLING POLICY: deleting a bound shape deletes its connectors."* `ARCHITECTURE.md` Decision #1 — cascade applied as *"additional, server-sequenced `delete` ops … so every live client AND every reconnecting client (via pull/opsSince) converges identically."* `index.ts` broadcasts each applied op (primary + cascade) with its rev.

- **SY-4a / SY-4b · P1 (gate).** Deleting a shape bound by a connector must emit the primary delete + a sequenced cascade delete of the connector, persist both, and let a reconnecting peer converge via `opsSince`. Tests assert (a) cascade present, (b) strictly increasing sequenced revs, (c) connector absent from the snapshot, (d) peer convergence. Expected **PASS** — this is implemented in `store.applyOps` (`boundConnectorIds` + per-connector `emit`). Stands as a regression gate against the cascade being dropped, unsequenced, or not persisted.

## 5 · Presence is ephemeral — never persisted *(charter item 5)*

**Clause:** `protocol.ts` — ClientMsg 'presence' *"ephemeral channel — never persisted."* `types.ts` Presence — *"(ephemeral; never persisted with the document)."* `ARCHITECTURE.md` — *"Presence is a separate, ephemeral channel … relayed but never persisted, so they create no board history."* `index.ts` presence branch is broadcast-only.

- **SY-5a/5b/5c · P1–P2 (gate).** Tests assert (a) the `DocOp` union — the only persisted op type — has **no** `presence` kind; (b) `index.ts`'s presence branch calls `broadcast(` but never `applyOps`/`appendOp`/`writeSnapshot`; (c) a persisted snapshot carries no presence-only keys (`cursor`, `following`, `presenting`, `selection`, `heartbeat`). Expected **PASS**; standing gates ensuring the ephemeral/persisted boundary can't silently rot (e.g. someone adding a `presence` DocOp kind or persisting presence in the store).

---

## How to run (when `npm` is available)

```bash
cd packages/server
npx vitest run src/__tests__/adversary/sync_lww_concurrent.test.ts \
               src/__tests__/adversary/sync_reconnect_outbox.test.ts \
               src/__tests__/adversary/sync_pull_after_compaction.test.ts \
               src/__tests__/adversary/sync_connector_cascade.test.ts \
               src/__tests__/adversary/sync_presence_not_persisted.test.ts
# or the whole adversary dir (runs A1 + A2):
npx vitest run src/__tests__/adversary/
```

**Expected outcome (not executed — I cannot run npm):**
- **FAIL (defects exposed):** SY-1b, SY-1c, SY-2a, SY-2b, SY-2c, SY-3a, SY-3b.
- **PASS (ratified-control gates):** SY-1a, SY-4a, SY-4b, SY-5a, SY-5b, SY-5c.

> Note on `sync_reconnect_outbox.test.ts`: SY-2a imports the real client via a relative path into `packages/client` and stubs a fake `WebSocket`/fake timers. If the monorepo's vitest config scopes module resolution strictly to `packages/server`, that one dynamic-import case may need a path/alias tweak; SY-2b and SY-2c are static source-scan assertions over `SyncClient.ts` and run regardless. All three still encode the defect.

## Prioritised fix order (recommendation, not implemented)
1. **P1 durability (SY-3a/3b):** on `pull`, if `sinceRev < snapshot_rev` send a fresh `snapshot` frame (or keep a retained op floor); never return a silent partial delta.
2. **P1 edit-loss (SY-2a/2c):** keep ops in a pending/unacked set until the server acks a rev; prune on ack, replay the pending set on reconnect.
3. **P1 LWW integrity (SY-1b):** have `applyOps` compare `op.rev` against the shape's current rev and drop/reject stale writes.
4. **P2 idempotency/dedup (SY-1c/2b):** add a client op-id; server keys idempotency off it so retransmits neither re-log nor duplicate.
