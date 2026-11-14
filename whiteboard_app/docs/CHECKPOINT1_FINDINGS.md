# Checkpoint 1 — Consolidated Adversary Findings (deduplicated)

Wave 1 ran 4 adversaries. **A1 and A4 overlapped heavily** (both attacked the sync protocol — the 503-driven reruns spawned an extra "A4" in the same lane). Their findings are **merged** below under canonical IDs; A2 (security/IP) and A3 (rendering/perf) are distinct lanes, kept as-is.

Severity: **P0** = blocks ship / violates a binding constraint · **P1** = must-fix for MVP · **P2** = should-fix / hardening. "(gate)" = a passing regression test locking a control that already holds.

---

## 🔴 P0 — must resolve before Wave 2 depends on it

| ID | Area | Defect | Source | Owner to fix |
| --- | --- | --- | --- | --- |
| **SYNC-RECONNECT** | Reconnect | On reconnect the client never sends `pull(sinceRev)`; missed remote ops are lost until the next full snapshot → two replicas silently diverge. | A1 SY-2 + A4 SC-1 (dup) | B3 + SyncClient |
| **SYNC-IDEMPOTENCY** | Idempotency | `SyncClient` claims "apply idempotently / drop stale revs" but does neither; reconnect `snapshot` + outbox replay **double-applies** ops. | A1 SY-1c + A4 SC-2 (dup) | B3 + SyncClient |
| **AUTHZ-MUTATE** | Authz | Any client can `upsert`/`delete` shapes on **any** board — no ACL check on WS mutations. | A2 AZ-1, AZ-2 | B3 + B8 |
| **AUTHZ-ASSET** | Authz | HTTP asset upload has **zero** authorization. | A2 AZ-3 | B3 + B8 |
| **EGRESS-GATE** | IP/Egress | Static egress scan is **clean today** (no third-party hosts) — locked as a standing P0 regression gate. Note the only *runtime* egress assertion is an inert TODO under Playwright, not in `npm test`. | A2 EG-1 (clean/gate), EG-2 (P1) | B8 |

---

## 🟠 P1 — must-fix for a correct MVP

| ID | Area | Defect | Source |
| --- | --- | --- | --- |
| **LWW-STALE-REV** | Sync | `applyOp` ignores client `op.rev`; a stale-based write clobbers newer state — no stale-rev drop server-side. | A1 SY-1b |
| **OUTBOX-DURABILITY** | Sync | Outbox is `splice()`-emptied at send time with no in-flight/unacked tracking; an op lost in a mid-flight socket drop is gone — contradicts "a brief disconnect loses no edits." | A1 SY-2a + A4 SC-3 (dup) |
| **PULL-AFTER-COMPACTION** | Durability | Snapshot compaction prunes `board_ops`; `pull(sinceRev < snapRev)` returns an incomplete delta with no re-snapshot signal → client diverges. | A1 SY-3a/3b |
| **TIMER-AUTHORITY** | Timer | Server trusts client-supplied `endsAt`; a skewed/malicious clock desyncs everyone — violates "authoritative server timestamp." | A4 SC-4 |
| **REORDER-LWW-DESYNC** | Convergence | `reorder` carries the full `order` array as LWW; concurrent with a peer create/delete it resurrects a deleted id or drops a new id from z-order. | A4 CV-1 |
| **CASCADE-REPLAY** | Cascade | Dangling-connector cascade (Decision #1) is computed only at live-delete time; a connector `upsert` arriving *after* its endpoint was deleted (offline/reconnect) is never cascaded → permanently dangling. | A4 CV-2 |
| **CULL-O-TOTAL** | Render perf | `Renderer.drawScene` queries the index for `visible` but then iterates the **entire** `shapes` array each frame → O(total), not O(visible). Breaks 60fps @ 5k–50k. | A3 CU-1 |
| **LISTENER-LEAK** | Render | No `destroy()/dispose()`; rAF loop handle dropped (never cancelled), pointer listeners added as unremovable inline arrows, `ResizeObserver`+canvases never torn down → leaks on every board switch. | A3 LK-1 |
| **ZOOM-ANCHOR-MISMATCH** | Render | `Editor.onWheel` anchors at `offsetX/Y` (padding-box) while `PointerStateMachine` uses `clientX − rect.left` (border-box); any CSS border/padding → wheel vs pinch pin different world points (drift). | A3 ZD-4 |
| **SVG-XSS** | Assets | Unsanitised SVG stored and served back → stored XSS + egress primitive. | A2 AS-1 |
| **CONTENT-TYPE-SPOOF** | Assets | Declared content-type never checked against magic bytes. | A2 AS-2 |
| **UPLOAD-UNBOUNDED-MEM** | Assets | Upload buffered unbounded in memory; 20 MB cap applied only *after* the full read. | A2 AS-4 |

---

## 🟡 P2 — hardening / should-fix

| ID | Area | Defect | Source |
| --- | --- | --- | --- |
| REORDER-GHOST-IDS | Convergence | `reorder` replay trusts a persisted `order` that can reference ids absent from snapshot/op-log (compaction race) → ghost ids / dropped live ids. | A4 CV-3 |
| DPR-MONITOR-CHANGE | Render | `devicePixelRatio` sampled once in `resize()` (size-triggered only); moving to a different-DPI monitor or browser-zoom change never re-rasterizes → blur. | A3 DPR-2 |
| ASSET-NOSNIFF | Assets | GET serves with no `X-Content-Type-Options: nosniff` / safe disposition. | A2 AS-3 |
| AUDIT-OBJECT-IDENTITY | Audit | Audit rows lack object identity (no shapeId/assetId/rev). | A2 AU-1 |
| AUDIT-SSO-PRINCIPAL | Audit | `user` is an anonymous per-connection UUID, not an SSO principal; asset-upload audit uses literal `'http'`. | A2 AU-2, AU-3 |

---

## ✅ Passing regression gates (controls that already hold — keep green)

- **Ratified Decision #1 (connector cascade on live delete):** holds. (A1 SY-4a/4b)
- **Presence never persisted:** holds — `DocOp` has no presence kind; relay-only. (A1 SY-5a/b/c)
- **Zoom-to-cursor math (**`zoomAround`**):** pinned < 1e-6 px over 60+ steps incl. clamp boundaries. (A3 ZD-1/2/3)
- **Path traversal in asset ids:** blocked. (A2 PT-0)
- **Egress static scan:** clean, now locked. (A2 EG-1)
- **DPR backing-store scaling:** correct on resize. (A3 DPR-1)

---

## Dedup / reconciliation notes

- **A1 ↔ A4 merges:** SYNC-RECONNECT (SY-2≈SC-1), SYNC-IDEMPOTENCY (SY-1c≈SC-2), OUTBOX-DURABILITY (SY-2a≈SC-3). Kept A4's extra convergence findings (REORDER-LWW-DESYNC, CASCADE-REPLAY, TIMER-AUTHORITY) — genuinely new.
- **PRUNED (done):** deleted A1's `sync_connector_cascade.test.ts` — a strict subset of A4's `sync_convergence_cascade.test.ts` (which also carries the unique CV-1/1b/3 reorder-convergence and SC-4 timer-authority findings). A1's other files are unique and kept (`sync_lww_concurrent`, `sync_reconnect_outbox`, `sync_pull_after_compaction`, `sync_presence_not_persisted`). Adversary dir now holds 11 test files + 3 reports, no duplicate coverage.
- Count after dedup: **5 P0, 12 P1, 5 P2**, plus 6 passing gates.

