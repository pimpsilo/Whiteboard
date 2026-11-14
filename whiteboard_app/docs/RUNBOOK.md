# Go-Live Runbook — Collaborative Whiteboard

Step-by-step to take the codebase from "verified on paper" to a running internal pilot. Executable by one full-stack engineer (or a local coding agent). Assumes Node ≥ 22, Docker, and company-host access. **All on-host — no third-party egress at any step.**

---

## Phase 1 — Validate the build (target: < 1 day)

```bash
cd whiteboard_app
cp .env.example .env            # then edit secrets (see CONFIG_DEPLOY.md)
npm install                     # installs workspaces: shared, server, client
npm -w @wb/shared run build     # build the frozen contract first (everything depends on it)
npx tsc -b                      # type-check all packages (expect clean; see TYPECHECK_AUDIT.md)
npm test                        # runs unit + adversary suites (shared + server)
npm -w @wb/client run test:e2e  # 2-client sync smoke test + no-egress assertion (needs Playwright browsers: npx playwright install)

```

**Exit criteria:** `tsc` clean; unit + adversary tests green; e2e proves an edit from client A reaches client B and asserts zero egress beyond the allow-list. Fix anything the live run surfaces (the audits were static — this is the first real execution).

## Phase 2 — Run the full stack locally (target: < 1 day)

```bash
docker compose up --build       # client (nginx) + server (ws+assets) + postgres + minio
# client  -> http://localhost:8081
# server  -> ws://localhost:8080  (+ /assets)

```

Smoke test: open `http://localhost:8081/?board=demo` in two browser windows → confirm live cursors, shape create/move/resize, connectors, timer, and that a refresh preserves the board (persistence). Confirm MinIO holds uploaded images and Postgres holds the op-log/snapshots.

## Phase 3 — Harden (target: 2–4 days) — see CONFIG_DEPLOY.md

- Wire SSO: point `auth.ts` `resolvePrincipal` at your IdP via the reverse proxy (SAML/OIDC).
- TLS termination at the proxy (nginx.conf has the 443 block + header stubs).
- Secrets via env/secret-manager (never commit `.env`).
- DB + asset backup/restore cadence (see CONFIG_DEPLOY.md §Backup).
- Set per-board ACL defaults; confirm viewers cannot mutate.

## Phase 4 — Deploy to a company host (target: 2–4 days + approvals)

- Provision on-prem / company-cloud host (air-gapped-capable: pre-mirror the 4 base images: `node:20-alpine`, `nginx:alpine`, `postgres:16-alpine`, `minio/minio`).
- Deploy the compose stack, OR use the **Kubernetes manifests in **`k8s/` (see `k8s/README.md`): namespace, config/secret, postgres + minio (PVCs), server + client, TLS+SSO ingress, and a default-deny egress NetworkPolicy. Apply in the numbered order.
- Run the egress allow-list check in CI as a release gate (keep it green).
- **Security review / pen-test** — expected given the IP-sensitive, internal nature.

## Phase 5 — Pilot → iterate (weeks)

- Small user group; collect feedback.
- Optional enhancement: live character-by-character text co-editing (Yjs) — the one deferred MVP item.

---

## Rollback

Each phase is reversible: `docker compose down` stops the stack; board state persists in the Postgres volume + MinIO volume (and in exported `.wbx` bundles). Restore from the latest DB snapshot + asset dir.

## Owner checklist (go/no-go for pilot)

- [ ] `tsc` + unit + adversary + e2e all green in a real environment
- [ ] Two-client live edit verified; refresh-persistence verified
- [ ] Zero-egress assertion passing in CI
- [ ] SSO wired to IdP; viewers cannot mutate
- [ ] TLS on; secrets not in VCS; backup/restore tested
- [ ] Security review signed off

