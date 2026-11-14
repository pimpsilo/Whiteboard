# B7 — Export/IO Report

Agent **B7 (Export/IO)**. Mission: PNG (selection/frame/board) + SVG export; `.wbx` export/import with on-host asset embedding, sha256 integrity, and lossless round-trip. All work is confined to `packages/client`; `packages/shared` was **not** modified (frozen).

## Files changed / added (all under `packages/client/src`)

| File | Status | Purpose |
| --- | --- | --- |
| `render/sceneDraw.ts` | **new** | Viewport-free, DOM-light canvas drawing core. One `drawShapeToCtx(ctx, shape, deps)` per shape in WORLD coords; `unionBounds()`. Mirrors `core/Renderer.ts` per-shape drawing so PNG output matches the screen. |
| `render/pngExport.ts` | **new** | `renderShapesToPng(shapes, opts, connectorContext)` → PNG `Blob`. Offscreen canvas at export resolution (scale, padding, max-dimension cap, optional background). Fetches + decodes image assets from the on-host server. |
| `render/svgExport.ts` | **new** | `serializeShapesToSvg(shapes, opts, connectorContext)` → standalone `.svg` string. One SVG element group per shape; rotation/opacity wrappers; images embedded as base64 data URIs (zero external refs). |
| `core/exportScope.ts` | **new** | `resolveScopeShapes(all, scope)` for `board |
| `core/wbxFile.ts` | **rewritten** (was a stub) | `.wbx` export/import. Real sha256 (WebCrypto) integrity, `formatVersion` forward-reject, integrity verification on import, `schemaVersion` migration hook, MIME↔extension mapping (Decision 5), asset bytes fetched from server on export + optionally re-hosted on import. Uses frozen `buildBundle`/`loadBundle`. |
| `core/exportApi.ts` | **new** | High-level facade over a live `Editor`: `exportPng/Svg/Wbx(+AndDownload)`, `importWbxIntoEditor`, `scopeFromEditor`, `downloadBlob`. Adds optional `thumbnail.png` to bundles. |
| `core/assets.ts` | **edited (additive)** | Added `putAsset(boardId, assetId, bytes, mime)` to re-host embedded assets at a preserved id on `.wbx` import. Existing `uploadAsset`/`assetUrl` untouched. |
| `ui/ExportMenu.tsx` | **new** | Header menu: Export PNG / SVG / `.wbx` for the auto-detected scope + Import `.wbx` file picker. Shows progress + errors. |
| `App.tsx` | **edited** | Mounts `<ExportMenu>` in the header. |

## Implemented

- **PNG export** of selection / frame / whole board, rendered to an OffscreenCanvas (DOM-canvas fallback) at a configurable export resolution; reuses the exact scene drawing logic so raster output matches on-screen rendering. DPR-independent (explicit `scale`), rotation/opacity honored.
- **SVG export** as a true serializer over the shape model — every shape type (primitives, sticky, text, frame, table, connector with straight/elbow/curved routing + arrow marker, library `kind` silhouettes, image) emits an SVG element. Standalone document with `viewBox` fit to content.
- **.wbx export**: ZIP via `fflate`; `manifest.json` + `board.json` + `assets/<id>.<ext>` (+ optional `thumbnail.png`). Image bytes **fetched from the on-host server** (`assetUrl`) and embedded by reference; **sha256** computed over the exact written bytes into `manifest.integrity`. Scope variants embed **only referenced assets**.
- **.wbx import**: rejects a `formatVersion` newer than supported; **verifies every sha256** in the manifest before trusting bytes; runs the **schemaVersion migration hook**; rehydrates the Board via the frozen `loadBundle`; returns embedded asset bytes and optionally **re-hosts** them to the target board so images display immediately.
- **Lossless round-trip**: `board.json` is the serialized model (ids, geometry, z-order as array order, styles, bindings, timer); images are by-reference, so export→import reproduces the model.
- **Asset MIME (Decision 5)**: carried by the bundle file extension (↔ MIME table), never on the shape; recovered on import. Nothing added to the frozen shape schema.
- **Zero third-party egress**: all fetch/PUT targets derive from the on-host server base; SVG/PNG embed or rasterize locally. No external CDN/schema/analytics calls.
- **UI**: Export/Import menu wired into the app header; scope auto-detected from the selection (nothing selected → whole board; single frame selected → frame; else selection).

## Validated (logic-level, NOT a full test run — `npm` unavailable)

- `resolveScopeShapes` verified by a standalone port: board/frame/selection correctly include descendants and only connectors fully between in-scope shapes; z-order preserved.
- sha256 tag shape (`sha256-<64 hex>`) confirmed.
- Imports checked against the frozen `packages/shared` exports (`buildBundle`, `loadBundle`, `WBX_FORMAT_VERSION`, `WBX_SCHEMA_VERSION`, `WbxBundle/Manifest/Board`).
- TypeScript written against the client `tsconfig` (`lib: ES2020 + DOM`, strict, bundler resolution, no `@types/node`); the earlier `Buffer` fallback in `svgExport.ts` was removed to stay DOM-only. **Not type-checked or bundled** — `npm`/`tsc` cannot be run here.

## Stubbed / deferred

- **thumbnail.png on import** is read for integrity but not surfaced to the UI (no preview slot yet).
- **JSON Schema at **`manifest.schemaUrl`: the field is written/propagated but the on-host schema file + its serving route are a server (B-infra) concern, not shipped here.
- **Migrations map is empty** (schemaVersion === 1). The driver loop (`migrateBoardJson`) is wired and exercised; future bumps only add one step keyed by the from-version.

## Integration gaps / assumptions (for the orchestrator + other agents)

1. **Editor fields accessed defensively.** `exportApi.boardSnapshot()` reads `editor.boardId`, `editor.shapes`, `editor.background`, `editor.viewport` (all present) plus `boardName`, `classification`, `timer` via `as any` (not yet on `Editor`). **Ask B2/B4** to add `name`/`classification`/`timer` to `Editor` (or a `getBoard(): Board` accessor) so bundle metadata is complete; today those export as defaults/undefined.
2. **Import replace vs. merge.** `importWbxIntoEditor` calls `editor.loadBoard(...)` (replace) and re-hosts assets to the **current** board id. It does **not** push sync ops — B3/B4 must decide whether an import should broadcast upserts to collaborators or open as a new local board, and wire that (currently local-only).
3. **Asset server contract.** Export/import assume the B-infra asset server supports `GET /assets/:boardId/:assetId` (bytes + `Content-Type`) and `PUT` to a specific id (used by `putAsset`). `uploadAsset` already PUTs; confirm PUT-with-known-id is accepted server-side.
4. **Drawing duplication.** `render/sceneDraw.ts` deliberately duplicates `core/Renderer.ts`'s per-shape drawing (Renderer is coupled to the live Editor + two DOM canvases). Suggested future refactor: have `Renderer.drawShape` delegate to `drawShapeToCtx` so screen and export can never drift. Low risk, but should be owned by B2.
5. **Fonts.** PNG/SVG text uses the shapes' `fontFamily` (e.g. Inter). For air-gapped exact PNG text metrics, the on-host bundled fonts must be installed/available to the browser (B-infra).
6. **SVG arrow marker** uses `fill="context-stroke"` (modern browsers). Falls back to the marker's own color on older engines — cosmetic only.

