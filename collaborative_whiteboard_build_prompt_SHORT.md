# Build Prompt (Short): Real-Time Collaborative Whiteboard

You are a senior full-stack engineer. Build a **shared, browser-based, real-time collaborative whiteboard** (an infinite-canvas app like **Miro** / **Microsoft Whiteboard**). Multiple users open the same board URL and see each other's cursors, selections, and edits live with sub-second latency. Desktop browsers first, touch secondary. Deliver runnable source, a `README` with exact run/deploy steps, a seed board, and an automated smoke test. Prefer boring, well-supported tech. Where I leave a choice open, decide it, document it in the README, and keep building — don't stop to ask.

## IP / hosting / export (binding — read first)
- **Company IP, zero egress.** This is an internal corporate tool; **all board content is company IP and must never leave company-controlled infrastructure.** No SaaS sync/storage, external CDNs, or AI/LLM APIs **unless fully self-hosted on the company host**. Use self-hostable pieces only: self-hosted **Yjs (`y-websocket`)** or a custom WebSocket server, **Postgres/SQLite on-host**, **local/MinIO object storage**; if using tldraw, the open-source SDK with **self-hosted `@tldraw/sync`**.
- **Runs on the company host, air-gapped-capable.** One-command deploy (`docker compose up`-style) bringing up frontend + sync server + DB + object storage with **no external runtime dependencies**. Bundle fonts/icons/deps — no CDN or phone-home, no telemetry. Document every network destination (target: none beyond the host).
- **Saveable/exportable, user-owned output.** PNG/SVG image export **plus** a portable, lossless **`.wbx` board bundle** with matching import.

### `.wbx` format (spec exactly)
ZIP archive, versioned, round-trips losslessly:
```
board.wbx (zip)
├── manifest.json   # {format,formatVersion,app,appVersion,boardId,exportedAt,schemaUrl, integrity:{file->sha256}}
├── board.json      # full model: shapes[] (z-order=array order, parentId, type-specific props,
│                   #   connector bindings {shapeId,port:N|E|S|W|C}+routing), frames, groups, timer, viewport
├── assets/         # images by reference (<assetId>.<ext>) — never inline base64
└── thumbnail.png   # optional
```
Importer verifies `sha256` and rejects a newer `formatVersion` than it supports; version bumps ship a documented migration; JSON Schema served on-host (no external fetch). "Export whole board / selection / frame" each produce an independently importable bundle with only referenced assets.

## Architecture (the hard parts — get these right)
1. **One world-space coordinate model.** Objects store geometry in unbounded world coords; viewport is `{scrollX,scrollY,zoom}`; one `worldToScreen`/`screenToWorld` pair feeds **all** render, hit-test, snap, and selection math.
2. **Exact zoom-to-cursor.** World point under the cursor stays pinned on zoom. `Ctrl/Cmd+wheel` (and trackpad pinch) = zoom at cursor; plain wheel = pan; clamp zoom ~`[0.05, 20]`.
3. **Layered canvases + dirty flags.** Scene layer (content, redraw on change) and overlay layer (selections/handles/marquee/remote cursors, redraw during gestures). One `requestAnimationFrame` loop; **never draw inside `pointermove`**; DPR-aware sizing.
4. **Spatial index (uniform grid)** shared by culling/hit-test/marquee → frame cost O(visible). Target **60 fps @ ~5k objects**, usable toward ~50k.
5. **Pointer input as a state machine** (`idle|drawing|panning|marquee|dragging|resizing|connecting`) with pointer capture; two-finger pinch feeds the zoom code.
6. **Undo/redo via command pattern** — a whole drag is one step; sane alongside remote edits. Screen-space "furniture" (handles, snap points, labels) stays constant on-screen size.

## Collaboration model
WebSocket transport. **Per-shape last-writer-wins** for objects (server-sequenced map keyed by id; idempotent ops; reconnect fetches deltas). **CRDT (Yjs) only for text** inside notes/tables/text. **Presence on its own ephemeral channel** — cursors + selection ids + viewport batched ≤1 msg/frame (~10 Hz), remote cursors interpolated client-side, ghosts TTL'd. Persist as op-log + debounced snapshots; survive refresh/restart and a 10s disconnect.

## Object model (data-first, serializable)
Common fields: `id, type, x, y, width, height, rotation, zIndex, parentId, meta` + a `style` block covering `fill, stroke, strokeWidth, strokeStyle(solid|dashed|dotted), opacity, bold, italic, fontSize, fontFamily, textColor, align` (shared by all text-bearing shapes). Types: **vector shapes** (rect/ellipse/triangle/diamond/line/arrow) + **categorized shape libraries** (Standard, Value Stream Mapping, Process/Flowchart, Network, Database), **sticky notes** (auto-size text), **tables** (editable cells, add/remove rows & cols), **images** (file-picker/paste/drag-drop, stored by `assetId`, aspect-preserving), **text**, **connectors**, **frames**.

## Features (MVP — implement ALL)
- **Shared multi-user:** many simultaneous editors; live named/colored cursors; remote selections; avatar stack; **follow mode both ways** — "follow them" (track a peer's viewport) and "follow me"/presenter (broadcast yours), with clear who-follows-whom indicator.
- **Move & arrange:** click/shift-click/marquee select, drag single & multi, arrow-key nudge.
- **Scaling:** smooth canvas zoom; per-object resize handles with aspect-lock (Shift); group resize.
- **Shared in-app timer:** board-level countdown anyone can start/pause/reset/set; synced via authoritative `endsAt` (clients compute remaining, not local counting); late-joiners/reconnects stay in sync; expiry cue.
- **Layering:** bring-to-front/back, forward/backward; persisted z-order.
- **Grouping:** group/ungroup move/scale/select as one; nestable.
- **Connectors + snap points:** straight/elbow/curved; snap handles at each object's **cardinal points (N,E,S,W)** + center; bound connectors auto-reroute on move/scale and handle endpoint delete (document dangling vs. delete); free-floating connectors allowed.
- **Frames:** named bounded containers; children move/scale with the frame; add/remove by drag; reorderable; individually exportable.
- **Styling panel:** contextual inspector editing the whole selection — **fill** (~10 presets + custom #hex/rgb + picker); **border** color + width (0=none) + style (solid/dashed/dotted); **text** bold/italic/size/font-family/color. Double-click to edit text inline (editor overlays SVG shapes; existing text selected on open; new shapes open for editing immediately). **One shared recent-colors palette** (fill/border/text, deduped, persisted in `localStorage`).
- **Shape libraries:** data-driven library browser with Standard / VSM / Process / Network / Database categories; each shape is fully stylable, holds text, snaps/connects, groups, frames, exports like any other object.
- **Style copier (format painter):** capture one object's full style set and paint it onto one or many targets; one undo step each.
- **Export:** PNG (selection/frame/board) + lossless portable **`.wbx`** bundle (images as referenced assets) + import; all local/on-host.
- **Essentials:** autosave/persistence, undo/redo, copy/paste/duplicate/delete, context menus, documented shortcuts, brief-disconnect offline tolerance.

## Non-functional
60 fps targets above; reconnect with backoff, no lost edits over 10s; server-side authz on every mutation + sanitized uploads + room-scoped access; **SSO/SAML/OIDC hooks**, per-board access list, append-only on-host audit log; optional "Company Confidential" watermark/classification burned into exports; TypeScript throughout; accessibility DOM mirror (shape list, roles, arrow-nav, live-region presence announcements).

## Deliverables & sequence
Deliver: runnable monorepo + README; seed board (every object type, a frame, a group, connectors, a configured timer); a 1–2 page architecture note (transform model, render layers, sync/conflict strategy, schema, trade-offs); an **e2e smoke test** that opens two clients and verifies A's edit reaches B **and asserts no outbound requests beyond the company host**.

Ship in vertical slices, demo after each: (1) canvas foundation — transform, zoom-to-cursor, layered rAF loop, DPR; (2) objects + select/move/resize/z-order/undo + spatial index; (3) real-time sync + persistence + presence; (4) grouping, frames, connectors w/ cardinal snap points + auto-reroute; (5) shared timer, tables, Yjs text, follow mode; (6) export (PNG/SVG + `.wbx`), shortcuts, a11y, 60 fps pass, tests + docs. Start at (1). Keep every MVP feature in scope; list anything deferred in the README.
