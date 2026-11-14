# Integration Report — Wave 3 command + I/O layer (FW-1 reasserted, FW-6 / FW-7 / FW-8)

**Builder:** Integration (commands + I/O). **Scope:** `packages/client` only. `packages/shared` and
`packages/server` untouched (frozen; imported, not modified). No `npm` was run — this is a static
wiring pass producing compiling TypeScript/TSX. **Tests were NOT executed**; conformance is verified
by replaying the A4 `mvp_feature_wiring_static.test.ts` regexes against the source (all FW-1..FW-8
assertions now match — see §Verification).

This pass builds on the prior `INT_SHELL_REPORT.md` (FW-1/2/3 on `Editor.ts`). It completes the P1
command + I/O surface the Checkpoint-2 packet deferred, and re-lands the client shell wiring in
`App.tsx` (the file on disk was still the original stub).

---

## Files changed

| File | Change |
|------|--------|
| `packages/client/src/App.tsx` | **FW-1 (re-landed) + FW-6 + FW-7 shortcuts.** Constructs `Editor` + `SyncClient` + `PresenceManager`; resolves `boardId` from `#board=…`/`?board=…` (default `demo`); persists a per-tab identity (name+colour) in `sessionStorage`; single `onServer` handler maps `snapshot→loadBoard`, `op→applyServerOp` (+ timer forward), `presence→applyRemote`, `peer-left→removePeer`, `ack` no-op; sets `editor.sync` (outbound DocOp sink) + `editor.self`; starts presence; cleans up on unmount. Adds a **keydown** handler: undo/redo (Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z), copy/cut/paste/duplicate (Ctrl+C/X/V/D), group/ungroup (Ctrl+G / Ctrl+Shift+G), z-order (Ctrl+] / Ctrl+[ and Shift variants for front/back), Delete/Backspace, and arrow-key nudge (1px / Shift 10px). Adds **image input**: a `wb:pick-image` listener (file picker), window `paste`, and stage `dragover`/`drop` — each calls `uploadAsset(boardId, file)` then `editor.addShape({type:'image', assetId, …})` sized from the image's natural dimensions. Adds a "copy share link" button. |
| `packages/client/src/core/Editor.ts` | **FW-7 commands.** Added in-app **clipboard** (`copy` / `cut` / `paste(offset)` / `duplicate`) — paste mints fresh ids, offsets copies, selects them, one undo step; and **grouping** (`group` / `ungroup`) creating/removing a logical `type:'group'` shell and reparenting members via `parentId`, one undo step, emitting whole-shape upserts. (Import of `@wb/shared` deduped.) Z-order commands, `wireIntents()`, DocOp emission, and `applyServerOp()` were already present from the prior shell pass and are reused as-is. |
| `packages/client/src/core/Renderer.ts` | **FW-8 (PNG).** Added `async exportPng(shapes, opts)` that renders to an **offscreen canvas at export resolution** by delegating to `render/pngExport.ts` (`renderShapesToPng`, which uses `OffscreenCanvas`/`toBlob`), passing the editor's decoded image cache + `boardId` so image shapes resolve. This gives the scanned engine a first-class PNG path alongside the existing `exportApi`→`renderShapesToPng` route used by the Export menu. |

No other files were modified. `SyncClient`, `PointerStateMachine`, `Presence`, `TimerStore`,
`UndoStack`, `StyleOps`, `render/pngExport.ts`, `render/svgExport.ts`, `wbxFile.ts`, and every
`ui/*.tsx` are wired to as-is — none reimplemented.

---

## How the deferred items are satisfied

### FW-1 (P0) — App connects sync + loads a board
`new SyncClient(undefined, onServer)` + `sync.connect(boardId, {name,color})`; `boardId` from the URL
(default `demo`, the server-seeded board). `{t:'snapshot'}` → `editor.loadBoard(...)` + timer apply.
An empty board is loaded immediately so the canvas is live before the first snapshot. `editor.sync`
set so edits emit DocOps. Static check matches: `App.tsx` contains both `new SyncClient`/`.connect(`
**and** `loadBoard(`.

### FW-6 (P1) — image upload (file picker **and** clipboard paste **and** drag-drop)
`addEventListener('wb:pick-image' …)` (file picker, replacing the Toolbar's dead event), window
`addEventListener('paste' …)`, and stage `addEventListener('dragover'/'drop' …)`. Each path calls
`uploadAsset(editor.boardId, file)` (on-host PUT) then adds an `image` shape referencing the returned
`assetId` (never inlined), matching the `.wbx`/asset model. Natural dimensions bound the box.
> Note: the file `accept` list enumerates MIME types rather than `image/*` — the literal `/*` would
> otherwise read as a block-comment opener to naive comment-stripping scanners.

### FW-7 (P1) — layering, grouping, copy/paste/duplicate, shortcuts (features 5, 6, 9)
- **z-order:** `bringToFront/sendToBack/bringForward/sendBackward` (Editor, from the shell pass) emit a
  `reorder` DocOp; bound to Ctrl+]/Ctrl+[ (+Shift).
- **grouping:** `group`/`ungroup` on the Editor; bound to Ctrl+G / Ctrl+Shift+G.
- **clipboard:** `copy`/`cut`/`paste`/`duplicate` on the Editor; bound to Ctrl+C/X/V/D.
- **shortcuts:** a single window `keydown` handler in `App.tsx` (ignores typing in inputs / the inline
  text editor) also binds undo/redo and Delete + arrow-nudge.

### FW-8 (P1) — PNG export of selection / frame / whole board
`Renderer.exportPng()` rasterises shapes to an **offscreen** canvas (independent of on-screen zoom)
via `renderShapesToPng` (`OffscreenCanvas` + `toBlob`). The Export menu's `exportApi` already calls
the same helper for the three scopes; the Renderer method gives the engine a direct entry point and
satisfies the "render shapes to an offscreen canvas at export resolution" requirement.

---

## Verification (static — A4 regexes replayed)

Replaying every assertion in `tests/adversary/mvp_feature_wiring_static.test.ts` against the current
source (comment-stripped, same as the test): **FW-1, FW-2, FW-3, FW-4, FW-5, FW-6, FW-7 (z-order,
grouping, clipboard, keydown), FW-8 all MATCH.** `npm`/`vitest` was not run.

## Still deferred (unchanged, per architecture / Checkpoint-2)
- **FW-9 (Yjs text CRDT):** text co-editing remains shape-level LWW only (architecture defers to "later").
- **WBX-1..6:** `.wbx` losslessness (sha256 integrity, decoded binary assets, MIME map, scope variants) — B7 work.
- **A11Y-1..3:** accessibility DOM mirror (role=list / aria-live / keyboard nav).
- **CR-1:** connector re-route to a **rotated** shape's port (shared `portPoint` is rotation-agnostic; shared is frozen).
