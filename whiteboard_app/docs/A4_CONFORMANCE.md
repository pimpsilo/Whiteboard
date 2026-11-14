# A4 — SPEC-CONFORMANCE Audit (Wave 2)

**Adversary:** A4 (spec-conformance). **Oracle:** `artifacts/collaborative_whiteboard_build_prompt.md`
(full MVP feature list 1–13 + essentials + non-functional) and `docs/ARCHITECTURE.md`
(incl. the frozen Checkpoint-0 ratified decisions). **Method:** static code analysis only (no `npm`).

## TL;DR

The repo is an **architecture-complete scaffold with inert feature surface**. The *hard cores*
are real and good: world-space transform + zoom-to-cursor (`shared/transform.ts`), uniform-grid
spatial index, DPR-aware layered Renderer with full per-type draw paths, an explicit
`PointerStateMachine`, and a genuinely solid server (`store.ts`: server-sequenced LWW, stale-rev
drop, idempotency, persist-before-broadcast, connector cascade per Decision #1, pull-after-compaction,
ACL + audit). The README itself says *"This is a **scaffold** … hard internals are stubbed with
`TODO:` markers."*

But a large fraction of the **MVP feature list is silently non-functional**: the client never
connects sync or loads a board, `editor.intents.*` are never assigned (so select/move/resize/
connector/create are all no-op optional-chaining calls), `Editor.addShape/updateShape/deleteShape`
never emit DocOps, and the Timer/Presence/avatar UIs are literal placeholders. B7's `.wbx` is a ZIP
skeleton that is **not lossless** (empty integrity map, no sha256 verification, assets stored as the
raw data-URL string, no MIME map, no scope variants). The mandated **accessibility semantic DOM
mirror does not exist**. One frozen decision (**#3 rotation = degrees**) is **violated end-to-end**:
`shapeBounds` treats `rotation` as radians while the Renderer converts degrees→radians.

Per the build prompt, dropping MVP features is only acceptable if **explicitly called out in the
README**; several are not, and even the ones acknowledged as "stub" remain MVP obligations.

---

## Coverage matrix

Legend: **P** = present/working · **p** = partial · **M** = missing/inert stub.

| # | MVP feature (prompt clause) | Status | Evidence (file · symbol) |
|---|------------------------------|:------:|--------------------------|
| — | World-space coord model, zoom-to-cursor, clamp (Core #1,#2) | **P** | `shared/transform.ts` `worldToScreen/screenToWorld/zoomAround/clampZoom`; `core.test.ts` pins no-drift |
| — | Layered DPR canvases + single rAF dirty loop (Core #3) | **P** | `core/Renderer.ts` scene+overlay, `resize()` DPR; `Editor.loop()` |
| — | Spatial index O(visible) culling/hit/marquee (Core #4) | **p** | `shared/spatialIndex.ts` good; but `Renderer.drawScene` loops **all** `editor.shapes` (A3 `render_culling_static`); AABB wrong for rotated shapes → **D3-1** |
| — | Pointer state machine + pinch (Core #5) | **p** | `core/PointerStateMachine.ts` complete… but emits into **unassigned** `editor.intents` → inert (**FW-2**) |
| — | Screen-space furniture constant size (Core #6) | **P** | `Renderer` `HANDLE_PX/PORT_PX/…` screen-space |
| — | Undo/redo command pattern (Core #7) | **p** | `core/UndoStack.ts` solid; used by StyleOps/StylePainter/InlineText only; no Ctrl+Z binding (**FW-7**) |
| 1 | Shared multi-user: join URL, live cursors, follow mode, avatar stack, remote selections | **M** | App never `new SyncClient`/`loadBoard` (**FW-1**); `core/Presence.ts` setters-only + TODO (**FW-5**); `ui/PresenceBar.tsx` returns empty `<div>` |
| 2 | Move & arrange: select, shift-select, marquee, drag, arrow-nudge | **M** | geometry computed in PSM but `intents.selectAt/dragStart/marqueeCommit` never assigned (**FW-2**); no keydown nudge (**FW-7**) |
| 3 | Viewport zoom (P) + object resize/scale handles, aspect-lock, rotate | **p** | pan/zoom works; resize/rotate handles draw, but `intents.resizeStart/Move/End` unassigned → no actual resize (**FW-2**) |
| 4 | Shared synced timer: start/pause/reset/set, authoritative `endsAt` | **p** | server+types correct (`store.sanitizeTimerOp`, `timerRemainingMs`); **UI is literal `<div>05:00</div>`** TODO (**FW-4**) |
| 5 | Layering (z-order) front/back/forward/backward + shortcuts | **M** | `reorder` op defined in protocol + handled in store; **no client code emits it**, no menu/shortcut (**FW-7**) |
| 6 | Grouping group/ungroup, nesting | **M** | `type:'group'` modeled + `parentId`; no group/ungroup command anywhere (**FW-7**) |
| 7 | Connectors: straight/elbow/curved, cardinal ports, auto-reroute, dangling policy | **p** | draw + routing + port snapping render; server cascade (Dec #1) works; but `intents.connectEnd` unassigned → cannot create; reroute ignores endpoint **rotation** (**CR-1**) |
| 8 | Frames: named containers, child move/scale, add/remove by drag, z-order | **p** | `Renderer.drawFrame` + `parentId` + seed; **no containment logic** (frame move doesn't move children; no reparent-on-drag) — inert with FW-2 |
| 9 | Persistence/autosave; undo/redo; copy/paste/duplicate; context menus; shortcuts; export PNG | **p** | server persistence/op-log/snapshot **P**; client copy/paste/duplicate **M**, context menu **M**, shortcuts **M**, PNG export **M** (**FW-7**, **FW-8**) |
| 10 | Style/inspector panel: fill presets+hex/rgb, border w/style, text b/i/size/family/color, recent colors, inline edit | **P** | `ui/StylePanel.tsx` + `core/StyleOps.ts` + `ui/InlineTextEditor.tsx` — genuinely implemented (mixed-state, localStorage recents, SVG-overlay editor, select-on-open) |
| 11 | Categorized shape libraries (data-driven) | **P** | `shared/library.ts` 5 categories; `ui/Toolbar.tsx` flyout; `StyleOps.addLibraryShape`; `render/shapeSvg.ts` |
| 12 | Style copier / format painter, multi-select, 1 undo step | **P** | `core/StylePainter.ts` `CopyStyleController` (capture→paint, full Style set, one undo) |
| 13 | Export: PNG selection/frame/board; **portable `.wbx` lossless** incl. images-by-assetId, styles, connectors, frames, groups, timer | **p→M** | `.wbx` round-trips the *model* logically (`core.test.ts`) but is **NOT lossless/spec-faithful**: empty integrity, no sha256 verify, assets stored as data-URL string w/o ext, no MIME map (Dec #5), no scope variants (**WBX-1..6**); **PNG export entirely missing** (**FW-8**) |
| E | Offline tolerance / reconnect no-loss | **P** (server/client core) | `core/SyncClient.ts` pending-map + ack + resend; `store.pullSince` — but unreachable until FW-1 wires it |
| E | Collaboration model: per-shape LWW + **Yjs text** for notes/tables/text | **p** | LWW **P**; Yjs/CRDT **M** (**FW-9**) — ARCHITECTURE defers to "later" |
| NF | IP / on-host / zero egress, docker-compose, asset sanitize, authz | **P** | `index.ts` on-host assets w/ nosniff+CSP+attachment, ACL, 20MB cap; covered by A1/A2/A3 egress/authz/asset tests |
| NF | **Accessibility: semantic DOM mirror, roles, keyboard nav, live-region** | **M** | only 4 decorative `aria-label`s on containers; no `role=list`, no `aria-live`, no `tabIndex`/arrow nav (**A11Y-1..3**) |
| NF | Quality: unit tests transform/index/reroute/timer + 2-client e2e | **p** | `shared/__tests__/core.test.ts` strong; `sync.e2e.ts` present; **connector reroute untested**, rotation-AABB test passes only because it feeds radians (masks D3-1) |

### Ratified Checkpoint-0 decisions — end-to-end honored?

| Decision | Honored? | Evidence |
|---|:---:|---|
| #1 Delete bound shape ⇒ delete connector | **Yes (server)** | `store.applyOps` `boundConnectorIds`+cascade; client `deleteShape` still TODO |
| #2 Whole-shape `upsert`, no field patches | **Yes** | `protocol.DocOp`; `store.applyToState` replaces whole |
| #3 Rotation in **degrees**, radians only at draw | **NO — violated** | `transform.shapeBounds` uses `Math.cos(rotation)` w/o deg→rad; `Renderer` uses `*Math.PI/180` → **D3-1/D3-2** |
| #4 Timer `expired` derived, stored idle/running/paused | **Yes** | `types.isTimerExpired`; `store.STORED_TIMER_STATES`+`sanitizeTimerOp` |
| #5 Asset MIME in `.wbx` manifest + server sidecar, never on shape | **Partial** | server sidecar ok (`assets.ts`); **`.wbx` manifest has no MIME map** → **WBX-4** |

---

## Findings & severities

Severity: **P0** = core promise broken / app non-functional for a headline feature · **P1** =
MVP feature missing or materially wrong · **P2** = spec detail / robustness gap.

### `.wbx` losslessness (feature 13 — B7) — `packages/client/tests/adversary/wbx_lossless.test.ts`
- **WBX-1 · P1** — `buildBundle` leaves `manifest.integrity = {}` (`wbx.ts` "TODO: fill with sha256"). Spec *requires* a per-file sha256 map.
- **WBX-2 · P1** — No sha256 is ever computed or verified on import (`loadBundle`/`importWbx` both "TODO: verify integrity"). Spec: *"the importer MUST … verify each sha256 before loading."*
- **WBX-3 · P1** — `exportWbx` stores the base64 **data-URL string** as the asset file bytes under `assets/<id>` (no extension, not decoded). Spec stores decoded binary at `assets/<assetId>.<ext>`; ids must match filenames + integrity map. ~33% bloat + broken layout.
- **WBX-4 · P1** — `WbxManifest` has no per-asset content-type/MIME field ⇒ ratified **Decision #5** not honored in the bundle; imported images can't recover their type.
- **WBX-5 · P1** — No "export selection"/"export frame" scope path; `buildBundle` always serializes the whole board with no subset/connector-between/asset-subset logic.
- **WBX-6 · P2** — `thumbnail.png` and `manifest.schemaUrl` (documented layout) never produced.

> Note: `core.test.ts` already asserts the *logical model* round-trips (ids, assetId, connector
> ports, classification). That is necessary but **not sufficient** for the spec's "lossless +
> integrity-verified + binary-asset + scoped" contract — hence the gaps above.

### Accessibility (non-functional, mandated) — `packages/client/tests/adversary/accessibility_mirror.test.ts`
- **A11Y-1 · P1** — No `aria-live` region anywhere; presence-join/edit announcements impossible.
- **A11Y-2 · P1** — No semantic shape-list (`role="list"`/`"listitem"`); only decorative container `aria-label`s.
- **A11Y-3 · P1** — Mirror is neither focusable (`tabIndex`) nor arrow-key navigable.

### Silently-dropped MVP features — `packages/client/tests/adversary/mvp_feature_wiring_static.test.ts`
- **FW-1 · P0** — `App.tsx` never instantiates/`connect()`s `SyncClient` and never `loadBoard()`s. Feature 1 ("open same URL → join live session") does not run; canvas is empty + offline.
- **FW-2 · P0** — `editor.intents.*` are never assigned, so select (f2), drag (f2), resize/scale (f3), connector-create (f7), shape-create are all optional-chaining **no-ops**.
- **FW-3 · P0** — `Editor.addShape/updateShape/deleteShape` mutate only the local model/index; **no DocOp emitted** ⇒ nothing syncs or persists; client-side Decision #1 cascade is a TODO.
- **FW-4 · P1** — `TimerBar` renders the literal `05:00`; no `endsAt` math, no start/pause/reset/set controls (feature 4).
- **FW-5 · P1** — `PresenceManager` has no `applyRemote/tickFollow/expireGhosts/interpolation`; `PresenceBar` renders an empty `<div>`. Cursors, follow-them/follow-me, ghost TTL, avatar stack absent (feature 1).
- **FW-6 · P1** — No image upload path: `Toolbar` fires `wb:pick-image` with **no listener**; no `paste`/`drop`/`dragover` handler; `uploadAsset()` never called (Images feature mandates file-picker **and** paste **and** drag-drop).
- **FW-7 · P1** — No z-order commands (f5), no group/ungroup (f6), no copy/paste/duplicate (f9), no `keydown` shortcut handler (f9). `reorder` op defined server-side but never emitted by any client code.
- **FW-8 · P1** — No PNG export anywhere (no `toDataURL/toBlob/OffscreenCanvas`); feature 9 & 13 "PNG of selection/frame/whole board" missing.
- **FW-9 · P2** — No Yjs/CRDT for note/table/text; concurrent typing resolves as whole-shape LWW (clobbers). Acceptable only if README explicitly defers it.

### Ratified-decision / connector correctness — `packages/server/src/__tests__/adversary/decisions_endtoend_static.test.ts`
- **D3-1 · P1** — `shared/transform.ts shapeBounds` treats `rotation` as **radians** (`Math.cos(rotation)`), while `Renderer` converts **degrees→radians** (`*Math.PI/180`). Decision #3 says degrees everywhere but the draw call. The shared AABB used for culling/hit-test/marquee/export framing is therefore **wrong for every rotated shape**. *(`packages/shared` is FROZEN → the fix is a hard-stop gate routed through the orchestrator; the test pins the defect.)*
- **CR-1 · P1** — `portPoint` "ignores rotation"; a connector bound to a rotated shape's port does not re-route to the rotated position. Feature 7 "re-routes when either endpoint … scales/moves" is only partially met (rotation not handled).
- **D3-2 · P2** — Documentation-vs-behavior: `shapeBounds` calls trig directly on `rotation` with no deg→rad conversion.

---

## Partial-but-real (credit where due)

Feature 10 (style/inspector incl. hex/rgb validation, mixed-state, shared persisted recents,
SVG-overlay inline editor with select-on-open), feature 11 (data-driven categorized libraries),
feature 12 (format painter with single-undo multi-paint), the server store (LWW/idempotency/
persistence/cascade/pull-after-compaction/ACL/audit), and the transform + spatial-index math are
**genuinely implemented** and backed by `core.test.ts` + the A1/A2/A3 adversary suites. The
conformance problem is almost entirely the **unwired client shell**: the engine parts exist but
nothing assembles them into a running multi-user app.

## How to run the new failing tests
```
cd packages/client && npx vitest run tests/adversary/wbx_lossless.test.ts \
  tests/adversary/accessibility_mirror.test.ts \
  tests/adversary/mvp_feature_wiring_static.test.ts
cd packages/server && npx vitest run src/__tests__/adversary/decisions_endtoend_static.test.ts
```
All four are standing regression gates: they FAIL today (pinning each gap) and pass once the
feature/decision is actually implemented end-to-end. None of them modify product code.
