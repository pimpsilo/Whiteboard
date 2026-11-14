# Collaborative Whiteboard — Monorepo Scaffold

A shared, browser-based, real-time infinite-canvas whiteboard (Miro / Microsoft Whiteboard class). This is a **scaffold**: architecture, module boundaries, data model, sync protocol, and on-host / air-gapped deployment are laid out. Hard internals are stubbed with `TODO:` markers for the implementing team. See the build prompt for the full spec.

## IP / data-sovereignty (binding)

All board content is company IP. The system runs **on a company-controlled host with zero third-party egress** — self-hosted sync server, Postgres/SQLite, and local/MinIO object storage. No SaaS sync, no external CDNs, no AI/LLM calls at runtime. `docker compose up` brings up everything with no internet dependency (bundle all deps for air-gapped installs).

## Layout

```
whiteboard_app/
├── packages/
│   ├── shared/     # shape model, types, .wbx bundle format, coordinate transform (isomorphic)
│   ├── client/     # React + Canvas2D front-end (Vite)
│   └── server/     # Node WebSocket sync server + persistence + asset storage
├── docker-compose.yml
├── .env.example
└── package.json    # npm workspaces root

```

## Quick start (dev)

```bash
cp .env.example .env
npm install
npm run dev          # client (Vite) + server (tsx watch) together
# client -> http://localhost:5173   server (ws) -> ws://localhost:8080

```

## Production / on-host

```bash
docker compose up --build        # frontend + sync server + postgres + minio, all local

```

## Build sequence (ship in vertical slices)

1. Canvas foundation (transform, zoom-to-cursor, layered rAF render, DPR)
2. Objects + select/move/resize/z-order/undo + spatial index
3. Real-time sync + persistence + presence
4. Grouping, frames, connectors w/ cardinal snap points + auto-reroute
5. Shared timer, tables, text CRDT, follow mode, shape libraries, style panel, style painter
6. Export (PNG/SVG + .wbx), shortcuts, a11y, 60fps pass, tests + docs

## Persistence (implemented)

The sync server persists to **SQLite on the host** (`node:sqlite`, **requires Node >= 22**; for older Node, `npm i better-sqlite3` and swap the import in `packages/server/src/db.ts`). Every op is written to an append-only log before broadcast and compacted into periodic snapshots, so **board state survives a server restart** and reconnecting clients catch up via `pull(sinceRev)`. DB file defaults to `./data/whiteboard.db` (set `WB_DB_URL=sqlite://...`). Swap in Postgres by implementing the `Db` interface. An `audit_log` table records who changed what (IP provenance).

**Image assets** persist on-host too: the server exposes `PUT/GET /assets/:boardId/:assetId` backed by `FsAssetStore` (local filesystem under `WB_ASSET_DIR`, default `./data/assets`), with an upload type allow-list, size cap, and path-traversal guard. The client (`core/assets.ts`) uploads an image and stores only the `assetId` on the shape — images are referenced, never inlined, matching the `.wbx` bundle. Swap in self-hosted MinIO by implementing the `AssetStore` interface. No public cloud buckets/CDNs.

## Tests

```bash
npm test             # unit: transform, spatial index, connector reroute, timer, .wbx round-trip
npm run test:e2e     # two-client sync smoke test + no-egress assertion

```

