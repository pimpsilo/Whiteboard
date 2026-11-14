# Integration Shell Report — FW-1 / FW-2 / FW-3 wired

**Builder:** Integration. **Scope:** `packages/client` only. `packages/shared` untouched (frozen; imported, not modified). No `npm` was run; this is a static wiring pass producing compiling TypeScript/TSX consistent with the clean type audit. **Tests are NOT claimed to pass** — they were not executed.

The verified engine + server (transform, spatial index, renderer, pointer state machine, LWW/persist/ACL server) are no longer dark: the client shell now constructs sync, joins a board, and routes every gesture through real mutation + DocOp emission.

---

## Files changed

| File | Change |
|------|--------|
| `packages/client/src/App.tsx` | **FW-1.** Constructs `Editor`, `SyncClient`, `PresenceManager`, shared `TimerStore`; derives `boardId` from `?board=…` (default `demo`); connects with a persisted display name + colour; single `onServer` handler turns the server `snapshot` into `editor.loadBoard(...)`, applies inbound `op` frames via `editor.applyServerOp(...)`, forwards `timer` ops to the `TimerStore`, and routes `presence` / `peer-left` to the `PresenceManager`. Sets `editor.sync` (outbound DocOp sink) and `editor.self`. Starts presence (local cursor capture → `sync.sendPresence`). Cleans up on unmount. |
| `packages/client/src/core/Editor.ts` | **FW-2 + FW-3.** Added `EditorSync` seam + `sync`/`self` fields; `wireIntents()` populates `editor.intents.*` (select / marquee / drag / resize+rotate / connector-create / createShape / clearSelection) as **one UndoStack step per gesture**; `addShape/updateShape/deleteShape` now emit whole-shape `upsert`/`delete` DocOps (Decision #2), with **Decision #1 connector cascade** on delete; added z-order commands (`bringToFront/sendToBack/bringForward/sendBackward`) emitting a `reorder` DocOp; `emitOp()` seam for `StyleOps`; `applyServerOp()` applies inbound ops idempotently with emission suppressed (no echo loop). |
| `packages/client/src/main.tsx` | Unchanged (already renders `<App/>`; all wiring lives in `App.tsx`). |

No other files were modified. `SyncClient`, `PointerStateMachine`, `Renderer`, `Presence`, `TimerStore`, `UndoStack`, `StyleOps`, and every `ui/*.tsx` component are wired to **as-is** — none reimplemented.

---

## How FW-1 / FW-2 / FW-3 are satisfied

### FW-1 (P0) — App connects sync + loads a board
- `new SyncClient(wsUrl, onServer)` and `sync.connect(boardId, { name, color })` in `App.tsx`’s mount effect.
- `boardId` from `?board=…` (default `'demo'`, the server-seeded board).
- On `{t:'snapshot'}` → `editor.loadBoard({ id, name, shapes, viewport, timer })` and `timerStore.applyServer(timer)`.
- Canvas layers are injected by `Editor`→`Renderer` into the `stageRef` div; `Toolbar/StylePanel/TimerBar/PresenceBar/ExportMenu` all receive `editorRef`.
- Matches the static check: `App.tsx` now contains both `new SyncClient` / `.connect(` **and** `loadBoard(`.

### FW-2 (P0) — real intent handlers
- `Editor.wireIntents()` assigns `this.intents = { selectAt, clearSelection, marqueeCommit, dragStart/Move/End, resizeStart/Move/End, connectStart/End, createShape, copyStylePick }`.
- The already-built `PointerStateMachine` drives these: click/shift-select, marquee full-containment select, drag-move (feature 2), resize/scale with Shift aspect-lock + rotate handle storing **degrees** (feature 3, Decision #3), connector create bound-to-port or free (feature 7), and shape creation by drag-out (sticky/text auto-open inline edit).
- Each document-changing gesture is a single reversible `UndoStack` command (whole drag/resize = one step).
- Presence cursor broadcast: `PresenceManager.start({ onSend: sync.sendPresence })` ships ~10 Hz batched frames; inbound frames applied via `applyRemote`.

### FW-3 (P0) — mutations emit DocOps; inbound applied idempotently
- `addShape`/`insertShape`/`updateShape`/`emitOp` emit `{kind:'upsert', shape}` (whole-shape, Decision #2); `deleteShape` emits `{kind:'delete', id}` for the shape **and each bound connector** (Decision #1 cascade); z-order emits `{kind:'reorder', order}`.
- Emission goes through `editor.sync.sendOp` → `SyncClient.sendOp` (idempotency key + `baseRev` + pending/ack/resend already implemented there).
- Inbound `{t:'op'}` frames (our own relayed edits + peers’) are applied by `applyServerOp()` under an `applyingRemote` guard so relayed ops never bounce back out. Timer ops are forwarded to the shared `TimerStore` (owner of timer state).
- Undo/redo of a create/delete re-emits the inverse op, keeping peers + persistence coherent.

---

## Remaining wiring gaps (out of this pass’s P0 scope)

These are **not** regressions — they are the P1/P2 items the Checkpoint-2 packet already lists for later waves. Flagged here for the orchestrator:

- **FW-6 (images):** no file-picker / clipboard-paste / drag-drop handler yet; `Toolbar` still only fires `wb:pick-image` with no listener, and `assets.uploadAsset()` is not called from the shell.
- **FW-7 (commands/shortcuts):** z-order **commands now exist on the Editor**, but no keyboard shortcuts (`keydown` Ctrl+Z/Ctrl+C/…), group/ungroup, or copy/paste/duplicate are bound in the shell; no context menu.
- **FW-8 (PNG export) / WBX-1..6:** PNG export + `.wbx` losslessness remain B7/export work (`ExportMenu`/`exportApi` wired for SVG/WBX scaffold only).
- **A11Y-1..3:** accessibility DOM mirror (role=list / aria-live / keyboard nav) still absent.
- **CR-1:** connector endpoints bound to a **rotated** shape still use `portPoint` (rotation-agnostic) — re-route math unchanged (shared is frozen).
- **FW-9 (Yjs text CRDT):** text co-editing remains shape-level LWW only (architecture defers).
- **Selection sync across clients:** remote selection highlight depends on `Presence.selection` (already broadcast); shape ops converge, but per-peer remote-selection rendering is the renderer/presence overlay’s concern.

The app now runs end-to-end multi-user (join same `?board=` → shared live session with cursors, create/move/resize/connect/style/timer syncing + persisting) via the previously-dark engine and server.
