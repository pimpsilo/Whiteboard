import net from 'node:net';
import tls from 'node:tls';

/**
 * Runtime egress guard (B8, defence-in-depth).
 *
 * The IP/data-sovereignty constraint is "zero third-party egress by default". That invariant is
 * asserted statically (egress_static_scan.test.ts) and in the optional Playwright e2e, but neither
 * stops a *runtime* dial that slips past a static grep (e.g. a host read from a variable, or a
 * transitive dependency). This module closes that gap: it reads the SAME WB_ALLOWED_EGRESS list the
 * CI/e2e use and refuses any outbound TCP/TLS connection to a host outside it. It fails CLOSED — an
 * unexpected destination throws rather than leaking a byte off-host.
 *
 * Scope: on-host deployments talk only to localhost / the compose service names
 * (postgres, minio, client). Those are the only hosts ever allow-listed. Loopback literals are
 * always permitted so the server can bind/connect to itself.
 */

/** Parse the allow-list from env. Loopback is always implicitly allowed. */
export function parseAllowList(raw = process.env.WB_ALLOWED_EGRESS ?? 'localhost,127.0.0.1'): Set<string> {
  const set = new Set<string>();
  for (const h of raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) set.add(h);
  // Always-on loopback forms.
  for (const lo of ['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']) set.add(lo);
  return set;
}

/** True if `host` is permitted by the allow-list (exact match on hostname / IP literal). */
export function isAllowedHost(host: string | undefined | null, allow: Set<string>): boolean {
  if (!host) return true; // unix sockets / undefined host (local) — not an off-host dial
  const h = String(host).toLowerCase().replace(/^\[|\]$/g, '');
  return allow.has(h) || allow.has(`[${h}]`);
}

let installed = false;

/**
 * Monkey-patch net.connect / tls.connect to enforce the allow-list. Idempotent. Call once at
 * server start (before any outbound dial). Returns the active allow-list for logging.
 */
export function installEgressGuard(raw = process.env.WB_ALLOWED_EGRESS): Set<string> {
  const allow = parseAllowList(raw);
  if (installed) return allow;
  installed = true;

  const hostOf = (args: any[]): string | undefined => {
    const a0 = args[0];
    if (typeof a0 === 'object' && a0) return a0.host ?? a0.hostname;
    // net.connect(port, host, ...) / tls.connect(port, host, ...)
    if (typeof args[1] === 'string') return args[1];
    return undefined;
  };
  const guard = (orig: Function) =>
    function (this: unknown, ...args: any[]) {
      const host = hostOf(args);
      if (!isAllowedHost(host, allow)) {
        throw new Error(
          `[egress] refused connection to non-allowlisted host "${host}". ` +
            `WB_ALLOWED_EGRESS=${[...allow].join(',')}`,
        );
      }
      return (orig as any).apply(this, args);
    };

  (net as any).connect = guard(net.connect);
  (net as any).createConnection = guard(net.createConnection);
  (tls as any).connect = guard(tls.connect);
  return allow;
}
