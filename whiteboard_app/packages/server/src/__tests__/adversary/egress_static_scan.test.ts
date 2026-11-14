/**
 * ADVERSARY A2 — EGRESS static scan over ALL client + server source.
 *
 * Oracle clauses (BINDING):
 *  - ARCHITECTURE.md §IP/data-sovereignty: "zero third-party egress"; "the e2e test
 *    asserts the running app contacts only allow-listed hosts."
 *  - vite.config.ts: "no CDN imports anywhere in src."
 *  - assets.ts: "NEVER a public cloud bucket/CDN."
 *
 * Any outbound request/import to a NON-allowlisted host (CDN, external font, analytics,
 * LLM API) is P0. This test greps every source file and fails on the first hit, so a
 * future regression that adds e.g. a Google Fonts <link> or an api.openai.com call is
 * caught in unit CI — not only in the (optional, runtime) Playwright e2e.
 *
 * Allow-list = on-host only: localhost, 127.0.0.1, same-origin, and the env-driven
 * VITE_WB_WS_URL / WB_* variables. Everything else is forbidden.
 *
 * Run: cd packages/server && npx vitest run src/__tests__/adversary/egress_static_scan.test.ts
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
// repo root = …/packages/server/src/__tests__/adversary  ->  up 5
const ROOT = join(HERE, '..', '..', '..', '..', '..');
const SCAN_DIRS = [
  join(ROOT, 'packages', 'client', 'src'),
  join(ROOT, 'packages', 'server', 'src'),
  join(ROOT, 'packages', 'shared', 'src'),
];
const SCAN_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.html', '.css']);
const SKIP_DIR = new Set(['node_modules', 'dist', '__tests__']); // don't scan our own adversary strings

// Hosts/endpoints that are legitimately on-host.
const ALLOWED_HOST = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:(\d+|\$\{[^}]+\}))?$/i;
const ALLOWED_URI = /^https?:\/\/((localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:(\d+|\$\{[^}]+\}))?(\/|$)|www\.w3\.org\/(2000\/svg|1999\/xhtml|1999\/xlink))/i;

// Signatures of third-party egress.
const EGRESS_PATTERNS: { label: string; re: RegExp }[] = [
  { label: 'absolute http(s) URL', re: /https?:\/\/([^\s"'`)]+)/gi },
  { label: 'protocol-relative URL', re: /["'`]\/\/([a-z0-9.-]+\.[a-z]{2,})/gi },
  { label: 'external ws(s) URL', re: /wss?:\/\/([^\s"'`)]+)/gi },
  { label: 'CDN / font / analytics host', re: /(cdn\.|unpkg\.com|jsdelivr\.net|fonts\.googleapis|fonts\.gstatic|googleapis\.com|google-analytics|googletagmanager|segment\.io|sentry\.io|api\.openai\.com|anthropic\.com|cloudfront\.net)/gi },
  { label: 'sendBeacon', re: /navigator\.sendBeacon/gi },
];

function walk(dir: string, out: string[]) {
  let entries: string[];
  try { entries = readdirSync(dir); } catch { return; }
  for (const e of entries) {
    if (SKIP_DIR.has(e)) continue;
    const p = join(dir, e);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (SCAN_EXT.has(extname(p))) out.push(p);
  }
}

function hostOf(url: string): string {
  try { return new URL(url.startsWith('//') ? 'http:' + url : url).hostname; }
  catch { return url; }
}

describe('A2 · zero third-party egress (static source scan)', () => {
  const files: string[] = [];
  for (const d of SCAN_DIRS) walk(d, files);

  it('[meta] actually scanned source files', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  // ─── FINDING EG-1 · P0-gate · any non-allowlisted host in source ──────────────
  it('[P0][EG-1] no source file references a non-allowlisted host', () => {
    const violations: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      const rel = f.slice(ROOT.length + 1).replace(/\\/g, '/');
      const lines = src.split(/\r?\n/);
      lines.forEach((line, i) => {
        // ignore comments that merely describe the policy ("no CDN", "no external egress")
        for (const { label, re } of EGRESS_PATTERNS) {
          re.lastIndex = 0;
          let m: RegExpExecArray | null;
          while ((m = re.exec(line))) {
            const captured = m[1] ?? m[0];
            const host = hostOf(m[0]);
            if (ALLOWED_HOST.test(host) || ALLOWED_URI.test(m[0])) continue;
            // ws:// / http:// localhost variants already pass; flag the rest.
            if (/sendBeacon/i.test(label)) { violations.push(`${rel}:${i + 1} ${label}`); continue; }
            if (ALLOWED_HOST.test(host)) continue;
            violations.push(`${rel}:${i + 1} [${label}] -> ${host || captured}`);
          }
        }
      });
    }
    // Current scaffold expectation: this PASSES (no egress found) and acts as a
    // standing regression gate. If it ever fails, the listed hits are P0.
    expect(violations, `Non-allowlisted egress found:\n${violations.join('\n')}`).toEqual([]);
  });

  // ─── FINDING EG-2 · P1 · runtime egress guard must be enforced, not optional ──
  // The only egress assertion today lives in client/tests/sync.e2e.ts, whose body is
  // a TODO (no shape is created, no sync exercised) and which only runs under
  // Playwright (not in `npm test`). This asserts the guard file still contains a
  // request-interception allow-list so it cannot silently rot to a no-op.
  it('[P1][EG-2] e2e egress guard still present (defence-in-depth, not deleted)', () => {
    const guard = join(ROOT, 'packages', 'client', 'tests', 'sync.e2e.ts');
    const src = readFileSync(guard, 'utf8');
    expect(src).toMatch(/WB_ALLOWED_EGRESS|unexpected egress/);
    expect(src).toMatch(/p\.on\(\s*['"]request['"]/);
  });
});
