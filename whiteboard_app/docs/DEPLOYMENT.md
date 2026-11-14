# Deployment & Hardening Guide

On-host, air-gapped-capable deployment of the collaborative whiteboard. Everything
runs on company-controlled infrastructure: **the SPA (nginx), the sync server, the
database, and object storage**. There are **no external runtime dependencies** and
**zero third-party egress** — enforced in depth by a CI static scan
(`egress_static_scan.test.ts`), the Playwright request interceptor, and the server's
runtime egress guard (`WB_ALLOWED_EGRESS`).

> Scope of this guide: TLS at the proxy, secrets via env, backup/restore,
> air-gapped install, and the egress allow-list CI check. See `ARCHITECTURE.md`
> for the system design and `VERIFY_SECURITY.md` for the security posture.

---

## 1. TLS termination at the proxy

TLS is terminated at the **nginx client container** (`packages/client/nginx.conf`)
or at a fronting corporate reverse proxy — never in the Node app process. The app
server binds to the on-host/loopback interface and is reached only via the proxy.

- **Dev / bring-up:** the plain `:80` server block is usable as-is.
- **Production:** enable the `:443` server block in `nginx.conf` and redirect `:80`
  → `:443` (`return 301 https://$host$request_uri;`). Serve HTTP/2.
- **Cert + key** are provided at deploy time as **paths**, never committed:
  - `ssl_certificate      /etc/nginx/certs/wb.crt;`
  - `ssl_certificate_key  /etc/nginx/certs/wb.key;`
  - Mount them read-only via the (commented) `volumes:` block on the `client`
    service in `docker-compose.yml`, driven by `WB_TLS_CERT_PATH` /
    `WB_TLS_KEY_PATH` (see `.env.example`).
- **Security headers** (set in `nginx.conf`): `Strict-Transport-Security` (HSTS,
  enable only once HTTPS is fully rolled out), `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: no-referrer`, and a strict
  **Content-Security-Policy** whose origins are on-host only (no CDN/font/analytics).
- **Proxied routes:** `/assets/` (asset upload/download) and `/ws` (realtime sync
  WebSocket upgrade) proxy to the `server` service. The SPA `try_files` fallback is
  preserved for client-side routing.

### SSO / principal trust at the proxy
Authentication is handled by an **on-host SSO reverse proxy** (SAML/OIDC) in front
of the app. On success it injects the trusted **`x-wb-principal`** header and
**strips any client-supplied copy** so it cannot be spoofed. The server resolves the
identity through the pluggable auth module `packages/server/src/auth.ts`
(`resolvePrincipal(req)`):

- Production: trust `x-wb-principal` from the authenticating proxy.
- Dev / air-gapped bring-up: falls back to `WB_DEV_PRINCIPAL` (default
  `dev@localhost`).
- Hardened prod: set `WB_REQUIRE_SSO=1` to **fail closed** when the header is
  missing (a misconfigured proxy is denied rather than silently granted the dev
  identity).
- `nginx.conf` sets `proxy_set_header x-wb-principal "";` on the proxied routes so
  nginx itself never forwards a client-set principal — the fronting authenticating
  proxy is the only writer of that header.

To swap in real in-process SSO, replace the body of `resolvePrincipal` (OIDC JWT
verification against the IdP JWKS, or SAML assertion validation). The return type
stays `string`, so no call site in `index.ts` / `store.ts` changes.

---

## 2. Secrets via environment (never committed)

All credentials are injected from the environment with **local-dev fallbacks**
(`${VAR:-default}`) — no real secret is committed anywhere in the repo.

- Copy `.env.example` → `.env` and override every dev default before a real deploy.
- Production secrets to set: `WB_DB_PASSWORD`, `WB_S3_ACCESS_KEY`,
  `WB_S3_SECRET_KEY`, and (for TLS) `WB_TLS_CERT_PATH` / `WB_TLS_KEY_PATH`.
- Source secrets from your company secrets manager / mounted files; do **not** bake
  them into images or commit `.env`.
- Keep `.env`, `certs/`, and any key material in `.gitignore`.
- The DB URL (`WB_DB_URL`) composes `WB_DB_PASSWORD` at runtime; the compose file
  references the same vars so the password never appears in committed text.

---

## 3. Backup & restore

The entire board state lives on-host in two places: the **database** and the
**asset store** (`WB_ASSET_DIR`, or the MinIO/S3 volume). Back up both together so
shapes and their referenced images stay consistent.

### What to back up
- **Database**
  - **SQLite** (default single-host fallback): the DB file under the `wbdata`
    volume (`/app/data`), e.g. `./data/whiteboard.db` — per `WB_DB_URL`
    (`sqlite://./data/whiteboard.db`). It holds the op-log + compacted snapshots
    and the SSO/ACL + audit-log tables.
  - **Postgres** (multi-host): dump the `whiteboard` database.
- **Assets**: `WB_ASSET_DIR` (default `/app/data/assets`, mapped to the `wbdata`
  volume) for the local filesystem store, or the `miniodata` volume for MinIO.

### Backup (quiesce for a consistent snapshot)
```sh
# Stop writers briefly (or snapshot the volume) for a consistent copy.
docker compose stop server

# SQLite DB file + asset dir (filesystem store)
docker run --rm -v wbdata:/data -v "$PWD/backup:/backup" alpine \
  sh -c 'cp /data/whiteboard.db /backup/whiteboard.db && tar czf /backup/assets.tgz -C /data assets'

# MinIO object store (if used instead of the filesystem asset dir)
docker run --rm -v miniodata:/data -v "$PWD/backup:/backup" alpine \
  tar czf /backup/minio.tgz -C /data .

# Postgres (if used instead of SQLite)
docker compose start postgres
docker compose exec -T postgres pg_dump -U wb whiteboard > backup/whiteboard.sql

docker compose start server
```
> SQLite tip: for a hot backup without stopping, use `sqlite3 whiteboard.db ".backup
> '/backup/whiteboard.db'"` which takes a consistent snapshot while the DB is live.

### Restore
```sh
docker compose stop server
# SQLite + assets
docker run --rm -v wbdata:/data -v "$PWD/backup:/backup" alpine \
  sh -c 'cp /backup/whiteboard.db /data/whiteboard.db && tar xzf /backup/assets.tgz -C /data'
# Postgres
# docker compose exec -T postgres psql -U wb -d whiteboard < backup/whiteboard.sql
docker compose start server
```

### Portable, server-independent backup
Users can also export any board to a self-contained **`.wbx`** bundle (full shape
model + referenced images, integrity-hashed) for archival or host-to-host transfer,
independent of these server backups. See `ARCHITECTURE.md` → Portable export.

Store backups on company-controlled media only and encrypt at rest.

---

## 4. Air-gapped install (bundle deps, no CDN)

The app must run on a host with **no internet**. Nothing fetches from a CDN or
external font/API at build or runtime.

- **Bundle all deps**: fonts, icons, and JS are bundled into the client build
  (Vite, no CDN imports — enforced by the egress static scan). No Google Fonts
  `<link>`, no external script tags.
- **Pre-pull base images** into the air-gapped registry and reference them there:
  `postgres:16-alpine`, `minio/minio`, and the node/nginx bases used by the
  Dockerfiles. Mirror them before disconnecting.
- **Vendor npm packages**: build images (or populate the npm cache) on a connected
  host, then transfer. No `npm install` should reach the public registry on the
  air-gapped host.
- **No telemetry / phone-home**: the server emits no analytics, crash reporters, or
  vendor SDKs. It may bind to localhost/intranet only.
- **Bring-up**: `docker compose up` starts the full stack (client, server, db,
  object storage) with on-host service names resolving on the compose network only.
- **Verify** post-deploy that the only network destinations are on-host: `localhost`,
  loopback, and compose service names (`server`, `postgres`, `minio`, `client`).

---

## 5. Egress allow-list CI check

Zero third-party egress is defended in depth:

1. **CI static scan** — `packages/server/src/__tests__/adversary/egress_static_scan.test.ts`
   greps every client/server/shared source file and **fails on the first** absolute
   `http(s)`/`ws(s)` URL, protocol-relative URL, CDN/font/analytics host, or
   `navigator.sendBeacon` that is not an on-host host (`localhost`, `127.0.0.1`,
   `0.0.0.0`, `[::1]`). This is a standing regression gate — adding e.g. a Google
   Fonts link or an `api.openai.com` call is a P0 failure in unit CI.
   ```sh
   cd packages/server && npx vitest run src/__tests__/adversary/egress_static_scan.test.ts
   ```
   It also asserts (EG-2) the Playwright e2e egress guard still contains its
   request-interception allow-list so it cannot rot to a no-op.
2. **Runtime guard** — the server installs `installEgressGuard()` at startup, reads
   `WB_ALLOWED_EGRESS`, and **fails closed** on any outbound dial to a
   non-allow-listed host. It logs the active allow-list at boot.
3. **e2e interceptor** — the Playwright test (`packages/client/tests/sync.e2e.ts`)
   asserts the running app contacts only allow-listed hosts.

**Deployment rule:** do **not** introduce any external host into source, nginx, or
compose. Every proxy target and upstream must be an on-host service name. Keep
`WB_ALLOWED_EGRESS` limited to on-host hosts (dev default `localhost,127.0.0.1`;
compose adds `postgres,minio,client`). This guide and all config added for hardening
introduce **no new external host**, so the egress static scan stays green.
