# Build Prompt: Real-Time Collaborative Whiteboard ("Miro / Microsoft Whiteboard"–class app)

> Paste everything below the line into your coding agent. It is written as a direct,
> self-contained brief: goal, scope, architecture decisions, feature specs, acceptance
> criteria, and a build sequence. Make the decisions it leaves open explicitly, and do
> not silently drop any feature in the MVP scope.

---

## Role & Objective

You are a senior full-stack engineer. Build a **shared, browser-based, real-time collaborative whiteboard** — an infinite-canvas app in the spirit of **Miro** and **Microsoft Whiteboard**. Multiple users open the same board URL and see each other's cursors, selections, and edits live, with sub-second latency. No native app, no plugins — it runs in a modern desktop browser (Chrome, Edge, Safari, Firefox), tablet/touch as a secondary target.

Deliver a working, runnable application: source, a `README` with exact run/deploy steps, seed data, and an automated smoke test. Prefer **boring, well-supported technology** over novelty. If you make an architectural choice I left open, state it in the README and move on — do not stop to ask.

## Recommended stack (change only with a one-line justification)

- **Frontend:** TypeScript + React. Canvas rendering via **HTML5 Canvas 2D** with a layered-canvas architecture (see Rendering). You may build on the **tldraw SDK** (React infinite-canvas engine with shapes, bindings, snapping, undo/redo already solved) to move faster — if you do, still implement every feature below and document which came from the SDK vs. custom.
- **Real-time sync:** WebSocket transport. Use a **CRDT/sync layer (Yjs)** or a **managed presence+storage layer (Liveblocks)** for document state, OR a **server-sequenced per-shape last-writer-wins** model (see Collaboration — this is acceptable and simpler for shape-level editing). Pick one and justify.
- **Backend:** Node.js (WebSocket server) + a document store (Postgres or SQLite for board persistence; Redis optional for presence fan-out). Persist boards as an op-log + periodic compacted snapshot.
- **Auth (MVP):** lightweight — anonymous users with a chosen display name + color, board access by shareable link. Leave hooks for real SSO later.

> **IP / data-sovereignty constraint (binding — read before choosing the stack).** This is an
> internal corporate tool and **all board content is company intellectual property**. The system
> must be deployable so that **no board data, image, or text ever leaves company-controlled
> infrastructure**. That rules out SaaS sync/storage backends that host data on a vendor's servers
> (e.g. Liveblocks' managed cloud, third-party CRDT hosting, external image CDNs, external AI/LLM
> APIs) **unless** they can run **fully self-hosted on the company host**. Prefer self-hostable
> building blocks: **self-hosted Yjs (`y-websocket`) or a self-written WebSocket sync server**,
> **Postgres/SQLite on the company host**, and **local/on-prem object storage** (filesystem or a
> self-hosted S3-compatible store such as MinIO). If you use tldraw, use the open-source SDK with
> **self-hosted `@tldraw/sync`**, never a hosted service. State in the README exactly where every
> byte of board data lives and confirm **zero third-party egress by default**.

---

## Core architectural requirements (these are the hard part — get them right)

A whiteboard is three stacked systems: a **rendering pipeline**, a **viewport transform**, and a **sync protocol**. Design all three deliberately.

1. **Single world-space coordinate model.** Every object stores its geometry in unbounded **world coordinates**, with no knowledge of the screen. The viewport is one small object `{ scrollX, scrollY, zoom }`. Provide exactly one `worldToScreen` / `screenToWorld` pair and route **all** rendering, hit-testing, snapping, and selection math through it. This is the single most common source of whiteboard bugs — one source of truth, no exceptions.

2. **Zoom-to-cursor must be exact.** The world point under the cursor stays pinned under the cursor as zoom changes (solve for the new scroll from the anchor point). `Ctrl/Cmd + wheel` (and trackpad pinch, which arrives as `wheel` with `ctrlKey`) = zoom at cursor; plain wheel = pan. Clamp zoom to roughly `[0.05, 20]`. Any sideways drift on zoom is a defect.

3. **Layered-canvas rendering with dirty flags.**
   - **Scene layer** — all board content. Redraw only when a shape or the viewport changes (dirty flag, never a timer).
   - **Interaction/overlay layer** — selections, resize handles, marquee, snap guides, remote cursors. Redraw each frame during gestures, idle otherwise.
   - Drain dirty flags in **one `requestAnimationFrame` loop**. **Never draw inside a `pointermove` handler** — coalesce input into the rAF pass (input rate ≠ frame rate). Make all canvases **device-pixel-ratio aware** or Retina users get blur.

4. **Spatial index for O(visible) frames.** Frame cost must scale with visible shapes, not total shapes. Build a **uniform-grid spatial index** (quadtree/R-tree as a documented follow-up) shared by culling, hit-testing, and marquee selection. Target **60 fps with ~5,000 objects on the board** and stay usable toward ~50,000.

5. **Pointer input as an explicit state machine** — `idle | drawing | panning | marquee | dragging | resizing | connecting` — using `setPointerCapture` so drags survive leaving the canvas. Two-finger pinch tracks both pointers (center + distance ratio) and feeds the same zoom code. No ad-hoc boolean soup.

6. **Screen-space "furniture."** Resize handles, connector snap points, cursor name labels, and snap-guide thickness have **constant on-screen size** — divide by `zoom` so they don't balloon or vanish at extreme zoom.

7. **Undo/redo via command pattern.** A whole drag is **one** undo step (snapshot affected shapes at gesture start, commit the delta at gesture end). Undo/redo is per-user and must behave sanely alongside remote edits.

---

## Object (shape) model — data-first, never pixels

All objects are plain serializable data so export and sync fall out naturally. Common fields: `id`, `type`, world transform (`x, y, width, height, rotation`), `zIndex` (z-order = array order is acceptable), `parentId` (for frames/groups), `meta`, and a **`style` block** that must cover: `fill`, `stroke`, `strokeWidth`, `strokeStyle` (solid|dashed|dotted), `opacity`, and text styling — `bold`, `italic`, `fontSize`, `fontFamily`, `textColor`, `align`. Text-bearing shapes (vectors, stickies, library shapes, text blocks) share this same text-styling schema. Object types for the MVP:

- **Vector shapes** — rectangle, ellipse, triangle, diamond, line, arrow; plus **categorized shape libraries** (see feature 11). Every vector exposes a full, editable **style set**: fill color, **border/stroke color, border width, and border style (solid / dashed / dotted)**, opacity, and corner radius.
- **Sticky notes** — colored note with auto-sizing editable text, font/alignment controls.
- **Tables** — grid of editable cells; add/remove rows & columns; per-cell text.
- **Images** — upload via **file picker, clipboard paste, AND drag-drop of files onto the canvas**; on upload, size the image box to the image's natural aspect ratio. Stored in on-host object storage and referenced **by `assetId`** (never inline), matching the `.wbx` `assets/` model; preserve aspect ratio on scale.
- **Text** — free-floating editable text blocks.
- **Connectors** — see below.
- **Frames** — see below.

---

## Feature specifications (MVP scope — implement ALL of these)

**1. Shared, multi-user, browser-based experience**
- Open the same board URL → join the same live session. Support **many simultaneous editors** (design for 20+ active cursors per board; degrade gracefully beyond).
- **Presence:** live multiplayer cursors with each user's name + color, shown on the overlay layer only. Batch at most **one presence message per frame** (cursor + selection ids + viewport); broadcast at ~10 Hz and **interpolate remote cursors client-side** between updates for smoothness. Expire ghost cursors via heartbeat + TTL. Include each peer's viewport in presence so **follow mode works in both directions**: **"Follow them"** (click a collaborator to make your viewport track theirs) and **"Follow me" / presenter mode** (broadcast your viewport so others' views snap to yours). Show a clear indicator of who is following whom, and an easy way to stop.
- Show an avatar stack of who's on the board. Remote selections are visible to others (e.g. colored outline).

**2. Move & arrange objects**
- Click-select, shift-click multi-select, and empty-canvas **marquee** drag (full-containment selection). Drag single or multiple objects. Keyboard nudge with arrows. Alignment + distribution helpers are a plus.

**3. Scaling (viewport zoom) & object scaling**
- Smooth pan/zoom of the whole canvas (requirement #2 above).
- **Resize/scale individual objects** via corner/edge handles, with optional aspect-lock (Shift). Multi-select resize scales the group proportionally. Rotation handle is a plus.

**4. Shared in-app timer (create urgency)**
- A board-level countdown timer any participant can **start / pause / reset / set duration**, **synced to all users** so everyone sees the same remaining time. Visual + optional sound on expiry. State lives in the shared document, driven by an authoritative server timestamp (clients compute remaining time from `endsAt`, not by counting locally) so late-joiners and reconnects stay in sync.

**5. Layering (z-order)**
- Bring to front / send to back / forward / backward, via context menu + keyboard shortcuts. Z-order persists and syncs.

**6. Grouping**
- Group/ungroup selected objects so they move, scale, and select as one unit while retaining individual geometry. Groups can nest.

**7. Connectors with snap points**
- Draw **connectors** (straight / elbowed / curved arrows) between objects. Each object exposes **snap points at its cardinal points (N, E, S, W)** plus center; hovering an object reveals these handles. A connector **binds** to an object's snap point and **re-routes automatically** when either endpoint moves, scales, or the object is deleted (dangling vs. delete behavior — pick and document). Connectors can also be free-floating (not bound). Support labels on connectors as a plus.

**8. Frames**
- **Frames** are named, bounded containers. Objects dropped inside a frame become its children: moving/scaling the frame moves/scales its contents; objects can be added/removed by drag. Frames are useful for sections/slides and should be individually exportable (PNG/PDF) as a plus. Frames participate in z-order and can be reordered.

**9. Supporting essentials**
- **Persistence & autosave:** op-log appended to the store, debounced compacted snapshots; on reconnect replay local outbox then pull server deltas. Board survives refresh and server restart.
- **Undo/redo**, **copy/paste/duplicate**, **delete**, **context menus**, **keyboard shortcuts** (document them).
- **Export:** PNG of selection/frame/whole board (render shapes to an offscreen canvas at export resolution); SVG export as a serializer over the shape model is a plus.
- **Offline tolerance:** unsynced edits survive a brief disconnect and merge on reconnect.

**10. Object styling controls (style/inspector panel)**
- A contextual **style panel** appears when one or more objects are selected and edits the whole selection at once:
  - **Fill color** — a palette of **~10 standard presets** PLUS custom color entry by **`#hex` or `rgb()`** (validate input) and a native color picker.
  - **Border/stroke** — color (presets + hex/RGB), **width** (e.g. 0–10px, 0 = no border), and **style** (solid / dashed / dotted).
  - **Text** — **bold, italic, font size, and font family**, plus text color. Double-click a shape to edit its text inline; for shapes that render as SVG, the text editor must sit **above** the shape art (overlay) and existing text is **selected on open** so typing replaces it. Newly created text-bearing shapes should open for editing immediately.
- **Recently-used colors:** maintain a **single shared "recent colors" palette** (deduplicated, ~10 entries, most-recent first) spanning fill, border, and text, **persisted locally** (e.g. `localStorage`) so frequent/recent colors are one click away across sessions.

**11. Categorized shape libraries**
- Beyond the basic primitives, provide a **shape library browser** organized into categories, including at minimum: **Standard** (rectangle, rounded, ellipse, diamond, triangle, parallelogram), **Value Stream Mapping** (process box, inventory triangle, shipment/truck, supplier–customer, kaizen burst, data box), **Process / Flowchart** (start/end, process, decision, data, document, connector), **Network** (server, cloud, workstation, router, firewall, device), and **Database** (database cylinder, table, data store, file). Each library shape is a first-class object: fully stylable (fill/border/text per feature 10), holds editable text, snaps/connects via cardinal ports, groups, frames, and exports like any other shape. The category set should be data-driven so more libraries can be added.

**12. Style copier (format painter)**
- A **copy-style tool**: select a source object to capture its full style set (fill, border color/width/style, bold, italic, font size, font family, text color), then click one or more target objects to **apply those styles** to them. Support painting onto a multi-selection. Each application is a single undo step.

**13. Export & portable save (expanded)**
- **PNG export** of selection / frame / whole board (render to an offscreen canvas at export resolution). SVG export (serializer over the shape model) is a plus.
- **Portable `.wbx` board bundle** export + import per the format spec above — lossless round-trip of the full model **including images as referenced assets**, styles, library shapes, connectors, frames, groups, and timer state. All export/import is **local/on-host** (no upload to a third party), consistent with the IP constraint.

---

## Collaboration / conflict model (state the choice)

For **shape-level** editing, **per-shape last-writer-wins** is acceptable and matches user expectations: a sticky note is an atomic object, so two people dragging it resolves to whoever released last. Shapes live in a server-sequenced map keyed by `id`; ops are `{ type: 'upsert' | 'delete', shape, rev }`; clients apply idempotently and drop stale revs; on reconnect, fetch deltas since the last rev. Use a **CRDT (Yjs) only for text inside notes/tables/text blocks**, where character-level merging matters. If you adopt Liveblocks/Yjs for everything, that's fine — just document it. Keep **presence on its own ephemeral channel**, never mixed into persisted document state.

---

## IP protection, hosting & export (binding requirements)

The app runs **on company computers / a company-controlled host** and its output must be the user's
to **save and export locally**. Build to these rules:

- **Runs on the company host.** Package for deployment on company-managed infrastructure: a single
  `docker compose up` (or equivalent) that brings up the frontend, the self-hosted sync server, the
  database, and local object storage with **no external service dependencies at runtime**. Fully
  functional on an **air-gapped / no-internet** host — bundle fonts, icons, and JS deps; no CDN or
  external font/API calls. Localhost/intranet-only binding option; no telemetry or phone-home.
- **All data stays on-host.** Boards, images, uploads, op-logs, and snapshots persist only to the
  company-hosted DB and object store. No analytics beacons, crash reporters, or vendor SDKs that
  transmit content off-host. Document the complete list of network destinations the running app
  contacts (target: none beyond the company host).
- **Saveable / exportable artifacts the user owns.** Beyond the PNG/SVG image export already in
  scope, provide a **self-contained board export** to a portable file (a `.json`/`.zip` board
  bundle containing the full shape model + embedded images) with a **matching import** — so a user
  can save a board to disk, archive it, move it between hosts, or back it up independently of the
  server. Export must round-trip losslessly (export → import reproduces the board). Offer "export
  selection / frame / whole board."

  **Portable board-bundle format (`.wbx` — spec this exactly).** The bundle is a **ZIP archive**
  (extension `.wbx`, MIME `application/zip`) with a documented, versioned layout so it round-trips
  losslessly and stays forward/backward-compatible:

  ```
  board.wbx  (zip)
  ├── manifest.json        # format id + version + integrity, see below
  ├── board.json           # the entire document: shapes, frames, groups, connectors, timer, meta
  ├── assets/              # binary payloads referenced by id (images, etc.)
  │   ├── <assetId>.png
  │   └── <assetId>.<ext>
  └── thumbnail.png        # optional preview of the whole board
  ```

  - **`manifest.json`** — `{ "format": "whiteboard-bundle", "formatVersion": 1, "app": "<name>",
    "appVersion": "<semver>", "boardId": "<uuid>", "exportedAt": "<ISO-8601 UTC>",
    "exportedBy": "<display name>", "schemaUrl": "<on-host JSON Schema path>", "integrity":
    { "board.json": "sha256-<hash>", "assets/<id>.png": "sha256-<hash>", ... } }`. The importer
    **must reject** a bundle whose `formatVersion` is newer than it supports, and verify each
    `sha256` before loading.
  - **`board.json`** — the single source of truth, exactly the in-memory shape model serialized:
    ```jsonc
    {
      "schemaVersion": 1,
      "board": { "id": "<uuid>", "name": "...", "background": "...",
                 "classification": "Company Confidential" | null },
      "viewport": { "scrollX": 0, "scrollY": 0, "zoom": 1 },   // optional saved view
      "shapes": [                                              // z-order = array order
        { "id": "s1", "type": "rectangle|ellipse|triangle|diamond|line|arrow|sticky|text|table|image|connector|frame|group",
          "x": 0, "y": 0, "width": 0, "height": 0, "rotation": 0,
          "zIndex": 0, "parentId": null,                       // frame/group containment
          "style": { /* fill, stroke, opacity, radius, font, align, ... */ },
          "props": { /* type-specific: note text, table cells[][], image -> assetId,
                        connector -> { from:{shapeId,port:"N|E|S|W|C"}|{x,y},
                                       to:{...}, routing:"straight|elbow|curved", label } */ },
          "meta": {} }
      ],
      "timer": { "durationMs": 300000, "endsAt": null, "state": "idle|running|paused",
                 "remainingMs": 300000 }
    }
    ```
    Images are stored **by reference**: `props.assetId` points at a file in `assets/`, never inline
    base64 in `board.json` (keeps the JSON small and diffable). IDs in `board.json` must match the
    asset filenames and the `integrity` map.
  - **Round-trip & versioning contract.** Export → import on the same app version reproduces the
    board **byte-for-byte in the model** (same ids, geometry, z-order, bindings, timer). Bumping
    `schemaVersion`/`formatVersion` requires a documented **migration** on import so older bundles
    still open. A JSON Schema for `board.json` ships **on the company host** and is referenced by
    `manifest.schemaUrl` (no external schema fetch).
  - **Scope variants.** "Export whole board" writes every shape; "export selection"/"export frame"
    writes only the selected/contained shapes plus any connectors fully between them and only the
    assets they reference — producing a smaller, independently importable bundle.
- **Access control & auditability (hooks for enterprise).** Scope every board to its room/link and
  authorize all mutations server-side (already required). Leave clean integration points for
  **company SSO/SAML/OIDC** and a basic **per-board access list**, plus an append-only **audit/op
  log** (who changed what, when) retained on-host — useful for IP provenance.
- **Confidentiality affordances.** Optional per-board **watermark / "Company Confidential"** label
  overlay and an optional classification tag shown on the board and burned into exports.

## Non-functional requirements
- **Performance:** 60 fps pan/zoom/drag with ~5k objects; no main-thread jank from drawing inside pointer events.
- **Reliability:** reconnect with exponential backoff; no lost edits across a 10-second disconnect.
- **Security:** validate/authorize every mutation server-side; sanitize uploaded images; scope board access to its link/room.
- **Accessibility:** ship a **semantic DOM mirror** — a (toggleable/visually-hidden) shape-list with roles, labels, arrow-key navigation, and live-region announcements for presence joins and edits. Acknowledge canvas a11y limits honestly.
- **Quality:** TypeScript throughout; unit tests for the transform math, spatial index, connector re-routing, and timer sync; one end-to-end smoke test that opens two clients and verifies an edit from client A appears for client B. Add a check that the running app makes **no outbound requests beyond the company host** (egress allow-list / network assertion).

## Deliverables
1. Runnable monorepo (frontend + sync server + store) with `README` (run locally, env vars, deploy notes).
2. Seed script creating a demo board populated with each object type, a frame, grouped objects, connectors, and a configured timer.
3. Architecture note (1–2 pages): coordinate/transform model, rendering layers, sync model + conflict strategy, data schema, and documented trade-offs/known limits.
4. Automated smoke test proving real-time sync between two clients.

## Build sequence (ship in vertical slices; demo after each)
1. **Canvas foundation** — world-space model, viewport transform, zoom-to-cursor, layered canvases + rAF dirty-flag loop, DPR sizing.
2. **Objects + manipulation** — rectangle/ellipse/sticky/text/image; select, marquee, move, resize/scale, z-order, delete, undo/redo; spatial index + culling.
3. **Real-time layer** — WebSocket sync, per-shape LWW ops, persistence/autosave, presence cursors + selections + avatar stack.
4. **Structure** — grouping, frames (containment), connectors with cardinal snap points + auto re-routing.
5. **Collaboration extras** — shared synced timer, tables, Yjs text merging inside notes, follow mode.
6. **Polish** — export (PNG/SVG), copy/paste/duplicate, shortcuts, accessibility mirror, performance pass to 60 fps @ 5k objects, tests + docs.

Begin with step 1 and iterate. Keep every MVP feature in scope; call out anything deferred to "plus" explicitly in the README.
