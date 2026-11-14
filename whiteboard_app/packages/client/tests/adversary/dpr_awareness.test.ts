/**
 * ADVERSARY A3 · FINDING DPR — Device-pixel-ratio awareness.
 *
 * Oracle clauses (BINDING):
 *  - build prompt §Core #3: "Make all canvases device-pixel-ratio aware or Retina users
 *    get blur."
 *  - ARCHITECTURE.md §Rendering: "two DPR-aware canvases".
 *
 * Two assertions:
 *  (DPR-1, contract gate) The backing store must be sized cssPx * devicePixelRatio and the
 *    2D context pre-scaled by dpr, so authoring in CSS px stays crisp. We verify the formula
 *    the Renderer.resize() uses via source inspection (no DOM needed) AND reproduce it
 *    numerically to lock the contract.
 *
 *  (DPR-2, P2 DEFECT) devicePixelRatio is sampled ONCE inside resize(), which only re-runs on
 *    a ResizeObserver (element size change). When the DPR itself changes — user drags the
 *    window between a Retina and a non-Retina monitor, or changes OS/browser zoom — the
 *    element size does NOT change, so resize() never fires and the backing store keeps the
 *    stale dpr → blur or aliasing. A DPR-aware app must listen for DPR changes
 *    (matchMedia(`(resolution: ${dpr}dppx)`) or `window` 'resize') and re-rasterize. The
 *    Renderer installs NO such listener. This test fails until one is added.
 *
 * Run: cd packages/client && npx vitest run tests/adversary/dpr_awareness.test.ts
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const RENDERER_SRC = join(HERE, '..', '..', 'src', 'core', 'Renderer.ts');

describe('A3 · DPR · canvas backing store scales by devicePixelRatio', () => {
  const src = readFileSync(RENDERER_SRC, 'utf8');

  it('[contract][DPR-1a] backing store width/height = cssPx * dpr', () => {
    // resize() must set canvas.width = round(cssW * dpr) and height = round(cssH * dpr).
    const widthScaled = /\.width\s*=\s*Math\.round\(\s*\w+\s*\*\s*dpr\s*\)/.test(src);
    const heightScaled = /\.height\s*=\s*Math\.round\(\s*\w+\s*\*\s*dpr\s*\)/.test(src);
    expect(widthScaled, 'canvas.width must be cssW*dpr').toBe(true);
    expect(heightScaled, 'canvas.height must be cssH*dpr').toBe(true);
  });

  it('[contract][DPR-1b] 2D context is pre-scaled by dpr via setTransform', () => {
    // ctx.setTransform(dpr,0,0,dpr,0,0) so CSS-px drawing stays crisp.
    expect(/setTransform\(\s*(this\.)?dpr\s*,\s*0\s*,\s*0\s*,\s*(this\.)?dpr\s*,/.test(src))
      .toBe(true);
  });

  it('[contract][DPR-1c] backing-store formula reproduced numerically', () => {
    // Lock the math the renderer relies on: 800x600 css @ dpr 2 => 1600x1200 device px.
    const cssW = 800, cssH = 600, dpr = 2;
    expect(Math.round(cssW * dpr)).toBe(1600);
    expect(Math.round(cssH * dpr)).toBe(1200);
  });

  /**
   * FINDING DPR-2 · P2 · no listener re-rasterizes when devicePixelRatio CHANGES.
   * resize() reads window.devicePixelRatio and is only invoked by a ResizeObserver on the
   * host element. Moving the window to a different-DPI monitor (or changing browser zoom)
   * changes dpr WITHOUT changing the element's CSS size, so the backing store is never
   * re-sized → the canvas renders blurry/aliased on the new display.
   */
  it('[P2][DPR-2] Renderer must react to devicePixelRatio changes, not only element resize', () => {
    const observesElementSize = /new\s+ResizeObserver\s*\(/.test(src);
    expect(observesElementSize, 'baseline: element-size observation present').toBe(true);

    // A DPR-change subscription: matchMedia('(resolution: Ndppx)') change listener, OR a
    // window 'resize'/'orientationchange' handler that re-reads devicePixelRatio.
    const hasDprMediaQuery =
      /matchMedia\(\s*[`'"][^`'"]*dppx/.test(src) || /resolution:\s*/.test(src);
    const hasWindowResizeForDpr =
      /window\.addEventListener\(\s*['"]resize['"]/.test(src) ||
      /addEventListener\(\s*['"]resize['"][^)]*\)/.test(src) &&
        /devicePixelRatio/.test(src.split('ResizeObserver')[1] ?? '');

    // ADVERSARY EXPECTATION: at least one DPR-change path exists. FAILS today (none present).
    expect(
      hasDprMediaQuery || hasWindowResizeForDpr,
      'Renderer samples devicePixelRatio only inside resize() (driven by ResizeObserver). ' +
      'It installs no matchMedia("(resolution: Ndppx)") or window "resize" listener, so a ' +
      'DPR change (monitor move / browser zoom) leaves a stale backing store → blur. ' +
      'build prompt §Core #3 requires canvases stay DPR-aware.',
    ).toBe(true);
  });
});
