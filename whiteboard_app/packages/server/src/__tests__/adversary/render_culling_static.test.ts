/**
 * ADVERSARY A3 — RENDER CULLING is O(visible), not O(total).
 *
 * Oracle clauses (BINDING):
 *  - build prompt §"Core architectural requirements" #4 (Spatial index): "Frame cost must
 *    scale with visible shapes, not total shapes. Build a uniform-grid spatial index …
 *    shared by culling, hit-testing and marquee selection. Target 60 fps with ~5,000 objects
 *    … and stay usable toward ~50,000."
 *  - ARCHITECTURE.md §Rendering: "Viewport culling via the uniform-grid `SpatialIndex` keeps
 *    frames O(visible)."
 *
 * FINDING RC-1 (P1): `Renderer.drawScene()` queries the spatial index for the visible set
 * (`index.query(area)`) but then draws by iterating the FULL shape array and `continue`-ing
 * over anything not in that set:
 *
 *     const visible = new Set(this.editor.index.query(area));
 *     for (const s of this.editor.shapes) {          // <-- O(total) every frame
 *       if (!visible.has(s.id)) continue;
 *       this.drawShape(ctx, s, vp);
 *     }
 *
 * The per-frame cost therefore scales with the TOTAL shape count (the loop + the `.has()`
 * membership test), defeating the whole point of the index. On a 50,000-object board with
 * ~30 shapes on screen the draw loop still performs 50,000 iterations + Set lookups per rAF
 * tick — the exact O(total) regression the architecture forbids. The loop MUST be driven by
 * the culled set (iterate the `query(area)` result, ordered by z-order) so cost is O(visible).
 *
 * Renderer.ts needs a DOM/canvas to instantiate, which is unavailable in the headless Node
 * unit runner — so, exactly like the sibling `egress_static_scan.test.ts`, this is a STATIC
 * source assertion. It is a standing regression gate: it currently FAILS, pinning the live
 * defect, and will pass once drawScene iterates the visible set rather than `editor.shapes`.
 *
 * Run: cd packages/server && npx vitest run src/__tests__/adversary/render_culling_static.test.ts
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
// repo root = …/packages/server/src/__tests__/adversary  ->  up 5
const ROOT = join(HERE, '..', '..', '..', '..', '..');
const RENDERER = join(ROOT, 'packages', 'client', 'src', 'core', 'Renderer.ts');

/** Extract the body of `drawScene() { … }` (balanced-brace scan). */
function sceneBody(src: string): string {
  const sig = src.indexOf('drawScene()');
  if (sig < 0) return '';
  const open = src.indexOf('{', sig);
  if (open < 0) return '';
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(open + 1, i); }
  }
  return src.slice(open + 1);
}

/** Strip block + line comments so prose describing the policy is not matched as code. */
function stripComments(s: string): string {
  return s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

describe('A3 · scene rendering must be O(visible), not O(total)', () => {
  const src = readFileSync(RENDERER, 'utf8');
  const body = sceneBody(src);
  const code = stripComments(body);

  it('[meta] found the drawScene() method body', () => {
    expect(body.length).toBeGreaterThan(0);
  });

  // ─── FINDING RC-1 · P1 · draw loop must not iterate the full shape array ───
  it('[P1][RC-1] drawScene draws the culled set, not the whole shapes array', () => {
    // It must consult the index for the visible set — baseline sanity.
    expect(
      /index\s*\.\s*query\s*\(/.test(code),
      'drawScene should query the spatial index for the visible set',
    ).toBe(true);

    // DEFECT: the per-frame DRAW path walks the entire shape collection.
    // Match a `for (… of ….shapes)` loop or a `.shapes.forEach(` traversal. We deliberately
    // do NOT flag `.shapes.map`/`.filter`, because a correct O(visible) fix may still use
    // `.map` once to build a z-order lookup; RC-2 pins that the culled set drives drawing.
    const iteratesAllShapes =
      /for\s*\([^)]*\bof\b[^)]*\.shapes\s*\)/.test(code) ||
      /\.shapes\s*\.\s*forEach\s*\(/.test(code);

    expect(
      iteratesAllShapes,
      'RC-1 (P1): drawScene iterates editor.shapes (O(total)) every frame instead of the ' +
        'index.query(area) result. Frame cost must be O(visible): drive the draw loop from the ' +
        'culled id set (ordered by z-order), not the full shapes array.',
    ).toBe(false);
  });

  // ─── FINDING RC-2 · P2 · the culled set must actually feed the draw loop ───
  // Guards the *fix* direction so a future edit that keeps the index query but still loops the
  // array (e.g. only using `visible` for an unrelated check) does not sneak the regression back.
  it('[P2][RC-2] the index query result is iterated to produce drawn shapes', () => {
    // Capture the identifier bound to index.query(...), e.g.
    //   const visible = new Set(this.editor.index.query(area));
    //   const ids = this.editor.index.query(area);
    const m = code.match(
      /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:new\s+Set\s*\(\s*)?[\w.$]*index\s*\.\s*query\s*\(/,
    );
    expect(m, 'expected a variable bound to index.query(area)').not.toBeNull();
    const visibleVar = m![1];

    // That variable must drive iteration (for…of visibleVar / visibleVar.forEach / .map).
    const drivesLoop = new RegExp(
      `for\\s*\\([^)]*\\bof\\b[^)]*\\b${visibleVar}\\b|\\b${visibleVar}\\s*\\.\\s*(?:forEach|map)\\s*\\(`,
    ).test(code);

    expect(
      drivesLoop,
      `RC-2 (P2): the culled set "${visibleVar}" from index.query is not iterated to draw. ` +
        'The visible id set must be the loop source so frame cost is O(visible).',
    ).toBe(true);
  });
});
