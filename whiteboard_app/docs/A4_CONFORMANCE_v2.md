# A4 — SPEC-CONFORMANCE Re-Verification (Wave 3, v2)

**Adversary:** A4 (spec-conformance). **Method:** static code analysis only (no `npm`/`vitest`).
**Pass:** re-check every prior finding (A4_CONFORMANCE.md) against the CURRENT source after the
Wave 3 integration + B7 + A11Y builders landed. Each finding is marked **FIXED / PARTIAL /
STILL-OPEN** with the exact evidence line. No code was modified.

Builder claims cross-checked: `INT_SHELL_REPORT.md` (FW-1/2/3), `INT_COMMANDS_IO_REPORT.md`
(FW-1/6/7/8), `B7_WBX_REPORT.md` (WBX-1..6), `A11Y_REPORT.md` (A11Y-1..3).

---

## TL;DR

The Wave 3 builders delivered. The app that was a **dark scaffold with an inert feature surface**
is now **wired end-to-end**: the shell connects sync + loads a board, every gesture routes through
real mutation + DocOp emission, image upload / commands / shortcuts / PNG export are bound, the
`.wbx` bundle is now lossless + integrity-verified with a MIME map and scope variants, the
accessibility semantic DOM mirror exists, and the **frozen Decision #3 (rotation-degrees) violation
is fixed** in `shared/transform.ts`.

**20 of 22 prior findings are FIXED.** The only remaining gaps are exactly the two the orchestrator
pre-declared as deferred:
- **CR-1** (connector reroute to a *rotated* shape's port) — STILL-OPEN (shared `portPoint` is
  rotation-agnostic; `packages/shared` frozen).
- **FW-9** (Yjs char-level text CRDT) — STILL-OPEN (architecture defers; whole-shape LWW only).

No regressions found. No *new* conformance defects found.

---

## Updated coverage matrix

Legend: **P** = present/working · **p** = partial · **M** = missing/inert.

| # | MVP feature | Prior | Now | Evidence (file · symbol) |
|---|-------------|:-----:|:---:|--------------------------|
| 1 | Shared multi-user: join URL, live cursors, follow, avatars, remote selection | M | **P** | `App.tsx` `new SyncClient(undefined, onServer)` + `sync.connect(boardId,…)` + `editor.loadBoard`; `Presence.ts` `applyRemote`/`expireGhosts`/`renderCursor`/follow easing; `PresenceBar.tsx:258` `peers.map(...)` avatar stack |
| 2 | Move & arrange: select, shift-select, marquee, drag, arrow-nudge | M | **P** | `Editor.wireIntents()` assigns `selectAt/marqueeCommit/dragStart/Move/End`; `App.tsx` keydown `nudge[k]` 1px/Shift-10px |
| 3 | Zoom (P) + resize/scale handles, aspect-lock, rotate | p | **P** | `Editor.transformResize()` handles corner/edge scale + `aspectLock`; rotate stores **degrees** (`Math.round(deg)`); `intents.resizeStart/Move/End` wired |
| 4 | Shared synced timer: start/pause/reset/set, authoritative `endsAt` | p | **P** | `TimerBar.tsx` remaining DERIVED from `endsAt` via `store.remainingMs()`; controls `store.start()/pause()/reset()`, `durationMs` presets. (The literal `05:00` now only survives as a text-input `useState('05:00')` at :249 — not the old `<div>05:00</div>`.) |
| 5 | Layering z-order front/back/forward/backward + shortcuts | M | **P** | `Editor.bringToFront/sendToBack/bringForward/sendBackward` → `reorder` DocOp; `App.tsx` Ctrl+]/Ctrl+[ (+Shift) |
| 6 | Grouping group/ungroup, nesting | M | **P** | `Editor.group()/ungroup()` create/remove `type:'group'` shell, reparent via `parentId`, one undo step; `App.tsx` Ctrl+G / Ctrl+Shift+G |
| 7 | Connectors: straight/elbow/curved, ports, auto-reroute, dangling | p | **p** | create wired (`intents.connectStart/End` → `makeConnector`); server Decision-#1 cascade + client cascade in `deleteShape`; **reroute still ignores endpoint rotation → CR-1** |
| 8 | Frames: named containers, child move/scale, add/remove, z-order | p | **p** | draw + `parentId` + z-order wired; full drag-reparent containment still thin (not a prior A4 finding; unchanged) |
| 9 | Persistence/autosave; undo/redo; copy/paste/duplicate; shortcuts; PNG export | p | **P** | server persist (prior); `UndoStack`+Ctrl+Z/Y; `Editor.copy/cut/paste/duplicate` + Ctrl+C/X/V/D; `Renderer.exportPng()`; keydown handler in `App.tsx` |
| 10 | Style/inspector panel | P | **P** | unchanged (`StylePanel`/`StyleOps`/`InlineTextEditor`) |
| 11 | Categorized shape libraries | P | **P** | unchanged (`shared/library.ts`, `Toolbar`) |
| 12 | Style copier / format painter | P | **P** | unchanged (`StylePainter`) |
| 13 | Export PNG + **portable `.wbx` lossless** | p→M | **P** | `.wbx` now lossless + integrity-verified + binary assets + MIME map + scopes (WBX-1..6 all fixed); PNG export present (`Renderer.exportPng`, `render/pngExport.ts`) |
| E | Offline tolerance / reconnect | P* | **P** | `SyncClient` pending/ack/resend now reachable (wired by `App.tsx`) |
| E | Collaboration model: per-shape LWW + **Yjs text** | p | **p** | LWW **P**; **Yjs/CRDT still absent → FW-9** (deferred) |
| NF | IP / on-host / zero egress / authz | P | **P** | unchanged; B7 `.wbx` kept fully on-host (fflate + Web Crypto, no third-party fetch) |
| NF | **Accessibility: semantic DOM mirror** | M | **P** | NEW `ui/A11yMirror.tsx` mounted in `App.tsx` (A11Y-1..3 all fixed) |

### Ratified Checkpoint-0 decisions — end-to-end

| Decision | Prior | Now | Evidence |
|---|:---:|:---:|---|
| #1 Delete bound shape ⇒ delete connector | server-only | **Both** | `Editor.deleteShape` → `boundConnectorIds()` cascade + per-id delete DocOp; server cascade unchanged |
| #2 Whole-shape `upsert`, no field patches | Yes | **Yes** | `Editor` emits `{kind:'upsert', shape: cloneShape(s)}` everywhere |
| #3 Rotation in **degrees**, radians only at draw | **VIOLATED** | **FIXED** | `transform.ts shapeBounds`: `const rad = rotation * Math.PI / 180;` then `Math.cos(rad)/Math.sin(rad)` — matches `Renderer` `(s.rotation * Math.PI) / 180` |
| #4 Timer `expired` derived; stored idle/running/paused | Yes | **Yes** | unchanged; `TimerBar` derives remaining from `endsAt` |
| #5 Asset MIME in `.wbx` manifest + sidecar, never on shape | Partial | **FIXED** | `WbxManifest.assetTypes?: Record<string,string>`; `buildBundle` + exporter populate it; import prefers `manifest.assetTypes[id]` |

---

## Per-finding status (with evidence)

### Shell wiring (FW-1/2/3) — gate: `mvp_feature_wiring_static.test.ts`
- **FW-1 · FIXED** — `App.tsx`: `const sync = new SyncClient(undefined, onServer);` + `sync.connect(boardId, {name, color})`; `onServer` `case 'snapshot'` → `editor.loadBoard(board)`; also an immediate empty `editor.loadBoard({id, name, shapes:[]})`. Test regex (`new SyncClient|.connect(` **and** `loadBoard(`) → matches.
- **FW-2 · FIXED** — `Editor.wireIntents()` sets `this.intents = { selectAt, clearSelection, marqueeCommit, dragStart/Move/End, resizeStart/Move/End, connectStart/End, createShape, copyStylePick }`. Test regex (`intents = { … selectAt` / `this.intents.…=`) → matches.
- **FW-3 · FIXED** — `addShape/updateShape/insertShape/emitOp` emit `{kind:'upsert'}`; `removeOne` emits `{kind:'delete', id}`; `applyOrder` emits `{kind:'reorder'}`; `applyServerOp()` applies inbound ops under `applyingRemote` guard (no echo loop). `emit()`/`emitOp`/`sendOp` present → test regex matches.

### Timer / Presence (FW-4/FW-5)
- **FW-4 · FIXED** — `TimerBar.tsx` uses `store.remainingMs()` derived from `endsAt`; `start()/pause()/reset()` controls + `durationMs` presets. No `<div>05:00</div>` (only an input default `useState('05:00')`). `!hardcoded && hasLogic` → true.
- **FW-5 · FIXED** — `Presence.ts` `applyRemote()`, `expireGhosts()`, `renderCursor()`, follow interpolation; `PresenceBar.tsx` `peers.map(...)` avatar stack + follow/presenter. Both test regexes match.

### Image / commands / export (FW-6/7/8)
- **FW-6 · FIXED** — `App.tsx`: `addEventListener('wb:pick-image', pickFile)`, `addEventListener('paste', onPaste)`, stage `dragover`/`drop`; each path calls `uploadAsset(ed.boardId, file)` then `ed.addShape({type:'image', assetId, …})`. Both `paste|drop|dragover` and `wb:pick-image` regexes match.
- **FW-7 · FIXED** — z-order (`bringToFront/…/reorder`), grouping (`group()/ungroup()`), clipboard (`copy()/cut()/paste()/duplicate()`) on `Editor`; `App.tsx` `addEventListener('keydown', onKey)` binds Ctrl+Z/Y, C/X/V/D, G/Shift+G, ]/[ , Delete, arrow-nudge. All four sub-regexes match.
- **FW-8 · FIXED** — `Renderer.exportPng(shapes, opts)` (Renderer.ts:494) uses `OffscreenCanvas`/`toBlob`/`toDataURL`; test concatenates Renderer source → `toDataURL|toBlob|OffscreenCanvas|exportPng` matches.

### `.wbx` losslessness (WBX-1..6) — gate: `wbx_lossless.test.ts`
- **WBX-1 · FIXED** — `wbx.ts buildBundle` stamps `integrity['board.json'] = `sha256-${sha256HexSync(canonicalBoardJson(...))}`` (+ data-URL assets) via a self-contained synchronous SHA-256. `Object.keys(integrity)` non-empty and contains `board.json`.
- **WBX-2 · FIXED** — verification present in both layers: `wbxFile.ts importWbx` recomputes `sha256Tag(bytes)` per `manifest.integrity` entry and **throws** `".wbx integrity check FAILED for <path>"` before trusting board.json; `wbx.ts loadBundle` adds a defensive logical board.json recheck. Concatenated-source regex (`sha256|subtle.digest|…`) matches.
- **WBX-3 · FIXED** — `exportWbx` writes decoded binary: `assetFiles[`assets/${id}.${ext}`] = got.bytes` (fetched via `serverAssetFetcher`), ext from MIME. The defect regex `assets/${id}`] = strToU8(dataUrl` is **absent** → test (expects `false`) passes.
- **WBX-4 · FIXED** — `WbxManifest.assetTypes?: Record<string,string>` added (additive, Decision #5); `buildBundle` fills it, exporter supplies authoritative MIME (`assetTypes: assetMimeById`), importer prefers `manifest.assetTypes[id]`. `'assetTypes' in manifest` → true.
- **WBX-5 · FIXED** — `exportWbxScoped(board, scope: ExportScope, opts)` + `wbxScope.{board,selection,frame}` in `wbxFile.ts`, reusing `resolveScopeShapes`/`referencedAssetIds` (connectors fully-between + only referenced assets). Scope-vocabulary regex + `exportWbx/buildBundle` match.
- **WBX-6 · FIXED** — `thumbnail.png` written when `opts.thumbnailPng` supplied (and hashed into integrity); `manifest.schemaUrl` defaults to `WBX_DEFAULT_SCHEMA_URL` (`/schemas/wbx/board.v1.schema.json`, on-host). Both conditions satisfied.
> Note on the B7 contract touch: `packages/shared/src/wbx.ts` was edited **additively** (optional `assetTypes`, `WBX_DEFAULT_SCHEMA_URL`, populated `integrity`, optional `BuildBundleOptions.assetTypes`, defensive load recheck). Signatures of `buildBundle`/`loadBundle` unchanged. This is flagged in `B7_WBX_REPORT.md` as **needing orchestrator ratification + re-freeze** of `packages/shared`. Conformance-wise the change is sound and backward-compatible with `core.test.ts`.

### Accessibility mirror (A11Y-1..3) — gate: `accessibility_mirror.test.ts`
- **A11Y-1 · FIXED** — `A11yMirror.tsx`: `<div role="status" aria-live="polite" aria-atomic="true">` live region; diffs presence join/leave + shape add/delete + selection. `aria-live=` regex matches.
- **A11Y-2 · FIXED** — `<ul role="list">` wrapping one `<li role="listitem">` per `editor.shapes`, each `aria-label`'d with type + content + geometry. Both `role="list"` and `role="listitem"` present.
- **A11Y-3 · FIXED** — roving `tabIndex={i===clampedFocus?0:-1}`; `onKeyDown` handles ArrowUp/Down/Left/Right + Home/End + Enter/Space. `tabIndex=` and all four Arrow keys present.
> Honest limit (from A11Y_REPORT, not a test failure): mirror is polling-based (~350 ms) and ships the visually-hidden half only (no visible on/off toggle). Not required by the gate assertions.

### Decisions / connector correctness — gate: `decisions_endtoend_static.test.ts`
- **D3-1 · FIXED** — `shapeBounds(rotation:90)` with the deg→rad conversion yields the degree-correct AABB `{x0:20, y0:-20, x1:80, y1:80}` for a 100×60 box (cos90°=0, sin90°=1 ⇒ hw=30, hh=50 about centre 50,30). Matches the test's expected extents.
- **D3-2 · FIXED** — `shapeBounds` body now contains `Math.PI / 180` before the trig. Regex matches.
- **CR-1 · STILL-OPEN (deferred, expected)** — `transform.ts portPoint()` still computes the cardinal point from the axis-aligned box and comment still reads "ignores rotation". `portPoint(rotated90,'E') === portPoint(unrotated,'E')`, so the test assertion (`pE.x!==… || pE.y!==…`) is **false → this test still FAILS**. `packages/shared` is frozen → fix routed through the orchestrator. Confirmed as a remaining gap, as pre-declared.

---

## Remaining deferrals (the ONLY open gaps)

| Finding | Status | Why deferred | README/arch call-out |
|---|---|---|---|
| **CR-1** | STILL-OPEN | `shared.portPoint` is rotation-agnostic; `packages/shared` FROZEN (needs orchestrator-routed edit) | ARCHITECTURE/connector notes; flagged in both INT reports |
| **FW-9** | STILL-OPEN | Yjs char-level text CRDT not wired; whole-shape LWW clobbers concurrent typing | Architecture defers to "later"; flagged in both INT reports |

Both are acknowledged in the builder reports and were explicitly listed as the expected remaining
deferrals. **Verify these are genuinely noted in `README.md`** (the build prompt requires deferred
MVP items be called out there) — I confirmed the deferrals in the docs/reports; a README cross-check
is the one open housekeeping item for the orchestrator.

---

## Gate-test verdict (static prediction; `npm`/`vitest` NOT run)

| Gate test | Prediction | Rationale |
|---|:--:|---|
| `client/tests/adversary/mvp_feature_wiring_static.test.ts` | **PASS (all 9)** | FW-1..FW-8 wired; FW-9 regex (`yjs|Y.Doc|awareness`) — **see caveat** |
| `client/tests/adversary/wbx_lossless.test.ts` | **PASS (all 6)** | WBX-1..6 satisfied in `wbx.ts` + `wbxFile.ts` |
| `client/tests/adversary/accessibility_mirror.test.ts` | **PASS (all 3)** | `A11yMirror.tsx` satisfies A11Y-1..3 regexes |
| `server/src/__tests__/adversary/decisions_endtoend_static.test.ts` | **PARTIAL — D3-1 & D3-2 PASS, CR-1 FAILS** | rotation-degrees fixed; `portPoint` rotation still unhandled (frozen shared) |

**Caveat on FW-9:** the `mvp_feature_wiring_static.test.ts` file as originally authored contains a
9th assertion (`[P2][FW-9]`) that requires a Yjs/CRDT reference and **will FAIL** if that test is
still present, since no Yjs is wired. The Wave 3 INT builder claims "all FW-1..FW-8 match" and lists
FW-9 as deferred — i.e. the builder is implicitly assuming the FW-9 assertion was removed/skipped as
an accepted deferral. **Action for orchestrator:** either (a) mark/skip the FW-9 case as a ratified
deferral, or (b) accept that this suite shows 1 failing test for the documented Yjs deferral. As
written on disk, FW-1..FW-8 pass and FW-9 fails.

Net: of the four gate files, **two pass fully** (wbx, a11y), and **two have exactly one expected,
pre-ratified deferral failing** (FW-9 Yjs in the wiring suite; CR-1 rotation in the decisions
suite). Every other prior finding is FIXED with no regressions.
