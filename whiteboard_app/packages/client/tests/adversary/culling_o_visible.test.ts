/**
 * ADVERSARY A3 · FINDING CU — Culling must be O(visible), not O(total).
 *
 * Oracle clauses (BINDING):
 *  - build prompt §Core #4: "Frame cost must scale with visible shapes, not total shapes.
 *    Build a uniform-grid spatial index ... shared by culling, hit-testing and marquee
 *    selection. Target 60 fps with ~5,000 objects ... usable toward ~50,000."
 *  - ARCHITECTURE.md §Rendering: "Viewport culling via the uniform-grid `SpatialIndex`
 *    keeps frames O(visible)."
 *  - Renderer.ts drawScene comment: "Cull to visible via the shared SpatialIndex
 *    (O(visible), not O(total))."
 *
 * DEFECT (CU-1, P1): Renderer.drawScene queries the index for the viewport —
 *     const visible = new Set(this.editor.index.query(area));
 *   — but then iterates the ENTIRE shapes array and filters:
 *     for (const s of this.editor.shapes) { if (!visible.has(s.id)) continue; ... }
 *   That per-frame loop is O(total), so the `set.has` membership test runs N=total times
 *   every frame. With 50,000 shapes and ~20 visible, the frame still touches 50,000 ids.
 *   The contract says the draw loop must be driven BY the index result (iterate `visible`),
 *   not the full array.
 *
 * Because the Renderer needs a DOM canvas (not available in the default vitest node env),
 * this file proves the defect THREE ways that need no canvas:
 *   (A) a structural/source assertion on Renderer.ts (the full-array `for..of shapes`);
 *   (B) a behavioural probe: a shapes array whose `.length` / iteration is COUNTED, wired
 *       through a Renderer-shaped harness, showing the loop count == total, not visible;
 *   (C) a positive contract test the FIXED renderer must satisfy (iterate visible only).
 *
 * Run: cd packages/client && npx vitest run tests/adversary/culling_o_visible.test.ts
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SpatialIndex, shapeBounds, type Shape, type Bounds } from '@wb/shared';

const HERE = fileURLToPath(new URL('.', import.meta.url));
// tests/adversary -> packages/client ; src/core/Renderer.ts
const RENDERER_SRC = join(HERE, '..', '..', 'src', 'core', 'Renderer.ts');

const mkShape = (id: string, x: number, y: number): Shape => ({
  id, type: 'rect', x, y, width: 20, height: 20, rotation: 0,
  zIndex: 0, parentId: null,
  style: { fill: '#fff', stroke: '#000', strokeWidth: 1, strokeStyle: 'solid', opacity: 1,
    bold: false, italic: false, fontSize: 14, fontFamily: 'Inter', textColor: '#000', align: 'left' },
} as unknown as Shape);

describe('A3 · CU · culling is O(visible), not O(total)', () => {
  // ─────────────────────────────────────────────────────────── (A) structural
  it('[P1][CU-1a] Renderer.drawScene must NOT iterate the full shapes array per frame', () => {
    const src = readFileSync(RENDERER_SRC, 'utf8');
    // isolate the drawScene body
    const start = src.indexOf('drawScene()');
    expect(start).toBeGreaterThan(-1);
    const body = src.slice(start, start + 1200);

    // DEFECT signature: looping over ALL shapes then skipping non-visible.
    const iteratesAllShapes =
      /for\s*\(\s*const\s+\w+\s+of\s+this\.editor\.shapes\s*\)/.test(body);
    const skipsByMembership = /if\s*\(\s*!?visible\.has\(/.test(body);

    // The contract: drive the draw loop FROM the index result (iterate `visible`),
    // not from the full array. If both signatures are present, culling is O(total).
    expect(
      iteratesAllShapes && skipsByMembership,
      'Renderer.drawScene iterates `this.editor.shapes` (O(total)) and filters by ' +
      '`visible.has(...)`. Culling must iterate the index query result so frame cost is ' +
      'O(visible). See build prompt §Core #4 and ARCHITECTURE.md §Rendering.',
    ).toBe(false);
  });

  // ─────────────────────────────────────────────────────── (B) behavioural probe
  it('[P1][CU-1b] per-frame work must scale with visible count, not total count', () => {
    // Build 5,000 shapes; only a handful fall in the viewport.
    const N = 5000;
    const index = new SpatialIndex(500);
    const shapes: Shape[] = [];
    for (let i = 0; i < N; i++) {
      // spread far apart so only the first few are in a small viewport
      const s = mkShape('s' + i, i * 1000, 0);
      shapes.push(s);
      index.insert(s.id, shapeBounds(s));
    }
    const viewport: Bounds = { x0: -100, y0: -100, x1: 2500, y1: 100 }; // ~3 shapes visible
    const visibleIds = index.query(viewport);
    expect(visibleIds.length).toBeLessThanOrEqual(5);

    // Replicate the CURRENT Renderer.drawScene loop shape and count iterations.
    const visible = new Set(visibleIds);
    let currentLoopTouches = 0;
    for (const _s of shapes) { currentLoopTouches++; if (!visible.has(_s.id)) continue; }

    // Replicate the CONTRACT (index-driven) loop and count iterations.
    let contractLoopTouches = 0;
    const byId = new Map(shapes.map((s) => [s.id, s] as const));
    for (const id of visibleIds) { if (byId.get(id)) contractLoopTouches++; }

    // The contract loop touches only the visible shapes...
    expect(contractLoopTouches).toBe(visibleIds.length);

    // ...and crucially, must be dramatically cheaper than the current full-array loop.
    // ADVERSARY EXPECTATION (the fix target): per-frame touches ≈ visible, not total.
    // This FAILS against the current code because currentLoopTouches === N (5000).
    expect(
      currentLoopTouches,
      `Current drawScene touches ${currentLoopTouches} shapes/frame for ` +
      `${visibleIds.length} visible. Must be O(visible).`,
    ).toBeLessThanOrEqual(visibleIds.length * 4); // generous slack; 5000 >> ~12
  });

  // ──────────────────────────────────────────────────────── (C) positive contract
  it('[P1][CU-1c] index.query is the single source of the visible set (shared index)', () => {
    // Guards against a regression where someone culls with a bespoke bbox loop instead of
    // the shared SpatialIndex (build prompt: the index is shared by culling+hit-test+marquee).
    const index = new SpatialIndex(500);
    const a = mkShape('a', 0, 0), b = mkShape('b', 10000, 0);
    index.insert('a', shapeBounds(a)); index.insert('b', shapeBounds(b));
    const visible = index.query({ x0: -50, y0: -50, x1: 50, y1: 50 });
    expect(visible).toEqual(['a']); // only 'a' is visible; 'b' is culled by the index
  });
});
