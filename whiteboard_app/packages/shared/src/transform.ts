import type { Viewport, Shape, Port } from './types.js';
import type { Bounds } from './spatialIndex.js';

export interface Point { x: number; y: number; }

/** The ONE coordinate pair. Route ALL render, hit-test, snap, selection math through these. */
export function worldToScreen(vp: Viewport, x: number, y: number): Point {
  return { x: (x - vp.scrollX) * vp.zoom, y: (y - vp.scrollY) * vp.zoom };
}
export function screenToWorld(vp: Viewport, x: number, y: number): Point {
  return { x: x / vp.zoom + vp.scrollX, y: y / vp.zoom + vp.scrollY };
}

export const MIN_ZOOM = 0.05, MAX_ZOOM = 20;
export const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

/** Zoom about a screen anchor so the world point under the cursor stays pinned. */
export function zoomAround(vp: Viewport, screenX: number, screenY: number, nextZoom: number): Viewport {
  const zoom = clampZoom(nextZoom);
  const anchor = screenToWorld(vp, screenX, screenY);
  return { zoom, scrollX: anchor.x - screenX / zoom, scrollY: anchor.y - screenY / zoom };
}

/**
 * Axis-aligned world bounds of a shape, accounting for rotation about its center.
 * Single source of truth for culling, hit-testing, marquee selection, and export
 * framing so every consumer agrees on a shape's extent.
 */
export function shapeBounds(s: Shape): Bounds {
  const { x, y, width, height, rotation } = s;
  if (!rotation) return { x0: x, y0: y, x1: x + width, y1: y + height };
  const cx = x + width / 2, cy = y + height / 2;
  const rad = rotation * Math.PI / 180; // Decision #3: rotation is in DEGREES; convert for trig
  const cos = Math.abs(Math.cos(rad)), sin = Math.abs(Math.sin(rad));
  const hw = (width * cos + height * sin) / 2;
  const hh = (width * sin + height * cos) / 2;
  return { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh };
}

/** True if a world point is inside a shape's (unrotated) box. Rotation-aware hit-testing
 *  can refine this, but the AABB is the shared coarse test. */
export function pointInShape(s: Shape, px: number, py: number): boolean {
  return px >= s.x && px <= s.x + s.width && py >= s.y && py <= s.y + s.height;
}

/**
 * World position of a cardinal/center port on a shape, accounting for rotation about
 * its center (CR-1). Shared by connector binding + re-routing. Rotation is in DEGREES
 * (ratified Decision #3). NON-BREAKING: when rotation is 0/undefined the result is
 * byte-identical to the previous rotation-agnostic behavior (early return below).
 */
export function portPoint(s: Shape, port: Port): Point {
  const { x, y, width: w, height: h } = s;
  let base: Point;
  switch (port) {
    case 'N': base = { x: x + w / 2, y }; break;
    case 'S': base = { x: x + w / 2, y: y + h }; break;
    case 'E': base = { x: x + w, y: y + h / 2 }; break;
    case 'W': base = { x, y: y + h / 2 }; break;
    case 'C': default: base = { x: x + w / 2, y: y + h / 2 }; break;
  }
  if (!s.rotation) return base; // unrotated: identical to prior behavior
  const cx = x + w / 2, cy = y + h / 2;
  const rad = s.rotation * Math.PI / 180; // Decision #3: DEGREES
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const dx = base.x - cx, dy = base.y - cy;
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

/** All ports in a stable order — handy for rendering snap handles. */
export const PORTS: readonly Port[] = ['N', 'E', 'S', 'W', 'C'];

function normalizeFractions(raw: number[] | undefined, count: number): number[] {
  if (!raw || raw.length !== count) return Array(count).fill(1 / count);
  const sum = raw.reduce((a, b) => a + (b > 0 ? b : 0), 0);
  if (sum <= 0) return Array(count).fill(1 / count);
  return raw.map((v) => (v > 0 ? v / sum : 1 / count));
}

/**
 * Compute world-space grid line positions and normalized fractions for a table shape.
 * `xs` has length `cols + 1` (from `s.x` to `s.x + s.width`), `ys` has length `rows + 1`.
 */
export function tableGrid(s: Shape): {
  rows: number;
  cols: number;
  colFracs: number[];
  rowFracs: number[];
  xs: number[];
  ys: number[];
} {
  const rows = s.cells?.length || 1;
  const cols = s.cells?.[0]?.length || 1;
  const colFracs = normalizeFractions(s.colWidths, cols);
  const rowFracs = normalizeFractions(s.rowHeights, rows);
  const xs = [s.x];
  for (let c = 0; c < cols; c++) xs.push(xs[c] + colFracs[c] * s.width);
  const ys = [s.y];
  for (let r = 0; r < rows; r++) ys.push(ys[r] + rowFracs[r] * s.height);
  return { rows, cols, colFracs, rowFracs, xs, ys };
}
