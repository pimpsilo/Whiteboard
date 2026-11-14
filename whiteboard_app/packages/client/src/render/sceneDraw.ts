import {
  shapeBounds, portPoint,
  type Shape, type Style, type Bounds, type Port, type ConnectorEnd,
} from '@wb/shared';
import { drawLibraryShapeCanvas } from './libraryCanvas';

/**
 * Dependency-free, viewport-free canvas drawing of the shape model in WORLD coordinates.
 *
 * This is the drawing core shared by the on-screen Renderer's concept and the offscreen PNG
 * exporter: the caller programs the context's affine transform (world->device) once, then calls
 * {@link drawShapeToCtx} per shape. Keeping it free of `Editor`/DOM host lets the exporter render
 * to an OffscreenCanvas / detached <canvas> at any resolution without a live editor.
 *
 * NOTE: this intentionally mirrors `core/Renderer.ts`'s per-shape drawing so exports look identical
 * to the screen. It is a deliberate, documented duplication (Renderer couples to the live Editor +
 * two DOM canvases); see B7_REPORT.md "integration gaps" for the suggested future refactor where
 * Renderer delegates to this module.
 */

/** Resolve an assetId to an already-decoded image for drawImage (exporter preloads these). */
export type ImageResolver = (assetId: string) => CanvasImageSource | undefined;
/** Resolve a shapeId to its Shape (for connector endpoint binding). */
export type ShapeResolver = (id: string) => Shape | undefined;

export interface DrawDeps {
  getImage?: ImageResolver;
  getShape?: ShapeResolver;
}

function clamp01(n: number) { return Math.max(0, Math.min(1, n)); }
function fontOf(st: Style) {
  return `${st.italic ? 'italic ' : ''}${st.bold ? '700 ' : '400 '}${st.fontSize}px ${st.fontFamily}`;
}
function applyDash(ctx: CanvasRenderingContext2D, st: Style) {
  const w = st.strokeWidth > 0 ? st.strokeWidth : 1;
  if (st.strokeStyle === 'dashed') ctx.setLineDash([w * 4, w * 3]);
  else if (st.strokeStyle === 'dotted') ctx.setLineDash([w, w * 2]);
  else ctx.setLineDash([]);
}
function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const hard = text.split('\n');
  if (!maxW) return hard;
  const out: string[] = [];
  for (const para of hard) {
    const words = para.split(/\s+/);
    let line = '';
    for (const w of words) {
      const probe = line ? line + ' ' + w : w;
      if (ctx.measureText(probe).width > maxW && line) { out.push(line); line = w; }
      else line = probe;
    }
    out.push(line);
  }
  return out;
}

// ------------------------------------------------------------------ primitives
function pathRect(ctx: CanvasRenderingContext2D, s: Shape) {
  const r = Math.max(0, Math.min(s.style.radius ?? 0, Math.min(s.width, s.height) / 2));
  ctx.beginPath();
  if (r > 0) roundRectPath(ctx, s.x, s.y, s.width, s.height, r);
  else ctx.rect(s.x, s.y, s.width, s.height);
}
function pathEllipse(ctx: CanvasRenderingContext2D, s: Shape) {
  ctx.beginPath();
  ctx.ellipse(s.x + s.width / 2, s.y + s.height / 2, Math.abs(s.width / 2), Math.abs(s.height / 2), 0, 0, Math.PI * 2);
}
function pathDiamond(ctx: CanvasRenderingContext2D, s: Shape) {
  const mx = s.x + s.width / 2, my = s.y + s.height / 2;
  ctx.beginPath();
  ctx.moveTo(mx, s.y); ctx.lineTo(s.x + s.width, my); ctx.lineTo(mx, s.y + s.height); ctx.lineTo(s.x, my); ctx.closePath();
}
function pathTriangle(ctx: CanvasRenderingContext2D, s: Shape) {
  ctx.beginPath();
  ctx.moveTo(s.x + s.width / 2, s.y); ctx.lineTo(s.x + s.width, s.y + s.height); ctx.lineTo(s.x, s.y + s.height); ctx.closePath();
}
function pathParallelogram(ctx: CanvasRenderingContext2D, s: Shape) {
  const k = s.width * 0.22;
  ctx.beginPath();
  ctx.moveTo(s.x + k, s.y); ctx.lineTo(s.x + s.width, s.y);
  ctx.lineTo(s.x + s.width - k, s.y + s.height); ctx.lineTo(s.x, s.y + s.height); ctx.closePath();
}
function fillStroke(ctx: CanvasRenderingContext2D, s: Shape) {
  const st = s.style;
  if (st.fill && st.fill !== 'none') { ctx.fillStyle = st.fill; ctx.fill(); }
  if (st.strokeWidth > 0 && st.stroke && st.stroke !== 'none') {
    ctx.lineWidth = st.strokeWidth;
    applyDash(ctx, st);
    ctx.strokeStyle = st.stroke; ctx.stroke();
    ctx.setLineDash([]);
  }
}
function arrowHead(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color: string, lw: number) {
  const ang = Math.atan2(y1 - y0, x1 - x0);
  const len = Math.max(8, lw * 4);
  const a = Math.PI / 7;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - len * Math.cos(ang - a), y1 - len * Math.sin(ang - a));
  ctx.lineTo(x1 - len * Math.cos(ang + a), y1 - len * Math.sin(ang + a));
  ctx.closePath(); ctx.fill();
}

// ------------------------------------------------------------------ text
function drawLabelText(ctx: CanvasRenderingContext2D, s: Shape, text: string, pad: number) {
  const st = s.style;
  ctx.fillStyle = st.textColor;
  ctx.font = fontOf(st);
  ctx.textBaseline = 'middle';
  ctx.textAlign = st.align;
  const maxW = Math.max(0, s.width - pad * 2);
  const lines = wrapText(ctx, text, maxW);
  const lh = st.fontSize * 1.25;
  const total = lines.length * lh;
  let y = s.y + s.height / 2 - total / 2 + lh / 2;
  const x = st.align === 'left' ? s.x + pad : st.align === 'right' ? s.x + s.width - pad : s.x + s.width / 2;
  for (const ln of lines) { ctx.fillText(ln, x, y, maxW || undefined); y += lh; }
}
function drawLabel(ctx: CanvasRenderingContext2D, s: Shape, pad = 6) {
  if (s.text) drawLabelText(ctx, s, s.text, pad);
}

// ------------------------------------------------------------------ complex types
function drawLine(ctx: CanvasRenderingContext2D, s: Shape, arrow: boolean) {
  const st = s.style;
  const x0 = s.x, y0 = s.y, x1 = s.x + s.width, y1 = s.y + s.height;
  ctx.lineWidth = st.strokeWidth > 0 ? st.strokeWidth : 1.5;
  ctx.strokeStyle = (st.stroke && st.stroke !== 'none') ? st.stroke : st.textColor;
  applyDash(ctx, st);
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
  ctx.setLineDash([]);
  if (arrow) arrowHead(ctx, x0, y0, x1, y1, ctx.strokeStyle as string, ctx.lineWidth);
}

function drawSticky(ctx: CanvasRenderingContext2D, s: Shape) {
  const st = s.style;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.18)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 2;
  ctx.fillStyle = st.fill || '#fff6b8';
  ctx.beginPath(); ctx.rect(s.x, s.y, s.width, s.height); ctx.fill();
  ctx.restore();
  if (st.strokeWidth > 0 && st.stroke && st.stroke !== 'none') {
    ctx.lineWidth = st.strokeWidth; applyDash(ctx, st); ctx.strokeStyle = st.stroke;
    ctx.strokeRect(s.x, s.y, s.width, s.height); ctx.setLineDash([]);
  }
  drawLabel(ctx, s, 8);
}

function drawTextBlock(ctx: CanvasRenderingContext2D, s: Shape) {
  if (s.style.strokeWidth > 0 && s.style.stroke && s.style.stroke !== 'none') {
    ctx.lineWidth = s.style.strokeWidth; applyDash(ctx, s.style); ctx.strokeStyle = s.style.stroke;
    ctx.strokeRect(s.x, s.y, s.width, s.height); ctx.setLineDash([]);
  }
  drawLabel(ctx, s, 4);
}

function drawFrame(ctx: CanvasRenderingContext2D, s: Shape) {
  const st = s.style;
  ctx.fillStyle = st.fill || 'rgba(255,255,255,0.35)';
  ctx.fillRect(s.x, s.y, s.width, s.height);
  ctx.lineWidth = st.strokeWidth > 0 ? st.strokeWidth : 1.5;
  ctx.strokeStyle = st.stroke && st.stroke !== 'none' ? st.stroke : '#8993a4';
  applyDash(ctx, st);
  ctx.strokeRect(s.x, s.y, s.width, s.height);
  ctx.setLineDash([]);
  const title = s.name || s.text || 'Frame';
  const fh = Math.max(12, Math.min(18, s.height * 0.04 + 12));
  ctx.font = `600 ${fh}px Inter, sans-serif`;
  ctx.textBaseline = 'bottom'; ctx.textAlign = 'left';
  ctx.fillStyle = '#5e6c84';
  ctx.fillText(title, s.x + 2, s.y - 3);
}

function drawImage(ctx: CanvasRenderingContext2D, s: Shape, deps: DrawDeps) {
  const img = s.assetId && deps.getImage ? deps.getImage(s.assetId) : undefined;
  if (img) {
    try { ctx.drawImage(img, s.x, s.y, s.width, s.height); return; } catch { /* placeholder */ }
  }
  ctx.fillStyle = '#eef1f5'; ctx.fillRect(s.x, s.y, s.width, s.height);
  ctx.strokeStyle = '#c1c7d0'; ctx.lineWidth = 1; ctx.strokeRect(s.x, s.y, s.width, s.height);
  ctx.fillStyle = '#97a0af';
  ctx.font = `12px Inter, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('image', s.x + s.width / 2, s.y + s.height / 2);
}

function drawTable(ctx: CanvasRenderingContext2D, s: Shape) {
  const st = s.style;
  ctx.fillStyle = st.fill || '#ffffff'; ctx.fillRect(s.x, s.y, s.width, s.height);
  const rows = s.cells?.length || 1;
  const cols = s.cells?.[0]?.length || 1;
  const cw = s.width / cols, rh = s.height / rows;
  ctx.strokeStyle = st.stroke && st.stroke !== 'none' ? st.stroke : '#c1c7d0';
  ctx.lineWidth = st.strokeWidth > 0 ? st.strokeWidth : 1;
  ctx.beginPath();
  for (let c = 0; c <= cols; c++) { ctx.moveTo(s.x + c * cw, s.y); ctx.lineTo(s.x + c * cw, s.y + s.height); }
  for (let r = 0; r <= rows; r++) { ctx.moveTo(s.x, s.y + r * rh); ctx.lineTo(s.x + s.width, s.y + r * rh); }
  ctx.stroke();
  ctx.fillStyle = st.textColor; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.font = fontOf(st);
  if (s.cells) for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const txt = s.cells[r]?.[c]; if (txt) ctx.fillText(txt, s.x + c * cw + 4, s.y + r * rh + rh / 2, cw - 8);
  }
}

function resolveEnd(e: ConnectorEnd | undefined, deps: DrawDeps): { x: number; y: number } | null {
  if (!e) return null;
  if (e.shapeId && deps.getShape) {
    const t = deps.getShape(e.shapeId);
    if (t) return portPoint(t, (e.port ?? 'C') as Port);
  }
  if (e.x != null && e.y != null) return { x: e.x, y: e.y };
  return null;
}

function drawConnector(ctx: CanvasRenderingContext2D, s: Shape, deps: DrawDeps) {
  const a = resolveEnd(s.from, deps); const b = resolveEnd(s.to, deps);
  if (!a || !b) return;
  const st = s.style;
  ctx.lineWidth = st.strokeWidth > 0 ? st.strokeWidth : 1.5;
  ctx.strokeStyle = st.stroke && st.stroke !== 'none' ? st.stroke : '#5e6c84';
  applyDash(ctx, st);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  if (s.routing === 'elbow') {
    const mx = (a.x + b.x) / 2;
    ctx.lineTo(mx, a.y); ctx.lineTo(mx, b.y); ctx.lineTo(b.x, b.y);
  } else if (s.routing === 'curved') {
    const mx = (a.x + b.x) / 2;
    ctx.bezierCurveTo(mx, a.y, mx, b.y, b.x, b.y);
  } else {
    ctx.lineTo(b.x, b.y);
  }
  ctx.stroke();
  ctx.setLineDash([]);
  arrowHead(ctx, a.x, a.y, b.x, b.y, ctx.strokeStyle as string, ctx.lineWidth);
  const label = s.label || s.text;
  if (label) {
    ctx.fillStyle = st.textColor; ctx.font = fontOf(st);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, (a.x + b.x) / 2, (a.y + b.y) / 2);
  }
}

function drawCylinder(ctx: CanvasRenderingContext2D, s: Shape) {
  const st = s.style, ry = Math.min(s.height * 0.14, 18);
  ctx.fillStyle = st.fill; ctx.strokeStyle = st.stroke; ctx.lineWidth = st.strokeWidth > 0 ? st.strokeWidth : 1.5;
  applyDash(ctx, st);
  ctx.beginPath();
  ctx.moveTo(s.x, s.y + ry);
  ctx.bezierCurveTo(s.x, s.y - ry * 0.5, s.x + s.width, s.y - ry * 0.5, s.x + s.width, s.y + ry);
  ctx.lineTo(s.x + s.width, s.y + s.height - ry);
  ctx.bezierCurveTo(s.x + s.width, s.y + s.height + ry * 0.5, s.x, s.y + s.height + ry * 0.5, s.x, s.y + s.height - ry);
  ctx.closePath();
  if (st.fill && st.fill !== 'none') ctx.fill();
  if (st.strokeWidth > 0) ctx.stroke();
  ctx.beginPath(); ctx.ellipse(s.x + s.width / 2, s.y + ry, s.width / 2, ry, 0, 0, Math.PI * 2);
  if (st.strokeWidth > 0) ctx.stroke();
  ctx.setLineDash([]);
}

function drawLibraryShape(ctx: CanvasRenderingContext2D, s: Shape) {
  drawLibraryShapeCanvas(ctx, s, drawLabelText);
}

/**
 * Draw a single shape in WORLD coordinates into an already-transformed context.
 * `deps.getImage` supplies decoded images for image shapes; `deps.getShape` resolves connector ends.
 */
export function drawShapeToCtx(ctx: CanvasRenderingContext2D, s: Shape, deps: DrawDeps = {}) {
  ctx.save();
  ctx.globalAlpha = clamp01(s.style.opacity);
  // Rotation is DEGREES in the model (Decision 3); convert to radians only here, about center.
  if (s.rotation) {
    const cx = s.x + s.width / 2, cy = s.y + s.height / 2;
    ctx.translate(cx, cy); ctx.rotate((s.rotation * Math.PI) / 180); ctx.translate(-cx, -cy);
  }
  switch (s.type) {
    case 'rect': pathRect(ctx, s); fillStroke(ctx, s); drawLabel(ctx, s); break;
    case 'ellipse': pathEllipse(ctx, s); fillStroke(ctx, s); drawLabel(ctx, s); break;
    case 'diamond': pathDiamond(ctx, s); fillStroke(ctx, s); drawLabel(ctx, s); break;
    case 'triangle': pathTriangle(ctx, s); fillStroke(ctx, s); drawLabel(ctx, s); break;
    case 'line': drawLine(ctx, s, false); break;
    case 'arrow': drawLine(ctx, s, true); break;
    case 'sticky': drawSticky(ctx, s); break;
    case 'text': drawTextBlock(ctx, s); break;
    case 'frame': drawFrame(ctx, s); break;
    case 'image': drawImage(ctx, s, deps); break;
    case 'table': drawTable(ctx, s); break;
    case 'connector': drawConnector(ctx, s, deps); break;
    case 'shape': drawLibraryShape(ctx, s); break;
    case 'group': /* groups are logical; children render themselves */ break;
    default: pathRect(ctx, s); fillStroke(ctx, s); drawLabel(ctx, s); break;
  }
  ctx.restore();
}

/** Union world bounds of a set of shapes (null when empty). Uses the shared rotation-aware AABB. */
export function unionBounds(shapes: Shape[]): Bounds | null {
  let b: Bounds | null = null;
  for (const s of shapes) {
    const sb = shapeBounds(s);
    if (!b) b = { ...sb };
    else { b.x0 = Math.min(b.x0, sb.x0); b.y0 = Math.min(b.y0, sb.y0); b.x1 = Math.max(b.x1, sb.x1); b.y1 = Math.max(b.y1, sb.y1); }
  }
  return b;
}
