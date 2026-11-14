# B8b Report — SSO (pluggable auth) + Deployment Hardening

Builder agent **B8b**. Narrow scope: a pluggable auth module + deployment
hardening docs/config. `packages/shared` untouched (frozen); `store.ts` and
`db.ts` untouched (owned by B8a). All paths relative to `artifacts/whiteboard_app`.

## Files changed
| File | Change |
|------|--------|
| `packages/server/src/auth.ts` | **NEW.** Pluggable auth module exporting `resolvePrincipal(req): string`, `PRINCIPAL_HEADER`, and `AuthnError`. |
| `packages/server/src/index.ts` | Removed inline `principalFromHeaders`; import + use `resolvePrincipal` from `auth.ts` at the two principal-resolution sites (asset PUT/POST + WS connection). No sync/ACL logic touched. |
| `packages/client/nginx.conf` | Added TLS termination (`:443` block, cert paths as deploy vars), security headers, `/assets` + `/ws` (upgrade) proxy to the server service; SPA fallback preserved. |
| `.env.example` | Appended auth/SSO vars (`WB_DEV_PRINCIPAL`, `WB_REQUIRE_SSO`) and TLS cert/key path vars (`WB_TLS_CERT_PATH`, `WB_TLS_KEY_PATH`). |
| `docker-compose.yml` | `client` service: added `:8443→443` port + commented read-only TLS cert/key volume mounts (driven by the new env vars). |
| `docs/DEPLOYMENT.md` | **NEW.** TLS at proxy, secrets via env, DB + `WB_ASSET_DIR` backup/restore, air-gapped install, egress allow-list CI check. |

## Auth / proxy contract
- **`resolvePrincipal(req)`** returns the authenticated principal as an opaque
  string id used for ACL grants, authorization, and audit provenance — never a
  raw client-chosen value in prod.
- **Trust model:** an on-host SSO reverse proxy (SAML/OIDC) authenticates the user,
  injects the trusted `x-wb-principal` header, and strips any client-supplied copy.
  The Node server binds on-host/loopback so the proxy is the only ingress path.
- **Resolution order:** (1) trusted `x-wb-principal` header → (2) dev fallback
  `WB_DEV_PRINCIPAL` or `dev@localhost`. With `WB_REQUIRE_SSO=1` a missing header
  **fails closed** (throws `AuthnError`) instead of granting the dev identity.
- **Behaviour parity:** for the default (SSO-not-enforced) case the result is
  identical to the former inline `principalFromHeaders` — same header, same
  trim/empty handling, same `WB_DEV_PRINCIPAL ?? 'dev@localhost'` fallback.
- **Swap seam:** `auth.ts` is the single integration point. Replace the body of
  `resolvePrincipal` with OIDC JWT/JWKS verification or SAML assertion validation;
  the `string` return type keeps every call site in `index.ts`/`store.ts` unchanged.
- **nginx:** `/assets/` and `/ws` proxy to `http://server:8080` (on-host only); both
  set `proxy_set_header x-wb-principal ""` so nginx never forwards a client-set
  principal — only the fronting authenticating proxy writes that header. WS upgrade
  headers (`Upgrade`/`Connection`) + long read timeout for the sync socket. SPA
  `try_files $uri /index.html` fallback preserved.

## Hardening summary
- **TLS at the proxy:** terminated at nginx (`:443`, HTTP/2, TLSv1.2/1.3), cert/key
  as mounted paths (`WB_TLS_CERT_PATH`/`WB_TLS_KEY_PATH`), HSTS once rolled out. App
  process never handles TLS.
- **Security headers:** `nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy:
  no-referrer`, and an on-host-only CSP (no CDN/font/analytics origins).
- **Secrets via env:** all credentials injected with `${VAR:-default}` dev
  fallbacks; no real secret committed; `.env`/`certs/` git-ignored.
- **Backup/restore:** documented for the SQLite DB file (and Postgres dump) +
  `WB_ASSET_DIR`/MinIO volume, with quiesce-for-consistency steps and the portable
  `.wbx` export as a server-independent archive.
- **Air-gapped install:** bundle fonts/icons/JS (no CDN), pre-pull/mirror base
  images, vendor npm, no telemetry, on-host service names only.
- **Egress CI check:** documented the static scan + runtime guard + e2e interceptor;
  reaffirmed the "no new external host" rule.

## Flags / notes
- **Cannot run npm / tests** — TypeScript + config are written to compile and be
  valid, but **not verified by a build or test run**; no claim that tests pass.
- **Egress static scan stays green:** `auth.ts` introduces no URL/host; `index.ts`
  only retains the pre-existing allow-listed `http://localhost` boot log. `nginx.conf`
  and `.md` files are outside the scan's `packages/*/src` + `.ts/.tsx/.js/.jsx/.html/.css`
  scope. No external host added anywhere.
- **New env knob `WB_REQUIRE_SSO`** (default `0`) is additive and off by default, so
  existing dev/compose behaviour is unchanged; set to `1` in hardened prod.
- **`:443`/TLS volume in compose are commented** by design — they require host-provided
  certs. Uncomment + mount certs to enable HTTPS. Dev `:80` path works as before.
- **Did not modify** `store.ts`, `db.ts`, or `packages/shared` (B8a / frozen). The
  `AuthnError` thrown by `resolvePrincipal` is distinct from `store.ts`'s `AuthzError`.
- The diff/edit tool rejected unified-diff hunks (parser issue), so `index.ts` was
  rewritten verbatim with only the principal-resolution lines changed, and
  `.env.example`/`docker-compose.yml` were edited via targeted in-place string
  replacement to avoid disturbing redacted-secret lines.
