/**
 * ADVERSARY A4 · SPEC-CONFORMANCE — the mandated accessibility semantic DOM mirror is MISSING.
 *
 * Oracle clauses (BINDING):
 *  - build prompt §"Non-functional requirements" › Accessibility: "ship a SEMANTIC DOM MIRROR —
 *    a (toggleable/visually-hidden) shape-list with roles, labels, arrow-key navigation, and
 *    LIVE-REGION announcements for presence joins and edits."
 *  - build sequence step 6: "accessibility mirror".
 *
 * This is NOT a "plus"/stretch item — it is in the non-functional MVP requirements and the build
 * sequence. A grep of packages/client/src finds only four decorative `aria-label` attributes on
 * container <div>/<nav> elements (PresenceBar, StylePanel, TimerBar, Toolbar); there is NO
 * shape-list element, NO role="list"/"listitem" per shape, NO tabIndex/arrow-key handler over the
 * shapes, and NO aria-live region anywhere. Keyboard users and screen readers cannot perceive or
 * navigate board content at all.
 *
 * STATIC source scan (no DOM / no npm), mirroring the *_static.test.ts convention. FAILS today.
 *
 * Run: cd packages/client && npx vitest run tests/adversary/accessibility_mirror.test.ts
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const CLIENT_SRC = join(HERE, '..', '..', 'src');

/** Recursively read every .ts/.tsx under the client src into one concatenated blob. */
function readAllSource(dir: string): string {
  let out = '';
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) out += readAllSource(p);
    else if (/\.tsx?$/.test(name)) out += '\n/*FILE:' + name + '*/\n' + readFileSync(p, 'utf8');
  }
  return out;
}

const SRC = readAllSource(CLIENT_SRC);

describe('A4 · A11Y · mandated semantic DOM mirror must exist', () => {
  // ─── A11Y-1 · P1 · a live region for presence/edit announcements ───
  it('[P1][A11Y-1] an aria-live region exists for presence joins / edit announcements', () => {
    const hasLiveRegion = /aria-live\s*=|role\s*=\s*["'](?:status|alert|log)["']/.test(SRC);
    expect(
      hasLiveRegion,
      'A11Y-1 (P1): no aria-live region anywhere in packages/client/src. The spec requires ' +
        '"live-region announcements for presence joins and edits." Screen-reader users get no ' +
        'notification when peers join or shapes change.',
    ).toBe(true);
  });

  // ─── A11Y-2 · P1 · a semantic shape-list (role=list + per-shape listitems) ───
  it('[P1][A11Y-2] a semantic shape-list mirror (role="list"/"listitem") exists', () => {
    // A decorative aria-label on a container div does NOT satisfy this; require list semantics
    // that actually enumerate shapes.
    const hasList =
      /role\s*=\s*["']list["']/.test(SRC) &&
      /role\s*=\s*["']listitem["']|role\s*=\s*["']option["']/.test(SRC);
    expect(
      hasList,
      'A11Y-2 (P1): no semantic shape-list exists. The spec mandates "a (toggleable/visually-hidden) ' +
        'shape-list with roles, labels". The only aria usage is decorative aria-label on container ' +
        'elements (PresenceBar/StylePanel/TimerBar/Toolbar) — no per-shape list items.',
    ).toBe(true);
  });

  // ─── A11Y-3 · P1 · keyboard / arrow-key navigation over the mirror ───
  it('[P1][A11Y-3] keyboard arrow-key navigation over the shape mirror is wired', () => {
    // Need focusability (tabIndex) AND an arrow-key handler bound somewhere in the a11y surface.
    const focusable = /tabIndex\s*=|tabindex\s*=/.test(SRC);
    const arrowKeys = /(ArrowUp|ArrowDown|ArrowLeft|ArrowRight)/.test(SRC);
    expect(
      focusable && arrowKeys,
      'A11Y-3 (P1): the shape mirror is neither focusable (no tabIndex) nor arrow-key navigable ' +
        '(no ArrowUp/Down/Left/Right handling). The spec requires "arrow-key navigation" of the ' +
        'semantic mirror.',
    ).toBe(true);
  });
});
