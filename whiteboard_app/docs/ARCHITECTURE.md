# Architecture Note

## The three systems

1. **Coordinate model** — one world-space source of truth (`shared/transform.ts`). Every render, hit-test, snap, and selection call goes through `worldToScreen`/`screenToWorld`. Zoom-to-cursor via `zoomAround` keeps the anchor pinned. Clamp [0.05, 20].
2. **Rendering** — two DPR-aware canvases (`client/core/Renderer.ts`): scene (dirty-flag redraw) + overlay (per-frame during gestures). One rAF loop drains dirty flags; never draw in pointer events. Viewport culling via the uniform-grid `SpatialIndex` keeps frames O(visible).
3. **Sync** — WebSocket, server-sequenced **per-shape last-writer-wins** (`server/store.ts`, `shared/protocol.ts`). Persisted op-log + compacted snapshots. Presence is a separate ephemeral channel (cursors/selection/viewport), enabling bidirectional follow mode. Text inside notes/tables/text can be upgraded to a CRDT (Yjs) later; shape-level LWW is the MVP.

## Data model

`shared/types.ts` — one `Shape` interface, array order = z-order, `parentId` for frames/groups, a shared `style` block (fill, stroke, strokeWidth, strokeStyle, opacity, text styling). Images by `assetId`. Data-first so sync + `.wbx` export fall out naturally.

## Portable export

`shared/wbx.ts` + `client/core/wbxFile.ts` — `.wbx` ZIP (manifest.json + board.json + assets/), versioned, integrity-hashed, lossless round-trip. Zipped on-host with bundled `fflate`.

## IP / data-sovereignty

Self-hosted sync (custom WS or `@tldraw/sync`/`y-websocket`), Postgres/SQLite, MinIO/local assets. `docker-compose.yml` runs the full stack on the company host with zero third-party egress; all credentials are env-injected (`${VAR:-default}`) with no secret committed. Egress is defended in depth: a **static source scan** (CI), the **Playwright e2e** request interceptor, and a **runtime guard** (`server/src/egress.ts`) that reads `WB_ALLOWED_EGRESS` and fails closed on any outbound dial to a non-allow-listed host. The server logs its active allow-list at boot. The only network destinations are on-host: `localhost`/loopback and the compose service names (`postgres`, `minio`, `client`). SSO/ACL + audit-log hooks in `db.ts`.

## Trade-offs / TODO

- LWW is atomic per shape — fine for objects; adopt Yjs only for character-level text merging.
- Uniform grid is the 90% answer; swap to quadtree/R-tree for heavy spatial clustering.
- PNG export rasterizes shapes; SVG export (serializer over the model) is a documented follow-up.

## Collaboration model & source of truth

**One master:** the on-host **sync server** (plus its Postgres/SQLite store) is the single source of truth. Every browser is an equal **replica/client** — there is no "host" machine. If the board's creator closes their tab, the board persists because it lives in the server, not in any client.

**Per-shape last-writer-wins, server-sequenced.** A shape is atomic: concurrent edits to the same shape are ordered by the server and the last write to land wins. Clients apply ops optimistically (instant local feedback), then reconcile against the server's sequenced `rev`. (Character-level text co-editing inside a note is the one place to layer in a CRDT like Yjs later.)

**Presence is a separate, ephemeral channel** — cursors, selections, viewports, and follow-mode are relayed but never persisted, so they create no board history.

### Flow: join → edit → broadcast → converge



![Collaboration flow](data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI5NjAiIGhlaWdodD0iNjgwIiB2aWV3Qm94PSIwIDAgOTYwIDY4MCIgZm9udC1mYW1pbHk9IkludGVyLCAnU2Vnb2UgVUknLCBzYW5zLXNlcmlmIj4NCiAgPGRlZnM+DQogICAgPG1hcmtlciBpZD0iYXJyIiBtYXJrZXJXaWR0aD0iOSIgbWFya2VySGVpZ2h0PSI5IiByZWZYPSI3IiByZWZZPSIzIiBvcmllbnQ9ImF1dG8iPjxwYXRoIGQ9Ik0wLDAgTDcsMyBMMCw2IFoiIGZpbGw9IiMzMzQxNTUiLz48L21hcmtlcj4NCiAgICA8bWFya2VyIGlkPSJhcnJCIiBtYXJrZXJXaWR0aD0iOSIgbWFya2VySGVpZ2h0PSI5IiByZWZYPSI3IiByZWZZPSIzIiBvcmllbnQ9ImF1dG8iPjxwYXRoIGQ9Ik0wLDAgTDcsMyBMMCw2IFoiIGZpbGw9IiMwMDUyQ0MiLz48L21hcmtlcj4NCiAgICA8bWFya2VyIGlkPSJhcnJHIiBtYXJrZXJXaWR0aD0iOSIgbWFya2VySGVpZ2h0PSI5IiByZWZYPSI3IiByZWZZPSIzIiBvcmllbnQ9ImF1dG8iPjxwYXRoIGQ9Ik0wLDAgTDcsMyBMMCw2IFoiIGZpbGw9IiMzNmIzN2UiLz48L21hcmtlcj4NCiAgPC9kZWZzPg0KDQogIDxyZWN0IHg9IjAiIHk9IjAiIHdpZHRoPSI5NjAiIGhlaWdodD0iNjgwIiBmaWxsPSIjZjhmYWZjIi8+DQogIDx0ZXh0IHg9IjMyIiB5PSI0MCIgZm9udC1zaXplPSIyMCIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iIzE3MmI0ZCI+Q29sbGFib3JhdGlvbiBmbG93IOKAlCBvbmUgbWFzdGVyLCBtYW55IHJlcGxpY2FzPC90ZXh0Pg0KICA8dGV4dCB4PSIzMiIgeT0iNjIiIGZvbnQtc2l6ZT0iMTMiIGZpbGw9IiM2NDc0OGIiPlNlcnZlciBpcyB0aGUgc2luZ2xlIHNvdXJjZSBvZiB0cnV0aC4gQ2xpZW50cyBhcHBseSBlZGl0cyBvcHRpbWlzdGljYWxseSwgdGhlbiBjb252ZXJnZSBvbiB0aGUgc2VydmVyJ3Mgc2VxdWVuY2VkIHJldmlzaW9uLjwvdGV4dD4NCg0KICA8IS0tIGxpZmVsaW5lcyAtLT4NCiAgPCEtLSBBIC0tPg0KICA8cmVjdCB4PSIxMjAiIHk9Ijg2IiB3aWR0aD0iMTUwIiBoZWlnaHQ9IjM0IiByeD0iOCIgZmlsbD0iI2U2ZWZmZCIgc3Ryb2tlPSIjYjlkNGZiIi8+DQogIDx0ZXh0IHg9IjE5NSIgeT0iMTA4IiBmb250LXNpemU9IjEzIiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjMDA1MkNDIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj5DbGllbnQgQSAocmVwbGljYSk8L3RleHQ+DQogIDxsaW5lIHgxPSIxOTUiIHkxPSIxMjAiIHgyPSIxOTUiIHkyPSI2MzAiIHN0cm9rZT0iI2NiZDVlMSIgc3Ryb2tlLXdpZHRoPSIyIi8+DQogIDwhLS0gU2VydmVyIC0tPg0KICA8cmVjdCB4PSI0MDUiIHk9Ijg2IiB3aWR0aD0iMTkwIiBoZWlnaHQ9IjM0IiByeD0iOCIgZmlsbD0iIzE3MmI0ZCIvPg0KICA8dGV4dCB4PSI1MDAiIHk9IjEwOCIgZm9udC1zaXplPSIxMyIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI2ZmZiIgdGV4dC1hbmNob3I9Im1pZGRsZSI+U1lOQyBTRVJWRVIgKG1hc3Rlcik8L3RleHQ+DQogIDxsaW5lIHgxPSI1MDAiIHkxPSIxMjAiIHgyPSI1MDAiIHkyPSI2MzAiIHN0cm9rZT0iIzk0YTNiOCIgc3Ryb2tlLXdpZHRoPSIzIi8+DQogIDx0ZXh0IHg9IjUwMCIgeT0iNjQ4IiBmb250LXNpemU9IjExIiBmaWxsPSIjNjQ3NDhiIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj4rIFBvc3RncmVzL1NRTGl0ZSBvcC1sb2cgJmFtcDsgc25hcHNob3RzIChvbiBjb21wYW55IGhvc3QpPC90ZXh0Pg0KICA8IS0tIEIgLS0+DQogIDxyZWN0IHg9IjczMCIgeT0iODYiIHdpZHRoPSIxNTAiIGhlaWdodD0iMzQiIHJ4PSI4IiBmaWxsPSIjZTZmN2VmIiBzdHJva2U9IiNhN2UwYzQiLz4NCiAgPHRleHQgeD0iODA1IiB5PSIxMDgiIGZvbnQtc2l6ZT0iMTMiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiMxZDdhNGQiIHRleHQtYW5jaG9yPSJtaWRkbGUiPkNsaWVudCBCIChyZXBsaWNhKTwvdGV4dD4NCiAgPGxpbmUgeDE9IjgwNSIgeTE9IjEyMCIgeDI9IjgwNSIgeTI9IjYzMCIgc3Ryb2tlPSIjY2JkNWUxIiBzdHJva2Utd2lkdGg9IjIiLz4NCg0KICA8IS0tIDEuIGpvaW4gKyBzbmFwc2hvdCAtLT4NCiAgPHRleHQgeD0iMzIiIHk9IjE1MCIgZm9udC1zaXplPSIxMiIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iIzQ3NTU2OSI+MSDCtyBKb2luPC90ZXh0Pg0KICA8bGluZSB4MT0iMTk1IiB5MT0iMTYwIiB4Mj0iNDk1IiB5Mj0iMTYwIiBzdHJva2U9IiMzMzQxNTUiIHN0cm9rZS13aWR0aD0iMS41IiBtYXJrZXItZW5kPSJ1cmwoI2FycikiLz4NCiAgPHRleHQgeD0iMzQ1IiB5PSIxNTQiIGZvbnQtc2l6ZT0iMTEiIGZpbGw9IiMzMzQxNTUiIHRleHQtYW5jaG9yPSJtaWRkbGUiPmpvaW4oYm9hcmRJZCk8L3RleHQ+DQogIDxsaW5lIHgxPSI1MDAiIHkxPSIxODIiIHgyPSIyMDAiIHkyPSIxODIiIHN0cm9rZT0iIzMzNDE1NSIgc3Ryb2tlLXdpZHRoPSIxLjUiIG1hcmtlci1lbmQ9InVybCgjYXJyKSIvPg0KICA8dGV4dCB4PSIzNDUiIHk9IjE3NiIgZm9udC1zaXplPSIxMSIgZmlsbD0iIzMzNDE1NSIgdGV4dC1hbmNob3I9Im1pZGRsZSI+c25hcHNob3Qoc2hhcGVzLCB0aW1lciwgcmV2KTwvdGV4dD4NCiAgPGxpbmUgeDE9IjgwNSIgeTE9IjIwNCIgeDI9IjUwNSIgeTI9IjIwNCIgc3Ryb2tlPSIjMzM0MTU1IiBzdHJva2Utd2lkdGg9IjEuNSIgbWFya2VyLWVuZD0idXJsKCNhcnIpIi8+DQogIDx0ZXh0IHg9IjY1NSIgeT0iMTk4IiBmb250LXNpemU9IjExIiBmaWxsPSIjMzM0MTU1IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj5qb2luKGJvYXJkSWQpPC90ZXh0Pg0KICA8bGluZSB4MT0iNTAwIiB5MT0iMjI2IiB4Mj0iODAwIiB5Mj0iMjI2IiBzdHJva2U9IiMzMzQxNTUiIHN0cm9rZS13aWR0aD0iMS41IiBtYXJrZXItZW5kPSJ1cmwoI2FycikiLz4NCiAgPHRleHQgeD0iNjU1IiB5PSIyMjAiIGZvbnQtc2l6ZT0iMTEiIGZpbGw9IiMzMzQxNTUiIHRleHQtYW5jaG9yPSJtaWRkbGUiPnNuYXBzaG90KC4uLik8L3RleHQ+DQoNCiAgPCEtLSAyLiBvcHRpbWlzdGljIGVkaXQgLS0+DQogIDx0ZXh0IHg9IjMyIiB5PSIyNzAiIGZvbnQtc2l6ZT0iMTIiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiM0NzU1NjkiPjIgwrcgRWRpdDwvdGV4dD4NCiAgPHJlY3QgeD0iMTEwIiB5PSIyNTYiIHdpZHRoPSIxNzAiIGhlaWdodD0iMzAiIHJ4PSI2IiBmaWxsPSIjZmZmIiBzdHJva2U9IiNiOWQ0ZmIiLz4NCiAgPHRleHQgeD0iMTk1IiB5PSIyNzUiIGZvbnQtc2l6ZT0iMTAuNSIgZmlsbD0iIzAwNTJDQyIgdGV4dC1hbmNob3I9Im1pZGRsZSI+ZHJhZyBzdGlja3kg4oaSIGFwcGx5IGxvY2FsbHk8L3RleHQ+DQogIDxsaW5lIHgxPSIxOTUiIHkxPSIzMDAiIHgyPSI0OTUiIHkyPSIzMDAiIHN0cm9rZT0iIzAwNTJDQyIgc3Ryb2tlLXdpZHRoPSIxLjUiIG1hcmtlci1lbmQ9InVybCgjYXJyQikiLz4NCiAgPHRleHQgeD0iMzQ1IiB5PSIyOTQiIGZvbnQtc2l6ZT0iMTEiIGZpbGw9IiMwMDUyQ0MiIHRleHQtYW5jaG9yPSJtaWRkbGUiPm9wIHsgdXBzZXJ0LCBzaGFwZSB9PC90ZXh0Pg0KDQogIDwhLS0gc2VydmVyIHByb2Nlc3NlcyAtLT4NCiAgPHJlY3QgeD0iMzYwIiB5PSIzMTIiIHdpZHRoPSIyODAiIGhlaWdodD0iNDQiIHJ4PSI2IiBmaWxsPSIjMTcyYjRkIi8+DQogIDx0ZXh0IHg9IjUwMCIgeT0iMzMwIiBmb250LXNpemU9IjEwLjUiIGZpbGw9IiNmZmYiIHRleHQtYW5jaG9yPSJtaWRkbGUiPmFwcGx5T3AoKTogcmV2KyssIHVwZGF0ZSBtYXN0ZXIgc3RhdGUsPC90ZXh0Pg0KICA8dGV4dCB4PSI1MDAiIHk9IjM0NiIgZm9udC1zaXplPSIxMC41IiBmaWxsPSIjZmZmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj5hcHBlbmQgb3AtbG9nLCAoZGVib3VuY2VkKSBzbmFwc2hvdDwvdGV4dD4NCg0KICA8IS0tIGJyb2FkY2FzdCAtLT4NCiAgPHRleHQgeD0iMzIiIHk9IjM5MiIgZm9udC1zaXplPSIxMiIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iIzQ3NTU2OSI+MyDCtyBCcm9hZGNhc3Q8L3RleHQ+DQogIDxsaW5lIHgxPSI1MDAiIHkxPSIzODQiIHgyPSIyMDAiIHkyPSIzODQiIHN0cm9rZT0iIzAwNTJDQyIgc3Ryb2tlLXdpZHRoPSIxLjUiIG1hcmtlci1lbmQ9InVybCgjYXJyQikiLz4NCiAgPHRleHQgeD0iMzQ1IiB5PSIzNzgiIGZvbnQtc2l6ZT0iMTEiIGZpbGw9IiMwMDUyQ0MiIHRleHQtYW5jaG9yPSJtaWRkbGUiPm9wIHsg4oCmLCByZXYgfTwvdGV4dD4NCiAgPHRleHQgeD0iMzQ1IiB5PSI0MDAiIGZvbnQtc2l6ZT0iMTAiIGZpbGw9IiM2NDc0OGIiIHRleHQtYW5jaG9yPSJtaWRkbGUiPmlkZW1wb3RlbnQgwrcgZHJvcCBzdGFsZSByZXY8L3RleHQ+DQogIDxsaW5lIHgxPSI1MDAiIHkxPSIzODQiIHgyPSI4MDAiIHkyPSIzODQiIHN0cm9rZT0iIzAwNTJDQyIgc3Ryb2tlLXdpZHRoPSIxLjUiIG1hcmtlci1lbmQ9InVybCgjYXJyQikiLz4NCiAgPHRleHQgeD0iNjU1IiB5PSIzNzgiIGZvbnQtc2l6ZT0iMTEiIGZpbGw9IiMwMDUyQ0MiIHRleHQtYW5jaG9yPSJtaWRkbGUiPm9wIHsg4oCmLCByZXYgfTwvdGV4dD4NCiAgPHJlY3QgeD0iNzI1IiB5PSIzOTQiIHdpZHRoPSIxNjAiIGhlaWdodD0iMjYiIHJ4PSI2IiBmaWxsPSIjZTZmN2VmIiBzdHJva2U9IiNhN2UwYzQiLz4NCiAgPHRleHQgeD0iODA1IiB5PSI0MTEiIGZvbnQtc2l6ZT0iMTAuNSIgZmlsbD0iIzFkN2E0ZCIgdGV4dC1hbmNob3I9Im1pZGRsZSI+YXBwbHkgb3Ag4oaSIGNvbnZlcmdlZCDinJM8L3RleHQ+DQoNCiAgPCEtLSA0LiBwcmVzZW5jZSAtLT4NCiAgPHRleHQgeD0iMzIiIHk9IjQ2MiIgZm9udC1zaXplPSIxMiIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iIzQ3NTU2OSI+NCDCtyBQcmVzZW5jZTwvdGV4dD4NCiAgPHRleHQgeD0iMzIiIHk9IjQ3OCIgZm9udC1zaXplPSIxMCIgZmlsbD0iIzk0YTNiOCI+KGVwaGVtZXJhbCk8L3RleHQ+DQogIDxsaW5lIHgxPSIxOTUiIHkxPSI0NjIiIHgyPSI0OTUiIHkyPSI0NjIiIHN0cm9rZT0iIzM2YjM3ZSIgc3Ryb2tlLXdpZHRoPSIxLjUiIG1hcmtlci1lbmQ9InVybCgjYXJyRykiLz4NCiAgPHRleHQgeD0iMzQ1IiB5PSI0NTYiIGZvbnQtc2l6ZT0iMTEiIGZpbGw9IiMxZDdhNGQiIHRleHQtYW5jaG9yPSJtaWRkbGUiPnByZXNlbmNlIHsgY3Vyc29yLCB2aWV3cG9ydCB9PC90ZXh0Pg0KICA8bGluZSB4MT0iNTAwIiB5MT0iNDg0IiB4Mj0iODAwIiB5Mj0iNDg0IiBzdHJva2U9IiMzNmIzN2UiIHN0cm9rZS13aWR0aD0iMS41IiBtYXJrZXItZW5kPSJ1cmwoI2FyckcpIi8+DQogIDx0ZXh0IHg9IjY1NSIgeT0iNDc4IiBmb250LXNpemU9IjExIiBmaWxsPSIjMWQ3YTRkIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj5yZWxheWVkIG9ubHkg4oCUIG5ldmVyIHBlcnNpc3RlZDwvdGV4dD4NCiAgPHJlY3QgeD0iNzI1IiB5PSI0OTQiIHdpZHRoPSIxNzAiIGhlaWdodD0iMjYiIHJ4PSI2IiBmaWxsPSIjZTZmN2VmIiBzdHJva2U9IiNhN2UwYzQiLz4NCiAgPHRleHQgeD0iODEwIiB5PSI1MTEiIGZvbnQtc2l6ZT0iMTAiIGZpbGw9IiMxZDdhNGQiIHRleHQtYW5jaG9yPSJtaWRkbGUiPmdob3N0IGN1cnNvciDCtyBmb2xsb3ctbW9kZSBlYXNlcyB2aWV3PC90ZXh0Pg0KDQogIDwhLS0gNS4gcmVjb25uZWN0IC0tPg0KICA8dGV4dCB4PSIzMiIgeT0iNTYwIiBmb250LXNpemU9IjEyIiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjNDc1NTY5Ij41IMK3IFJlY29ubmVjdDwvdGV4dD4NCiAgPHJlY3QgeD0iMTEwIiB5PSI1NDYiIHdpZHRoPSIxNzAiIGhlaWdodD0iMzAiIHJ4PSI2IiBmaWxsPSIjZmZmNWY1IiBzdHJva2U9IiNmM2I0YjQiLz4NCiAgPHRleHQgeD0iMTk1IiB5PSI1NjUiIGZvbnQtc2l6ZT0iMTAuNSIgZmlsbD0iI2MwMzkyYiIgdGV4dC1hbmNob3I9Im1pZGRsZSI+ZGlzY29ubmVjdCDihpIgcXVldWUgb3V0Ym94PC90ZXh0Pg0KICA8bGluZSB4MT0iMTk1IiB5MT0iNTk2IiB4Mj0iNDk1IiB5Mj0iNTk2IiBzdHJva2U9IiMzMzQxNTUiIHN0cm9rZS13aWR0aD0iMS41IiBtYXJrZXItZW5kPSJ1cmwoI2FycikiLz4NCiAgPHRleHQgeD0iMzQ1IiB5PSI1OTAiIGZvbnQtc2l6ZT0iMTEiIGZpbGw9IiMzMzQxNTUiIHRleHQtYW5jaG9yPSJtaWRkbGUiPnJlcGxheSBvdXRib3ggKyBwdWxsKHNpbmNlUmV2KTwvdGV4dD4NCiAgPGxpbmUgeDE9IjUwMCIgeTE9IjYxOCIgeDI9IjIwMCIgeTI9IjYxOCIgc3Ryb2tlPSIjMzM0MTU1IiBzdHJva2Utd2lkdGg9IjEuNSIgbWFya2VyLWVuZD0idXJsKCNhcnIpIi8+DQogIDx0ZXh0IHg9IjM0NSIgeT0iNjEyIiBmb250LXNpemU9IjExIiBmaWxsPSIjMzM0MTU1IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj5taXNzZWQgb3BzIOKGkiBubyBsb3N0IGVkaXRzIOKckzwvdGV4dD4NCjwvc3ZnPg0K)

ASCII version below:

```
  Client A (replica)        SYNC SERVER (master)         Client B (replica)
        |                          |                            |
        |  join(boardId) ───────▶  |                            |
        |  ◀─ snapshot(shapes,     |                            |
        |      timer, rev)         | ◀──────── join(boardId) ───|
        |                          | ── snapshot(...) ─────────▶ |
        |                          |                            |
   [user drags sticky]            |                            |
   apply locally (optimistic)     |                            |
        |  op{upsert, shape} ───▶  |                            |
        |                   applyOp(): rev++, update master,    |
        |                   append op-log, (debounced) snapshot |
        |  ◀─ op{..., rev} ─────── ├── op{..., rev} ──────────▶ |
        |  (idempotent; drop       |                      apply op{rev}
        |   stale rev → no-op)     |                      (converged)
        |                          |                            |
   [cursor moves]                 |   presence relayed only     |
        |  presence{cursor,vp} ─▶  ├── presence{...} ─────────▶ |  (render ghost
        |                          |   (never persisted)         |   cursor; follow
        |                          |                            |   mode eases view)
        |                          |                            |
   ── brief disconnect ──         |                            |
   queue edits in outbox          |                            |
   ── reconnect ──                |                            |
        |  (replay outbox) op ──▶  |                            |
        |  pull(sinceRev) ──────▶  |                            |
        |  ◀─ missed ops ───────── |                            |
        |  (converged, no lost edits)                           |

```

All of the above runs on the company host; the authoritative copy never leaves your infrastructure.

## Ratified contract decisions (Checkpoint 0 — frozen)

These were flagged by B1 at contract freeze and ratified by the human. Downstream agents MUST follow:

1. **Connector dangling policy:** deleting a shape bound to a connector **deletes the connector**.
2. **Op granularity:** **whole-shape **`upsert` ops (no field-level patches in MVP).
3. **Rotation units:** **degrees** in `Shape.rotation`; convert to radians only at the draw call.
4. **Timer **`expired`**:** **derived** via `isTimerExpired()` / `timerRemainingMs()<=0`; stored states are `idle | running | paused`.
5. **Asset MIME:** tracked in the `.wbx`** manifest + server sidecar**, never on the shape. `packages/shared` is now FROZEN. Changes to it are a hard-stop gate routed through the orchestrator.

## Contract amendment — Checkpoint 2 (human-approved hard-stop gate)
**Decision #3 (rotation = degrees) enforcement fix.** A4's conformance audit found `shared/transform.ts` `shapeBounds()` treated `rotation` as radians while the renderer used degrees — violating Decision #3 end-to-end and producing wrong AABBs for every rotated shape. With human approval (the one hard-stop gate requiring unfreezing `packages/shared`), `shapeBounds()` now converts `rotation * Math.PI/180` before the trig. The masking unit test (which fed radians) was corrected to `rotation: 90`. Verified: all rotation handling (transform, Renderer, sceneDraw, A4's decisions_endtoend test) is now consistently degrees. `packages/shared` is re-frozen.

## Contract amendment — Wave 3 (ratified)
**`.wbx` manifest additions (B7, for lossless export).** To satisfy the `.wbx` losslessness spec + Decision #5, `packages/shared/src/wbx.ts` received three **strictly additive, non-breaking** changes, ratified by the orchestrator:
1. new optional `WbxManifest.assetTypes?: Record<string,string>` (per-asset MIME map — Decision #5);
2. new exported `WBX_DEFAULT_SCHEMA_URL`; `manifest.schemaUrl` defaults to it (on-host path);
3. `buildBundle` now populates `manifest.integrity` via a dependency-free SHA-256 helper (was empty).
No renames/removals; existing callers unaffected. `packages/shared` is re-frozen.

## Contract amendment — CR-1 (human-approved hard-stop gate)
**Rotation-aware `portPoint` (`shared/transform.ts`).** Previously `portPoint` ignored rotation, so connectors bound to a rotated shape pointed at the un-rotated port location (A4 finding CR-1). With human approval, `portPoint` now rotates the base port point about the shape center by `rotation` degrees (Decision #3). **Strictly non-breaking:** signature unchanged (`portPoint(s, port)`); when `rotation` is 0/undefined it early-returns the identical prior result. Validated numerically (rot=0 identical; rot=90/180 correct; center fixed) and all 14 call-sites use the same arity, so every consumer gets correct rotated ports with no changes. `packages/shared` re-frozen. Remaining deferred item: FW-9 (Yjs text CRDT).
