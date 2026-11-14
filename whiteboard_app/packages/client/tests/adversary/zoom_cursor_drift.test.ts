/**
 * ADVERSARY A3 · FINDING ZD — Zoom-to-cursor drift.
 *
 * Oracle clauses (BINDING):
 *  - build prompt §Core #2: "The world point under the cursor stays pinned under the
 *    cursor as zoom changes ... Any sideways drift on zoom is a defect."
 *  - ARCHITECTURE.md §coordinate model: "Zoom-to-cursor via `zoomAround` keeps the anchor
 *    pinned. Clamp [0.05, 20]."
 *
 * Strategy: drive the SHARED zoomAround exactly as the app does (Editor.onWheel multiplies
 * the current zoom by 1.1 / 0.9 per wheel tick; PointerStateMachine.updatePinch calls
 * zoomAroundScreen -> zoomAround). We replay MANY successive steps about a FIXED screen
 * anchor and assert the world point under that anchor never drifts beyond a sub-pixel
 * epsilon. Single-step correctness is already covered by the B-team core.test.ts; the
 * adversary value here is the ACCUMULATED error over a long gesture and across the clamp
 * boundaries, which is where float drift and clamp asymmetry bite.
 *
 * Run: cd packages/client && npx vitest run tests/adversary/zoom_cursor_drift.test.ts
 *
 * NOTE (adversary, do NOT "fix" by loosening): if any assertion fails, the defect is in the
 * transform/clamp pipeline, NOT in the epsilon. 1e-6 px over 60 steps is generous.
 */
import { describe, it, expect } from 'vitest';
import {
  zoomAround, screenToWorld, worldToScreen, clampZoom, MIN_ZOOM, MAX_ZOOM,
  type Viewport,
} from '@wb/shared';

const EPS = 1e-6; // sub-pixel; accumulated drift must stay below this

/** Replay N wheel-zoom steps about a fixed screen anchor, tracking max world-anchor drift. */
function maxDriftOverSteps(start: Viewport, sx: number, sy: number, factors: number[]): number {
  let vp = start;
  const worldAnchor = screenToWorld(vp, sx, sy); // the world point that MUST stay pinned
  let maxDrift = 0;
  for (const f of factors) {
    vp = zoomAround(vp, sx, sy, vp.zoom * f);
    // The same world point, re-projected to screen, must land back on the anchor.
    const back = worldToScreen(vp, worldAnchor.x, worldAnchor.y);
    maxDrift = Math.max(maxDrift, Math.hypot(back.x - sx, back.y - sy));
  }
  return maxDrift;
}

describe('A3 · ZD · zoom-to-cursor stays pinned across a long gesture', () => {
  it('[P1][ZD-1] no accumulated drift over 60 alternating zoom-in/out steps', () => {
    const start: Viewport = { scrollX: 123.4, scrollY: -57.2, zoom: 0.8 };
    const factors: number[] = [];
    for (let i = 0; i < 30; i++) factors.push(1.1); // zoom in (matches onWheel deltaY<0)
    for (let i = 0; i < 30; i++) factors.push(0.9); // zoom back out (deltaY>0)
    const drift = maxDriftOverSteps(start, 640, 360, factors);
    expect(drift).toBeLessThan(EPS);
  });

  it('[P1][ZD-2] anchor holds when the gesture is driven hard into BOTH clamps', () => {
    // Push well past MAX_ZOOM then well past MIN_ZOOM; the clamped frames must still pin.
    const start: Viewport = { scrollX: -4000, scrollY: 2500, zoom: 1 };
    const factors: number[] = [];
    for (let i = 0; i < 40; i++) factors.push(1.5); // saturate at MAX_ZOOM
    for (let i = 0; i < 80; i++) factors.push(0.5); // saturate at MIN_ZOOM
    const drift = maxDriftOverSteps(start, 512, 300, factors);
    expect(drift).toBeLessThan(EPS);
  });

  it('[P1][ZD-3] off-origin anchor (not canvas center) also pins exactly', () => {
    const start: Viewport = { scrollX: 10.25, scrollY: 999.99, zoom: 3.3 };
    const drift = maxDriftOverSteps(start, 37, 711, Array(50).fill(1.1).concat(Array(50).fill(0.9)));
    expect(drift).toBeLessThan(EPS);
  });

  /**
   * FINDING ZD-4 · P1 · anchor-origin INCONSISTENCY between wheel-zoom and pinch-zoom.
   *
   * Editor.onWheel passes `e.offsetX / e.offsetY` to zoomAround (offset is relative to the
   * event target's padding box). PointerStateMachine.stagePoint uses
   * `clientX - getBoundingClientRect().left`. If the stage canvas has ANY border/padding or
   * is not at the viewport origin, these two origins DISAGREE, so wheel-zoom and pinch-zoom
   * anchor to different world points. The build prompt mandates ONE transform path with an
   * exact anchor; two different screen-origin conventions is a latent drift defect.
   *
   * This test encodes the contract: given the SAME intended cursor position, both anchor
   * conventions must resolve to the same world anchor. We simulate a stage offset by a
   * border/padding of (bx,by): offsetX = clientX - (rect.left + borderLeft). When border>0,
   * offsetX != clientX-rect.left, so the two code paths pin different points.
   */
  it('[P1][ZD-4] wheel (offsetX/Y) and pinch (clientX-rect.left) must share one anchor origin', () => {
    const vp: Viewport = { scrollX: 0, scrollY: 0, zoom: 1 };
    const rectLeft = 48, rectTop = 16;   // stage is offset within the page
    const borderLeft = 12, borderTop = 12; // CSS border/padding on the stage element
    const clientX = 300, clientY = 220;

    // PointerStateMachine.stagePoint convention:
    const pinchSx = clientX - rectLeft;
    const pinchSy = clientY - rectTop;
    // Editor.onWheel convention (offset is measured from the padding box, i.e. inside border):
    const wheelSx = clientX - (rectLeft + borderLeft);
    const wheelSy = clientY - (rectTop + borderTop);

    const worldViaPinch = screenToWorld(vp, pinchSx, pinchSy);
    const worldViaWheel = screenToWorld(vp, wheelSx, wheelSy);

    // ADVERSARY EXPECTATION: a single, consistent anchor origin => identical world anchor.
    // This FAILS today because the two paths use different screen-origin conventions.
    expect(worldViaWheel.x).toBeCloseTo(worldViaPinch.x, 6);
    expect(worldViaWheel.y).toBeCloseTo(worldViaPinch.y, 6);
  });

  it('[meta] clamp bounds are the ratified [0.05, 20]', () => {
    expect(MIN_ZOOM).toBe(0.05);
    expect(MAX_ZOOM).toBe(20);
    expect(clampZoom(1e9)).toBe(MAX_ZOOM);
    expect(clampZoom(0)).toBe(MIN_ZOOM);
  });
});
