import {
  shapeBounds, portPoint, findLibraryItem, tableGrid,
  type Shape, type Style, type Bounds, type Port, type ConnectorEnd,
} from '@wb/shared';
import { unionBounds } from './sceneDraw.js';
import { assetUrl } from '../core/assets.js';
import { shapeGeometry } from './shapeSvg.js';

/**
 * SVG export: a serializer over the shape model. Produces a STANDALONE, self-contained .svg
 * (one <svg> document, one SVG element group per shape). Vector shapes stay vector; images are
 * embedded as base64 data URIs (fetched from the on-host asset server) so the file is portable
 * with zero external references — consistent with the IP / zero-egress constraint.
 */

function esc(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function dashArray(st: Style): string {
  const w = st.strokeWidth > 0 ? st.strokeWidth : 1;
  if (st.strokeStyle === 'dashed') return `${w * 4} ${w * 3}`;
  if (st.strokeStyle === 'dotted') return `${w} ${w * 2}`;
  return '';
}

/** Common fill/stroke attributes (strokeWidth 0 => no stroke). */
function paintAttrs(st: Style, opts: { forceStroke?: string } = {}): string {
  const fill = st.fill && st.fill !== 'none' ? esc(st.fill) : 'none';
  let out = `fill="${fill}"`;
  const strokeOn = st.strokeWidth > 0 && st.stroke && st.stroke !== 'none';
  if (strokeOn || opts.forceStroke) {
    const color = strokeOn ? st.stroke : opts.forceStroke!;
    const w = st.strokeWidth > 0 ? st.strokeWidth : 1.5;
    const da = dashArray(st);
    out += ` stroke="${esc(color)}" stroke-width="${w}"${da ? ` stroke-dasharray="${da}"` : ''} stroke-linejoin="round"`;
  }
  return out;
}

function fontStyle(st: Style): string {
  return (
    `font-family="${esc(st.fontFamily)}" font-size="${st.fontSize}"` +
    `${st.bold ? ' font-weight="700"' : ''}${st.italic ? ' font-style="italic"' : ''}` +
    ` fill="${esc(st.textColor)}"`
  );
}

/** Wrap text on hard newlines only (SVG has no auto-wrap); multi-line via <tspan>. */
function textElement(s: Shape, text: string, pad: number): string {
  const st = s.style;
  const anchor = st.align === 'left' ? 'start' : st.align === 'right' ? 'end' : 'middle';
  const x = st.align === 'left' ? s.x + pad : st.align === 'right' ? s.x + s.width - pad : s.x + s.width / 2;
  const lines = text.split('\n');
  const lh = st.fontSize * 1.25;
  const total = lines.length * lh;
  const startY = s.y + s.height / 2 - total / 2 + lh * 0.8;
  const tspans = lines
    .map((ln, i) => `<tspan x="${x}" y="${startY + i * lh}">${esc(ln)}</tspan>`)
    .join('');
  return `<text text-anchor="${anchor}" ${fontStyle(st)}>${tspans}</text>`;
}

function roundRectPath(x: number, y: number, w: number, h: number, r: number): string {
  return (
    `M${x + r},${y} H${x + w - r} A${r},${r} 0 0 1 ${x + w},${y + r} ` +
    `V${y + h - r} A${r},${r} 0 0 1 ${x + w - r},${y + h} ` +
    `H${x + r} A${r},${r} 0 0 1 ${x},${y + h - r} ` +
    `V${y + r} A${r},${r} 0 0 1 ${x + r},${y} Z`
  );
}

function rectEl(s: Shape): string {
  const st = s.style;
  const r = Math.max(0, Math.min(st.radius ?? 0, Math.min(s.width, s.height) / 2));
  if (r > 0) return `<path d="${roundRectPath(s.x, s.y, s.width, s.height, r)}" ${paintAttrs(st)} />`;
  return `<rect x="${s.x}" y="${s.y}" width="${s.width}" height="${s.height}" ${paintAttrs(st)} />`;
}
function ellipseEl(s: Shape): string {
  return `<ellipse cx="${s.x + s.width / 2}" cy="${s.y + s.height / 2}" rx="${Math.abs(s.width / 2)}" ry="${Math.abs(s.height / 2)}" ${paintAttrs(s.style)} />`;
}
function diamondEl(s: Shape): string {
  const mx = s.x + s.width / 2, my = s.y + s.height / 2;
  return `<polygon points="${mx},${s.y} ${s.x + s.width},${my} ${mx},${s.y + s.height} ${s.x},${my}" ${paintAttrs(s.style)} />`;
}
function triangleEl(s: Shape): string {
  return `<polygon points="${s.x + s.width / 2},${s.y} ${s.x + s.width},${s.y + s.height} ${s.x},${s.y + s.height}" ${paintAttrs(s.style)} />`;
}
function parallelogramEl(s: Shape): string {
  const k = s.width * 0.22;
  return `<polygon points="${s.x + k},${s.y} ${s.x + s.width},${s.y} ${s.x + s.width - k},${s.y + s.height} ${s.x},${s.y + s.height}" ${paintAttrs(s.style)} />`;
}

function lineEl(s: Shape, arrow: boolean, markerId: string): string {
  const st = s.style;
  const x0 = s.x, y0 = s.y, x1 = s.x + s.width, y1 = s.y + s.height;
  const color = st.stroke && st.stroke !== 'none' ? st.stroke : st.textColor;
  const w = st.strokeWidth > 0 ? st.strokeWidth : 1.5;
  const da = dashArray(st);
  const marker = arrow ? ` marker-end="url(#${markerId})"` : '';
  return `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="${esc(color)}" stroke-width="${w}"${da ? ` stroke-dasharray="${da}"` : ''}${marker} />`;
}

function cylinderEl(s: Shape): string {
  const st = s.style, ry = Math.min(s.height * 0.14, 18);
  const body =
    `M${s.x},${s.y + ry} C${s.x},${s.y - ry * 0.5} ${s.x + s.width},${s.y - ry * 0.5} ${s.x + s.width},${s.y + ry} ` +
    `L${s.x + s.width},${s.y + s.height - ry} ` +
    `C${s.x + s.width},${s.y + s.height + ry * 0.5} ${s.x},${s.y + s.height + ry * 0.5} ${s.x},${s.y + s.height - ry} Z`;
  const top = `M${s.x},${s.y + ry} A${s.width / 2},${ry} 0 0 1 ${s.x + s.width},${s.y + ry}`;
  return `<path d="${body}" ${paintAttrs(st)} /><path d="${top}" fill="none" ${paintAttrs({ ...st, fill: 'none' })} />`;
}

function libraryShapeEl(s: Shape): string {
  const kind = s.kind || '';
  if (kind === 'custom_svg' && typeof s.meta?.svg === 'string') {
    const raw = s.meta.svg
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    return `<svg x="${s.x}" y="${s.y}" width="${s.width}" height="${s.height}" overflow="visible">${raw}</svg>`;
  }
  switch (kind) {
    case 'ellipse': case 'circle': case 'net_cloud': return ellipseEl(s);
    case 'diamond': return diamondEl(s);
    case 'triangle': case 'vsm_inventory': return triangleEl(s);
    case 'parallelogram': return parallelogramEl(s);
    case 'db_cylinder': return cylinderEl(s);
    case 'roundrect': return rectEl({ ...s, style: { ...s.style, radius: Math.max(10, s.style.radius ?? 10) } });
    case 'rect': return rectEl(s);
    default: {
      const inner = shapeGeometry(kind, {
        width: s.width,
        height: s.height,
        fill: s.style.fill || '#ffffff',
        stroke: s.style.stroke || '#334155',
        strokeWidth: s.style.strokeWidth ?? 1.5,
        strokeStyle: s.style.strokeStyle ?? 'solid',
        radius: s.style.radius,
      });
      return `<svg x="${s.x}" y="${s.y}" width="${s.width}" height="${s.height}" overflow="visible">${inner}</svg>`;
    }
  }
}

function connectorEl(s: Shape, byId: Map<string, Shape>, markerId: string): string {
  const resolve = (e?: ConnectorEnd): { x: number; y: number } | null => {
    if (!e) return null;
    if (e.shapeId) { const t = byId.get(e.shapeId); if (t) return portPoint(t, (e.port ?? 'C') as Port); }
    if (e.x != null && e.y != null) return { x: e.x, y: e.y };
    return null;
  };
  const a = resolve(s.from), b = resolve(s.to);
  if (!a || !b) return '';
  const st = s.style;
  const color = st.stroke && st.stroke !== 'none' ? st.stroke : '#5e6c84';
  const w = st.strokeWidth > 0 ? st.strokeWidth : 1.5;
  const da = dashArray(st);
  let d: string;
  if (s.routing === 'elbow') { const mx = (a.x + b.x) / 2; d = `M${a.x},${a.y} L${mx},${a.y} L${mx},${b.y} L${b.x},${b.y}`; }
  else if (s.routing === 'curved') { const mx = (a.x + b.x) / 2; d = `M${a.x},${a.y} C${mx},${a.y} ${mx},${b.y} ${b.x},${b.y}`; }
  else d = `M${a.x},${a.y} L${b.x},${b.y}`;
  let out = `<path d="${d}" fill="none" stroke="${esc(color)}" stroke-width="${w}"${da ? ` stroke-dasharray="${da}"` : ''} marker-end="url(#${markerId})" />`;
  const label = s.label || s.text;
  if (label) {
    out += `<text x="${(a.x + b.x) / 2}" y="${(a.y + b.y) / 2}" text-anchor="middle" dominant-baseline="middle" ${fontStyle(st)}>${esc(label)}</text>`;
  }
  return out;
}

/** The inner SVG markup for one shape (without the rotation/opacity wrapper). */
function shapeInner(s: Shape, byId: Map<string, Shape>, assetData: Map<string, string>, arrowMarkerId: string): string {
  switch (s.type) {
    case 'rect': return rectEl(s) + (s.text ? textElement(s, s.text, 6) : '');
    case 'ellipse': return ellipseEl(s) + (s.text ? textElement(s, s.text, 6) : '');
    case 'diamond': return diamondEl(s) + (s.text ? textElement(s, s.text, 6) : '');
    case 'triangle': return triangleEl(s) + (s.text ? textElement(s, s.text, 6) : '');
    case 'line': return lineEl(s, false, arrowMarkerId);
    case 'arrow': return lineEl(s, true, arrowMarkerId);
    case 'sticky': {
      const st = s.style;
      return (
        `<rect x="${s.x}" y="${s.y}" width="${s.width}" height="${s.height}" fill="${esc(st.fill || '#fff6b8')}" ${st.strokeWidth > 0 ? paintAttrs(st) : ''} />` +
        (s.text ? textElement(s, s.text, 8) : '')
      );
    }
    case 'text': return (s.text ? textElement(s, s.text, 4) : '');
    case 'frame': {
      const st = s.style;
      const title = s.name || s.text || 'Frame';
      const fh = Math.max(12, Math.min(18, s.height * 0.04 + 12));
      return (
        `<rect x="${s.x}" y="${s.y}" width="${s.width}" height="${s.height}" fill="${esc(st.fill || 'rgba(255,255,255,0.35)')}" stroke="${esc(st.stroke && st.stroke !== 'none' ? st.stroke : '#8993a4')}" stroke-width="${st.strokeWidth > 0 ? st.strokeWidth : 1.5}"${dashArray(st) ? ` stroke-dasharray="${dashArray(st)}"` : ''} />` +
        `<text x="${s.x + 2}" y="${s.y - 3}" font-family="Inter, sans-serif" font-size="${fh}" font-weight="600" fill="#5e6c84">${esc(title)}</text>`
      );
    }
    case 'image': {
      const href = s.assetId ? assetData.get(s.assetId) : undefined;
      if (href) return `<image x="${s.x}" y="${s.y}" width="${s.width}" height="${s.height}" preserveAspectRatio="none" href="${href}" xlink:href="${href}" />`;
      return `<rect x="${s.x}" y="${s.y}" width="${s.width}" height="${s.height}" fill="#eef1f5" stroke="#c1c7d0" /><text x="${s.x + s.width / 2}" y="${s.y + s.height / 2}" text-anchor="middle" dominant-baseline="middle" font-family="Inter, sans-serif" font-size="12" fill="#97a0af">image</text>`;
    }
    case 'table': {
      const st = s.style;
      const { rows, cols, xs, ys } = tableGrid(s);
      let out = `<rect x="${s.x}" y="${s.y}" width="${s.width}" height="${s.height}" fill="${esc(st.fill || '#ffffff')}" />`;
      const line = esc(st.stroke && st.stroke !== 'none' ? st.stroke : '#c1c7d0');
      const lw = st.strokeWidth > 0 ? st.strokeWidth : 1;
      for (let c = 0; c <= cols; c++) out += `<line x1="${xs[c]}" y1="${s.y}" x2="${xs[c]}" y2="${s.y + s.height}" stroke="${line}" stroke-width="${lw}" />`;
      for (let r = 0; r <= rows; r++) out += `<line x1="${s.x}" y1="${ys[r]}" x2="${s.x + s.width}" y2="${ys[r]}" stroke="${line}" stroke-width="${lw}" />`;
      if (s.cells) for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const txt = s.cells[r]?.[c];
        const rh = ys[r + 1] - ys[r];
        if (txt) out += `<text x="${xs[c] + 4}" y="${ys[r] + rh / 2}" dominant-baseline="middle" ${fontStyle(st)}>${esc(txt)}</text>`;
      }
      return out;
    }
    case 'connector': return connectorEl(s, byId, arrowMarkerId);
    case 'shape': {
      const inner = libraryShapeEl(s);
      const label = s.text ?? findLibraryItem(s.kind || '')?.label;
      return inner + (label ? textElement(s, label, 6) : '');
    }
    case 'group': return '';
    default: return rectEl(s) + (s.text ? textElement(s, s.text, 6) : '');
  }
}

/** Wrap a shape's markup with rotation (degrees, about center) + opacity when needed. */
function wrapShape(s: Shape, inner: string): string {
  if (!inner) return '';
  const attrs: string[] = [];
  if (s.rotation) {
    const cx = s.x + s.width / 2, cy = s.y + s.height / 2;
    attrs.push(`transform="rotate(${s.rotation} ${cx} ${cy})"`);
  }
  if (s.style.opacity != null && s.style.opacity < 1) attrs.push(`opacity="${s.style.opacity}"`);
  if (!attrs.length) return `<g>${inner}</g>`;
  return `<g ${attrs.join(' ')}>${inner}</g>`;
}

export interface SvgExportOptions {
  padding?: number;        // world units, default 16
  background?: string;     // optional backdrop color
  boardId?: string;        // to resolve + embed image assets as data URIs
  /** Pre-fetched asset data URIs keyed by assetId (skips network fetch when provided). */
  assetData?: Map<string, string>;
}

/** Fetch an on-host asset and return a base64 data URI (embeds bytes, no external ref). */
async function fetchAssetDataUri(boardId: string, assetId: string): Promise<string | undefined> {
  try {
    const res = await fetch(assetUrl(boardId, assetId));
    if (!res.ok) return undefined;
    const buf = new Uint8Array(await res.arrayBuffer());
    const mime = res.headers.get('Content-Type') || 'image/png';
    let bin = '';
    for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
    const b64 = btoa(bin);
    return `data:${mime};base64,${b64}`;
  } catch {
    return undefined;
  }
}

/**
 * Serialize shapes to a standalone SVG string.
 * `connectorContext` resolves connector endpoints against shapes outside the export set.
 */
export async function serializeShapesToSvg(
  shapes: Shape[],
  opts: SvgExportOptions = {},
  connectorContext?: Shape[],
): Promise<string> {
  const padding = opts.padding ?? 16;
  const bounds: Bounds = unionBounds(shapes) ?? { x0: 0, y0: 0, x1: 1, y1: 1 };
  const minX = bounds.x0 - padding, minY = bounds.y0 - padding;
  const w = Math.max(1, bounds.x1 - bounds.x0 + padding * 2);
  const h = Math.max(1, bounds.y1 - bounds.y0 + padding * 2);

  const ctxShapes = connectorContext ?? shapes;
  const byId = new Map(ctxShapes.map((s) => [s.id, s]));

  // Resolve image assets to data URIs (embedded, zero external refs).
  const assetData = new Map<string, string>(opts.assetData ?? []);
  if (opts.boardId) {
    const ids = new Set<string>();
    for (const s of shapes) if (s.type === 'image' && s.assetId && !assetData.has(s.assetId)) ids.add(s.assetId);
    await Promise.all([...ids].map(async (id) => {
      const uri = await fetchAssetDataUri(opts.boardId!, id);
      if (uri) assetData.set(id, uri);
    }));
  }

  const markerId = 'wb-arrow';
  const defs =
    `<defs><marker id="${markerId}" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto">` +
    `<path d="M0,0 L8,3 L0,6 Z" fill="context-stroke" /></marker></defs>`;

  const bg = opts.background
    ? `<rect x="${minX}" y="${minY}" width="${w}" height="${h}" fill="${esc(opts.background)}" />`
    : '';

  const body = shapes
    .map((s) => wrapShape(s, shapeInner(s, byId, assetData, markerId)))
    .filter(Boolean)
    .join('\n  ');

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
    `width="${w}" height="${h}" viewBox="${minX} ${minY} ${w} ${h}">\n` +
    `  ${defs}\n` +
    (bg ? `  ${bg}\n` : '') +
    `  ${body}\n` +
    `</svg>\n`
  );
}

export { shapeBounds };
