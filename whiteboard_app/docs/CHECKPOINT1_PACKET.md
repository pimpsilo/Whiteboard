# Checkpoint 1 — Review Packet (Wave 1 complete)

Orchestrator summary for human sign-off. Scaffold grew 48 → 90 files. 7 agents ran (2 reruns after
503 service overloads). All deliverables verified by inspecting files on disk, not the status panel.

---

## 1 · Feature burndown (MVP checklist from the build prompt)

Legend: ✅ implemented (pending test run) · 🟡 partial / integration-gapped · 🔴 defect found · ⬜ Wave 2

| Feature | State | Notes |
|---------|-------|-------|
| World-space transform + zoom-to-cursor | ✅ | `shared/transform.ts`; A3 gates pass < 1e-6 px drift |
| Layered canvases + rAF + DPR | 🟡 | implemented; **CULL-O-TOTAL** (P1) + **LISTENER-LEAK** (P1) |
| Spatial index / culling | 🔴 | index built, but drawScene iterates all shapes (P1) |
| Object model + types | ✅ | frozen `shared/types.ts` |
| Select / move / resize / z-order | ✅ | B4 wired (resize, multi, nudge, z-order) |
| Grouping (nestable) | 🟡 | present; needs integration test |
| Frames (containment) | 🟡 | present; needs integration test |
| Connectors + cardinal snap + auto-reroute | 🟡 | present; **CASCADE-REPLAY** (P1) across snapshot boundary |
| Real-time sync (per-shape LWW) | 🔴 | **SYNC-RECONNECT / SYNC-IDEMPOTENCY (P0)**, **LWW-STALE-REV (P1)** |
| Persistence (SQLite op-log + snapshot) | 🔴 | **PULL-AFTER-COMPACTION (P1)** |
| Image assets (on-host) | 🔴 | **AUTHZ-ASSET (P0)**, **SVG-XSS / spoof / unbounded (P1)** |
| Presence + cursors | ✅ | relay-only; gates pass (never persisted) |
| Follow mode (both ways) | 🟡 | scaffolded in Presence.ts; needs wiring |
| Shared timer | 🔴 | **TIMER-AUTHORITY (P1)** — server must stamp endsAt |
| Styling panel (fill/border/text) | ✅ | B5 `StylePanel.tsx` full |
| Shape libraries (categorized) | ✅ | B5 data-driven + `shapeSvg.ts` |
| Style painter | ✅ | B5 `StylePainter.ts` |
| Recent-colors (shared, persisted) | ✅ | B5 localStorage |
| Export PNG/SVG + .wbx | ⬜ | Wave 2 (B7) |
| Access control / SSO / audit | 🔴 | **AUTHZ-MUTATE (P0)**; audit P2s |
| Zero-egress / on-host | ✅ | **EGRESS-GATE** clean + locked (P0 gate); runtime assert inert (EG-2 P1) |

**Shape of it:** the *feature surface* is largely in place after one wave; the gaps are **correctness &
security defects** in sync, persistence, assets, and render-perf — exactly what the adversaries exist to find.

---

## 2 · Test status (cannot run `npm` in-session — authored, ready to run)
- **Unit/happy-path:** `shared/core.test.ts` (25 assertions), `server/lww.test.ts`, `server/cascade.test.ts`.
- **Adversary:** 11 test files (5 sync, 5 security, 1 render-static) + 5 client render tests + 3 reports.
- ⚠️ None executed here. First Wave-2 integration step must `npm install && npm test` to turn these red/green for real.

## 3 · Consolidated defects — see `CHECKPOINT1_FINDINGS.md`
**5 P0 · 12 P1 · 5 P2 + 6 passing gates.** P0s: SYNC-RECONNECT, SYNC-IDEMPOTENCY, AUTHZ-MUTATE,
AUTHZ-ASSET, EGRESS-GATE(clean/locked).

---

## 4 · Decisions needed from you (before Wave 2)

**D1 — P0 remediation timing.** The 4 actionable P0s (reconnect, idempotency, authz×2) are in B3/B8's
domain. Fix them as a **Wave 1.5 remediation pass** before new features, or fold into Wave 2 alongside
feature work?

**D2 — Authz scope for MVP.** Full SSO/ACL is Wave 2 (B8). For the P0 authz gaps now, ship a
**minimal room-membership check** (you must have joined a board to mutate it) as the MVP backstop, with
SSO/ACL as the follow-on? Or hold mutations entirely until full ACL lands?

**D3 — Wave 2 scope.** Proceed with B6 (collab UX/follow/timer-authority fix), B7 (export incl. .wbx),
B8 (platform/authz/egress-runtime) + A4-style conformance adversary — in parallel, same checkpoint-per-wave model?

**D4 — Timer authority fix owner.** TIMER-AUTHORITY (P1) sits between shared contract and server. Assign
to **B3** (server stamps endsAt on receipt) — agreed?

---

## 5 · Orchestrator recommendation
Run a short **Wave 1.5 remediation** (B3 + B8 only) to clear the 4 actionable P0s and the top sync/render
P1s, re-run the relevant adversaries to confirm red→green, **then** start Wave 2 features. Rationale: Wave 2
(export, collab) builds directly on sync + persistence + authz — fixing those first prevents building on
known-broken foundations.
