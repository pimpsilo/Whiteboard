/**
 * ADVERSARY A2 — Source-level assertions on index.ts HTTP asset handler.
 *
 * These are static checks (no npm/runtime needed) over the server source. Each encodes
 * a control that SHOULD be present in the asset serve/upload path. They FAIL today,
 * pinpointing the exact missing hardening with line context.
 *
 * Oracle clauses:
 *  - assets.ts: "Uploads are validated (type allow-list + size cap) before writing."
 *  - ARCHITECTURE.md: on-host assets, "NEVER a public cloud bucket/CDN", zero egress.
 *
 * Run: cd packages/server && npx vitest run src/__tests__/adversary/index_http_static.test.ts
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const SERVER_SRC = join(HERE, '..', '..'); // …/packages/server/src
const indexSrc = readFileSync(join(SERVER_SRC, 'index.ts'), 'utf8');

describe('A2 · index.ts asset HTTP handler (static)', () => {
  // ─── FINDING AS-3 · P2 · GET serves without anti-sniffing / safe disposition ──
  it('[P2][AS-3] GET /assets must send X-Content-Type-Options: nosniff', () => {
    // SECURE EXPECTATION: nosniff header present on the serve path.
    expect(indexSrc).toMatch(/X-Content-Type-Options/i);
  });

  it('[P1][AS-1b] SVG served inline — must force safe Content-Disposition / CSP', () => {
    // An SVG returned with its native type and no Content-Disposition executes
    // as active content if opened top-level. SECURE EXPECTATION: the handler sets
    // Content-Disposition (attachment) or a sandboxing CSP for served assets.
    const hasDisposition = /Content-Disposition/i.test(indexSrc);
    const hasCsp = /Content-Security-Policy/i.test(indexSrc);
    expect(hasDisposition || hasCsp).toBe(true);
  });

  // ─── FINDING AS-4 · P1 · Unbounded upload buffer (DoS / cap bypass) ───────────
  it('[P1][AS-4] upload must enforce the size cap while streaming, not buffer unbounded', () => {
    // index.ts does: `for await (const c of req) chunks.push(c)` with NO running
    // byte-count guard; the 20MB cap in assets.put() is only checked AFTER the
    // entire body is already in memory. A large/slow body exhausts memory before
    // the cap ever applies. SECURE EXPECTATION: a streaming length guard
    // (Content-Length check or running total) exists in the request loop.
    const hasStreamingGuard =
      /content-length/i.test(indexSrc) ||
      /(total|received|size)\s*\+?=\s*.*length/i.test(indexSrc) ||
      /MAX_BYTES/.test(indexSrc);
    expect(hasStreamingGuard).toBe(true);
  });

  // ─── FINDING AZ-3 · P0 · HTTP upload mutation has no authorization ────────────
  it('[P0][AZ-3] asset PUT/POST must authorize the principal against the board', () => {
    // The WS 'op' branch at least has a TODO marker; the HTTP upload path performs
    // no membership/ACL check at all before writing bytes to a board directory.
    // SECURE EXPECTATION: the upload branch consults an ACL/authorize before put().
    // Heuristic: an authorize/acl token appears near the put() call.
    const putCall = /assets\.put\(/.test(indexSrc);
    const hasAuthz = /(authorize|acl|board_acl|requireMember|checkAccess)/i.test(indexSrc);
    expect(putCall && hasAuthz).toBe(true);
  });
});
