import type { IncomingMessage } from 'node:http';

/**
 * Pluggable authentication module — principal resolution for HTTP requests and
 * WebSocket upgrades.
 *
 * ──────────────────────────────── CONTRACT ────────────────────────────────
 * `resolvePrincipal(req)` returns the **authenticated principal** for a
 * request/connection as a stable, opaque string id (e.g. an email, SSO subject,
 * or `sub` claim). The rest of the server treats this value as the identity for
 * ACL grants, authorization (`store.canWrite`), and audit provenance
 * (`store.audit`). It must NEVER be a raw, client-chosen value in production.
 *
 * TRUST MODEL (production):
 *   The app runs behind a company-controlled reverse proxy / SSO gateway that
 *   terminates TLS and authenticates the user (SAML/OIDC). On success the proxy
 *   injects a TRUSTED request header — `x-wb-principal` — carrying the resolved
 *   identity, and (critically) STRIPS any inbound copy of that header from the
 *   untrusted client so it cannot be spoofed. The Node server binds to the
 *   on-host/loopback interface only, so the sole path to it is through that
 *   proxy. This is the standard "trusted header from an authenticating reverse
 *   proxy" pattern and keeps SSO out of the app process.
 *
 * DEV FALLBACK (non-production):
 *   When no trusted header is present (local dev, tests, air-gapped bring-up
 *   before the proxy is wired), fall back to `WB_DEV_PRINCIPAL` or a fixed
 *   `dev@localhost`. This keeps `docker compose up` usable out-of-the-box while
 *   making the fallback explicit and auditable. In a hardened prod deploy the
 *   proxy ALWAYS sets the header, so the fallback branch is never taken.
 *
 * SWAPPING IN REAL SSO (SAML/OIDC):
 *   This module is the single integration seam. To move verification in-process
 *   instead of trusting a proxy header, replace the body of `resolvePrincipal`
 *   with one of:
 *     • OIDC: verify the `Authorization: Bearer <JWT>` access/id token against
 *       the IdP's JWKS (issuer + audience + expiry checks), return a stable
 *       claim (`sub` / `email`).
 *     • SAML: validate the signed assertion at the proxy/gateway and keep
 *       trusting `x-wb-principal`, OR terminate SAML in a sidecar that mints a
 *       short-lived signed header this module verifies.
 *   Keep the return type (`string` principal) identical so no call site in
 *   index.ts / store.ts changes. Prefer failing CLOSED (throw / deny) rather
 *   than silently granting a dev principal once real SSO is enabled — see
 *   `WB_REQUIRE_SSO` below.
 * ───────────────────────────────────────────────────────────────────────────
 */

/** Trusted header injected by the on-host SSO reverse proxy. Clients cannot set it (proxy strips it). */
export const PRINCIPAL_HEADER = 'x-wb-principal';

/** Dev/bring-up fallback identity when no trusted header is present and SSO is not enforced. */
const DEV_PRINCIPAL_FALLBACK = 'dev@localhost';

/** Read a single header value (handles the string | string[] | undefined shape from Node). */
function headerValue(req: IncomingMessage, name: string): string | undefined {
  const raw = req.headers[name];
  const v = Array.isArray(raw) ? raw[0] : raw;
  const trimmed = v?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Resolve the authenticated principal for a request or WebSocket upgrade.
 *
 * Order of resolution:
 *   1. Trusted reverse-proxy header `x-wb-principal` (production path).
 *   2. Dev fallback (`WB_DEV_PRINCIPAL` or `dev@localhost`) — ONLY when
 *      `WB_REQUIRE_SSO` is not enabled. With `WB_REQUIRE_SSO=1` a missing
 *      trusted header throws, so a misconfigured proxy fails closed instead of
 *      silently granting the dev identity.
 *
 * Returns a non-empty principal string. Behaviour matches the previous inline
 * `principalFromHeaders` for the default (SSO-not-enforced) case.
 */
export function resolvePrincipal(req: IncomingMessage): string {
  const fromProxy = headerValue(req, PRINCIPAL_HEADER);
  if (fromProxy) return fromProxy;

  // No trusted identity on the request.
  if (process.env.WB_REQUIRE_SSO === '1') {
    // Hardened prod: the proxy must always authenticate and set the header.
    throw new AuthnError('no authenticated principal: missing trusted proxy header');
  }
  return process.env.WB_DEV_PRINCIPAL?.trim() || DEV_PRINCIPAL_FALLBACK;
}

/** Thrown when SSO is required (`WB_REQUIRE_SSO=1`) but no authenticated principal is present. */
export class AuthnError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthnError';
  }
}
