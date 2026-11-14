# Checkpoint 2 — Review Packet (Wave 2 complete)

Orchestrator summary. Wave 2 (features) + the B8 split + the human-approved rotation-contract fix are done.
Verified by inspecting deliverable files, not status panels (several agents hit 503 overloads and were
re-run / split to complete).

---

## 1 · What landed in Wave 2

| Agent | Delivered | Verdict |
|-------|-----------|---------|
| B6 collab UX | `Presence.ts` (cursors, follow both-ways), `PresenceBar.tsx` (avatars/follow UI), `TimerBar.tsx` (controls, derived remaining) | ✅ (UI finished on rerun) |
| B7 export/IO | `wbxFile.ts` (PNG/SVG/.wbx scaffold) | ⚠️ `.wbx` not yet lossless (see §3) |
| B8a ACL | role API (owner/editor/viewer), grant/revoke, viewers can't mutate, first-joiner claims board | ✅ (rerun, balanced/low) |
| B8b SSO/hardening | `auth.ts` pluggable principal, nginx TLS, `DEPLOYMENT.md`, de-redacted compose/.env | ✅ |
| A4 conformance | full coverage matrix + 4 new failing gate tests | ✅ |
| **Rotation fix** | `shapeBounds()` deg→rad (Decision #3), masking test corrected, shared re-frozen | ✅ (human-approved gate) |

---

## 2 · Feature burndown (MVP) — A4 coverage matrix, condensed

**Genuinely implemented & test-backed (P):** world-space transform + zoom-to-cursor · layered DPR
renderer · spatial index · pointer state machine · style/inspector panel (feat 10) · shape libraries
(11) · format painter (12) · **server**: LWW + idempotency + persist-before-broadcast + connector
cascade + pull-after-compaction + ACL + audit · on-host/zero-egress/asset security.

**Present but inert or partial (p):** object manipulation, resize, connectors, frames, timer
(server+types correct, UI/ wiring gaps) · `.wbx` (model round-trips, not spec-lossless).

**Missing (M):** client shell wiring (the big one) · z-order/group/copy-paste/shortcuts/context-menu
commands · PNG export · accessibility DOM mirror · Yjs text CRDT (architecture defers).

---

## 3 · Open findings (post-rotation-fix)

### 🔴 P0 — the integration gap (why the app doesn't run yet)
The verified engine + server are **dark** because the client shell is unwired:
- **FW-1** — `App.tsx` never instantiates `SyncClient` / loads a board → empty, offline canvas.
- **FW-2** — `editor.intents.*` never assigned → select/drag/resize/connector-create are no-ops.
- **FW-3** — `addShape/updateShape/deleteShape` mutate locally but **emit no DocOp** → nothing syncs/persists.

> These are pure *wiring*, not new subsystems — the pieces they connect already exist and pass their
> own tests. This is the classic multi-agent "fell-in-the-seam" integration gap.

### 🟠 P1
- **WBX-1..5** — `.wbx` not lossless: empty integrity map, no sha256 verify, assets stored as raw
  data-URL strings (no decode/ext), no MIME map (Decision #5 not honored in bundle), no selection/frame
  scope variants.
- **A11Y-1..3** — accessibility DOM mirror absent (no `role=list`, `aria-live`, keyboard nav).
- **CR-1** — connectors don't re-route to a **rotated** shape's port (`portPoint` ignores rotation).
- **FW-7/FW-8** — z-order / group / copy-paste / shortcuts / context-menu / PNG-export commands missing.

### 🟡 P2
- WBX-6 (thumbnail + schemaUrl), DPR-on-monitor-change, audit field richness.

### ✅ Resolved this checkpoint
- **D3-1 rotation-in-degrees** — fixed end-to-end, shared re-frozen.

---

## 4 · Decisions needed from you

**D-A · Wave 3 shape.** Recommended: a focused **integration wave** that (a) wires the client shell
(FW-1/2/3) so the app actually runs multi-user, then (b) finishes `.wbx` losslessness (B7), (c) adds the
accessibility mirror, (d) the missing command set (z-order/group/copy-paste/shortcuts/PNG). Run as
builders + a re-run of A4 to flip its gate tests green. Proceed?

**D-B · Sequencing.** Do FW-1/2/3 **first and alone** (smallest change that makes everything testable
end-to-end), then the rest — or batch all Wave 3 builders in parallel like Wave 2?

**D-C · Yjs text CRDT.** Architecture defers character-level text co-editing to "later." Keep deferred
for MVP (shape-level LWW only), or pull it into Wave 3?

---

## 5 · Orchestrator recommendation
Run **Wave 3 as integration-first**: a single focused pass to wire FW-1/2/3 and prove the app runs
end-to-end (this also makes the whole sync/persistence/ACL stack — already verified in isolation —
actually exercisable), then a second batch for `.wbx`, a11y, and the command set. Keep Yjs deferred.
This is the shortest path from "architecture-complete scaffold" to "running MVP."
