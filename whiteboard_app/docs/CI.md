# CI Pipeline — notes

Two equivalent pipelines ship (use whichever your org runs):
- **GitHub Actions:** `.github/workflows/ci.yml`
- **GitLab CI:** `.gitlab-ci.yml`

## Stages (both)
1. **verify** — `npm ci` → build shared contract → `tsc -b` (type-check) → `npm test` (unit + adversary)
   → Playwright e2e (two-client sync + egress assertion). This is the live execution the handoff/runbook
   flag as the first real confirmation (the in-session audits were static).
2. **egress-gate** — a dedicated hard gate running the egress static scan + runtime egress guard;
   fails the pipeline if any non-allowlisted host appears in `src`. Enforces the zero-third-party-egress
   IP guarantee on every change.
3. **images** — on `main` only: build + push the client/server images to the **internal registry**.

## Air-gapped / on-host constraints
- Runners are **self-hosted/company** (`self-hosted`/`company-runner` tags), never cloud-hosted.
- All images + npm deps resolve from an **internal mirror/registry** — set `INTERNAL_REGISTRY`
  (GitHub: `vars.INTERNAL_REGISTRY`; GitLab: CI variable). `npm ci` should point at an internal npm
  proxy or a vendored cache so no public-internet fetch occurs.
- Mirror the GitHub Actions (`checkout`, `setup-node`, `playwright`) into your enterprise instance.

## What a green pipeline proves
Type-clean across all packages · unit + adversary suites pass (sync/concurrency, security/authz,
render/perf, conformance) · two browsers converge on a shared board · and the running app contacts
**only** allow-listed on-host hosts. That is the release gate for a pilot.
