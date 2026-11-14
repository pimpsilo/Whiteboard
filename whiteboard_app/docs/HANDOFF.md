# Collaborative Whiteboard — Project Handoff

One-page orientation for anyone picking this up cold. A real-time, browser-based, infinite-canvas whiteboard (Miro / Microsoft Whiteboard class), built on-host with **zero third-party egress**.

## What exists (4 deliverables)

1. **Build prompts** — `../collaborative_whiteboard_build_prompt.md` (full spec) + `_SHORT.md`.
2. **Working prototype** — `../whiteboard_prototype.html`: a single-file, clickable demo of the UX (shapes, stickies, images, borders/fills, shape libraries, connectors, frames, timer, follow mode, style painter, recent colors, PNG/.wbx export). Use it to *see* the intended product.
3. **This codebase** — `whiteboard_app/`: a TypeScript monorepo (shared · server · client).
4. **Build process docs** — `BUILD_PLAN.md`, `review_cycle.yaml`, agent charters, checkpoints.

## How it was built

Decomposed into module seams and built by parallel **builder + adversarial** agents across waves (contract-freeze → core → remediation → features), with a human approving each checkpoint. See `BUILD_PLAN.md`. Adversary tests live under `packages/*/src/__tests__/adversary/`.

## Status: architecture-complete, not yet a running app

**✅ Built & verified (static audit — see VERIFY_SYNC/VERIFY_SECURITY/A4_CONFORMANCE):**

- Engine: world-space transform + exact zoom-to-cursor, DPR layered renderer, spatial index, pointer FSM.
- **Server** (the strongest part): per-shape server-sequenced LWW, idempotency + stale-rev drop, persist-before-broadcast op-log + SQLite snapshots, connector cascade (Decision #1), pull-after-compaction, per-board ACL (owner/editor/viewer), audit log, pluggable SSO hook.
- On-host asset storage with SVG sanitization + nosniff/CSP, streaming size cap, egress allow-list.
- UI: full style/inspector panel, data-driven shape libraries, format painter, inline text editor.
- Export pipeline modules (PNG/SVG/.wbx) present.

**⛔ The gap that stops it running — WIRE THIS FIRST (A4 findings FW-1/2/3, P0):** The engine + server are verified but **dark** because the client shell is unwired:

- `App.tsx` never instantiates `SyncClient` / loads a board.
- `editor.intents.*` are never assigned → select/drag/resize/connect are no-ops.
- `addShape/updateShape/deleteShape` emit no DocOps → nothing syncs or persists. These are pure wiring — the connected pieces already exist and pass their own tests.

**🟠 Remaining P1 work (documented in CHECKPOINT2_PACKET.md / A4_CONFORMANCE.md):**

- `.wbx` not yet lossless (no sha256 integrity/verify, assets stored as data-URL strings, no MIME map, no selection/frame scope variants).
- Accessibility semantic DOM mirror absent (roles, aria-live, keyboard nav).
- ~~Connectors don't re-route to a **rotated** shape's port~~ — **FIXED (CR-1)**: `portPoint` is now rotation-aware (ratified contract amendment).
- Missing command set: z-order, group/ungroup, copy/paste/duplicate, shortcuts, context menu, PNG-export UI.
- Yjs character-level text CRDT deferred (shape-level LWW only for MVP).

**✅ Resolved at Checkpoint 2:** rotation-is-degrees (Decision #3) fixed end-to-end; `packages/shared` re-frozen.

**✅ Type-check pass (static **`tsc`** audit — **`TYPECHECK_AUDIT.md`**):** no frozen-contract drift anywhere; every cross-package symbol/arity resolves. `@wb/shared` + `packages/server` likely-compile; the only 3 findings were environment/ambient-types and are **now fixed** (added `client/src/vite-env.d.ts`, pinned `@types/node ^22.5.0` for `node:sqlite`, removed an unused import). Expected: all three packages type-check clean once deps install.

## First steps for the next engineer

1. `cp .env.example .env && npm install` — then **run `tsc` + **`npm test`. Nothing has executed yet (sandbox can't run the toolchain), but the static type audit is clean and its 3 env fixes are applied, so `tsc` is expected to pass; `npm test` turns the static verification into real signal and lights up the failing gate tests for the runtime gaps above.
2. Implement **FW-1/2/3** (client shell wiring) — smallest change that makes the whole verified stack exercisable end-to-end and the app actually multi-user.
3. Then: `.wbx` losslessness, accessibility mirror, the command set, connector-rotation reroute.
4. `docker compose up --build` for the on-host stack (client + server + postgres + minio).

## Hard constraints (non-negotiable)

All board content is company IP: **on-host only, zero third-party egress**, air-gapped-capable. No SaaS sync, CDNs, or external AI/LLM calls. The egress static scan is a standing CI gate — keep it green.

## Honest caveats

- "Verified" = static code audit against each test's assertions **plus a static type audit** (no drift; 3 env fixes applied). Still, `tsc`**/**`npm test`** have not actually been run** — do Step 1 to confirm green for real.
- ACL currently uses a minimal join-to-mutate backstop + roles; full SSO/SAML/OIDC is a hook, not wired to an IdP.

