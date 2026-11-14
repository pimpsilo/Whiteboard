# Deployment & Hardening Config — stubs + contracts

Companion to RUNBOOK.md. Concrete config stubs for SSO, TLS, secrets, and backup/restore. Fill the
`<PLACEHOLDERS>`. Everything stays on-host; no external services.

## 1 · SSO / identity (SAML or OIDC) — the `auth.ts` contract
The server resolves the authenticated principal from a **trusted reverse-proxy header**
(`x-wb-principal`), set by the proxy AFTER it validates the SSO session. The proxy MUST strip any
client-supplied `x-wb-principal` on the way in (prevent spoofing).

**Option A — OIDC via oauth2-proxy (recommended, on-host):**
```
# oauth2-proxy sits in front of nginx; after login it sets X-Auth-Request-Email.
# nginx maps that to x-wb-principal before proxying to the app server.
proxy_set_header x-wb-principal $http_x_auth_request_email;
proxy_set_header x-wb-principal "" ;   # (first, strip any inbound value — see nginx block below)
```
**Option B — SAML via your IdP + a SAML proxy** (e.g. mod_auth_mellon / Shibboleth): same pattern —
proxy validates assertion, injects `x-wb-principal`.

`packages/server/src/auth.ts` already centralizes this in `resolvePrincipal(req)`; no app code change
needed — just the proxy wiring + set `WB_DEV_PRINCIPAL` only in dev.

## 2 · TLS termination (nginx, port 443)
```nginx
server {
  listen 443 ssl;
  server_name <whiteboard.company.internal>;
  ssl_certificate     /etc/ssl/wb/fullchain.pem;      # <-- company-issued cert
  ssl_certificate_key /etc/ssl/wb/privkey.pem;
  ssl_protocols TLSv1.2 TLSv1.3;

  add_header Strict-Transport-Security "max-age=31536000" always;
  add_header X-Content-Type-Options nosniff always;
  add_header X-Frame-Options DENY always;

  # Strip any inbound principal header (anti-spoof), then set from the SSO proxy result:
  proxy_set_header x-wb-principal "";

  location / { try_files $uri /index.html; }                 # SPA
  location /assets/ { proxy_pass http://server:8080; }        # asset up/download
  location /ws      { proxy_pass http://server:8080; proxy_http_version 1.1;
                      proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade"; }
}
# Redirect 80 -> 443.
```

## 3 · Secrets (never commit)
Provide via the host's secret manager / env injection, NOT `.env` in VCS:
```
WB_DB_URL=postgres://<user>:<pass>@postgres:5432/whiteboard
WB_S3_ENDPOINT=http://minio:9000
WB_S3_ACCESS_KEY=<minio-access>
WB_S3_SECRET_KEY=<minio-secret>
WB_ASSET_DIR=/app/data/assets           # if using FS asset store instead of MinIO
WB_ALLOWED_EGRESS=localhost,127.0.0.1,postgres,minio,client   # egress allow-list (CI asserts)
# NO WB_DEV_PRINCIPAL in prod — principal must come from the SSO proxy header.
```
Rotate MinIO + Postgres creds from the defaults in docker-compose.yml before any non-local use.

## 4 · Backup & restore (on-host)
Board state lives in two volumes: Postgres (op-log + snapshots) and the asset store (MinIO or
`WB_ASSET_DIR`).
```bash
# Backup (cron, e.g. nightly):
docker exec wb-postgres pg_dump -U wb whiteboard > backups/wb_$(date +%F).sql
tar czf backups/assets_$(date +%F).tgz -C /var/lib/wb/assets .     # or `mc mirror` for MinIO

# Restore:
psql -U wb -d whiteboard < backups/wb_<DATE>.sql
tar xzf backups/assets_<DATE>.tgz -C /var/lib/wb/assets
```
Independent of the server: users can also `.wbx`-export individual boards as portable, integrity-checked files.

## 5 · Access control defaults
- First authenticated joiner of an unclaimed board → `owner` (claim+lock).
- Roles: owner (grant/revoke + edit), editor (edit), viewer (read-only; mutations rejected server-side).
- Wire owner/editor/viewer assignment to your group directory if desired (extend `db.ts` role API).

## 6 · Air-gapped install
Pre-mirror base images into the internal registry; bundle npm deps (`npm ci` against an internal
registry or a vendored cache). No step contacts the public internet at build or run time — the egress
CI check enforces this.

## Security-review checklist (pre-pilot)
- [ ] Inbound `x-wb-principal` stripped at proxy; principal only from validated SSO session
- [ ] TLS 1.2+ only; HSTS; secrets out of VCS and rotated from defaults
- [ ] Viewer role cannot mutate (WS + asset PUT); cross-board mutation rejected
- [ ] SVG upload sanitization + nosniff/CSP/attachment confirmed on served assets
- [ ] Upload size cap enforced mid-stream; content-type validated vs magic bytes
- [ ] Egress allow-list green in CI; no external hosts in built client bundle
- [ ] Audit log captures principal + object id + rev for every mutation
- [ ] Backup/restore tested end-to-end
