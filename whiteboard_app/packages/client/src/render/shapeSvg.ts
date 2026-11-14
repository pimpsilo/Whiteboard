import type { StrokeStyle } from '@wb/shared';

/**
 * Data-driven SVG templates for every library `kind` in `SHAPE_LIBRARIES`
 * (feature 11). Each template draws into a unit viewBox of `0 0 W H` so it can be
 * scaled to any shape box. Used both by the overlay inline-text editor (so the
 * textarea can sit ABOVE the shape art) and as a fallback vector renderer.
 *
 * Kept intentionally dependency-free (returns an SVG string) so it is trivial to
 * embed in an <svg> element or serialize for SVG export later.
 */

export interface ShapeSvgOpts {
  width: number;
  height: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
  strokeStyle: StrokeStyle;
  radius?: number;
}

function dashArray(style: StrokeStyle, w: number): string {
  if (style === 'dashed') return `${Math.max(4, w * 3)} ${Math.max(3, w * 2)}`;
  if (style === 'dotted') return `${Math.max(1, w)} ${Math.max(3, w * 2)}`;
  return '';
}

/** Common stroke attributes string. strokeWidth 0 => no border. */
function strokeAttrs(o: ShapeSvgOpts): string {
  if (!o.strokeWidth || o.strokeWidth <= 0) return 'stroke="none"';
  const da = dashArray(o.strokeStyle, o.strokeWidth);
  const dash = da ? ` stroke-dasharray="${da}"` : '';
  return `stroke="${esc(o.stroke)}" stroke-width="${o.strokeWidth}"${dash} stroke-linejoin="round"`;
}

function esc(s: string): string {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/** Build the inner geometry (without the <svg> wrapper) for a given kind. */
export function shapeGeometry(kind: string, o: ShapeSvgOpts): string {
  const { width: W, height: H } = o;
  const f = `fill="${esc(o.fill)}"`;
  const s = strokeAttrs(o);
  const inset = Math.max(0.5, (o.strokeWidth || 0) / 2);
  const w = W - inset * 2;
  const h = H - inset * 2;
  const x0 = inset;
  const y0 = inset;

  switch (kind) {
    case 'rect':
    case 'net_firewall':
    case 'vsm_databox':
    case 'db_table':
      return `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" ${f} ${s} />`;

    case 'roundrect': {
      const r = Math.min(o.radius ?? 16, Math.min(w, h) / 2);
      return `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" rx="${r}" ry="${r}" ${f} ${s} />`;
    }

    case 'circle':
      return `<ellipse cx="${W / 2}" cy="${H / 2}" rx="${w / 2}" ry="${h / 2}" ${f} ${s} />`;

    case 'ellipse':
      return `<ellipse cx="${W / 2}" cy="${H / 2}" rx="${w / 2}" ry="${h / 2}" ${f} ${s} />`;

    case 'diamond':
      return `<polygon points="${W / 2},${y0} ${W - x0},${H / 2} ${W / 2},${H - y0} ${x0},${H / 2}" ${f} ${s} />`;

    case 'triangle':
    case 'vsm_inventory':
      return `<polygon points="${W / 2},${y0} ${W - x0},${H - y0} ${x0},${H - y0}" ${f} ${s} />`;

    case 'parallelogram': {
      const k = w * 0.2;
      return `<polygon points="${x0 + k},${y0} ${W - x0},${y0} ${W - x0 - k},${H - y0} ${x0},${H - y0}" ${f} ${s} />`;
    }

    case 'doc': {
      // rectangle with a wavy bottom edge
      const by = H - y0 - h * 0.12;
      return `<path d="M${x0},${y0} H${W - x0} V${by} Q${W * 0.75},${H - y0} ${W / 2},${by} T${x0},${by} Z" ${f} ${s} />`;
    }

    case 'vsm_process':
    case 'net_server': {
      // process box with a top band
      const band = Math.min(18, h * 0.25);
      return (
        `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" ${f} ${s} />` +
        `<line x1="${x0}" y1="${y0 + band}" x2="${W - x0}" y2="${y0 + band}" ${s} />`
      );
    }

    case 'vsm_truck': {
      const cab = w * 0.28;
      const bodyW = w - cab - 4;
      const wheelY = H - y0;
      return (
        `<rect x="${x0}" y="${y0 + h * 0.2}" width="${bodyW}" height="${h * 0.55}" ${f} ${s} />` +
        `<path d="M${x0 + bodyW + 4},${y0 + h * 0.35} h${cab * 0.7} l${cab * 0.3},${h * 0.2} v${h * 0.2} h${-cab} Z" ${f} ${s} />` +
        `<circle cx="${x0 + bodyW * 0.3}" cy="${wheelY - 2}" r="${Math.max(3, h * 0.12)}" fill="#333" />` +
        `<circle cx="${x0 + bodyW + cab * 0.4}" cy="${wheelY - 2}" r="${Math.max(3, h * 0.12)}" fill="#333" />`
      );
    }

    case 'vsm_supplier':
    case 'net_router': {
      // factory/comb shape (supplier-customer): zig-zag roofline rectangle
      const top = y0 + h * 0.35;
      const teeth = 3;
      const tw = w / teeth;
      let roof = `M${x0},${top}`;
      for (let i = 0; i < teeth; i++) {
        roof += ` L${x0 + i * tw},${y0} L${x0 + i * tw + tw * 0.5},${y0} L${x0 + i * tw + tw * 0.5},${top}`;
      }
      return (
        `<rect x="${x0}" y="${top}" width="${w}" height="${H - y0 - top}" ${f} ${s} />` +
        `<path d="${roof}" fill="none" ${s} />`
      );
    }

    case 'vsm_kaizen': {
      // starburst
      const cx = W / 2;
      const cy = H / 2;
      const rO = Math.min(w, h) / 2;
      const rI = rO * 0.6;
      const pts: string[] = [];
      const spikes = 10;
      for (let i = 0; i < spikes * 2; i++) {
        const r = i % 2 === 0 ? rO : rI;
        const a = (Math.PI / spikes) * i - Math.PI / 2;
        pts.push(`${cx + r * Math.cos(a)},${cy + r * Math.sin(a)}`);
      }
      return `<polygon points="${pts.join(' ')}" ${f} ${s} />`;
    }

    case 'net_cloud': {
      const cy = H * 0.6;
      return (
        `<path d="M${w * 0.25},${cy} a${w * 0.12},${h * 0.18} 0 0 1 ${w * 0.08},${-h * 0.3}` +
        ` a${w * 0.15},${h * 0.25} 0 0 1 ${w * 0.3},${-h * 0.05}` +
        ` a${w * 0.12},${h * 0.18} 0 0 1 ${w * 0.22},${h * 0.1}` +
        ` a${w * 0.1},${h * 0.16} 0 0 1 ${-w * 0.02},${h * 0.5} Z" ${f} ${s} />`
      );
    }

    case 'net_pc': {
      return (
        `<rect x="${x0}" y="${y0}" width="${w}" height="${h * 0.7}" rx="3" ${f} ${s} />` +
        `<rect x="${x0 + w * 0.3}" y="${y0 + h * 0.7}" width="${w * 0.4}" height="${h * 0.15}" fill="#999" ${s} />` +
        `<rect x="${x0 + w * 0.2}" y="${H - y0 - h * 0.12}" width="${w * 0.6}" height="${h * 0.12}" ${f} ${s} />`
      );
    }

    case 'net_mobile': {
      return (
        `<rect x="${x0 + w * 0.3}" y="${y0}" width="${w * 0.4}" height="${h}" rx="6" ${f} ${s} />` +
        `<line x1="${x0 + w * 0.3}" y1="${y0 + h * 0.15}" x2="${x0 + w * 0.7}" y2="${y0 + h * 0.15}" ${s} />`
      );
    }

    case 'db_cylinder':
    case 'db_store': {
      const ry = Math.min(h * 0.18, 16);
      return (
        `<path d="M${x0},${y0 + ry} a${w / 2},${ry} 0 0 1 ${w},0 V${H - y0 - ry} a${w / 2},${ry} 0 0 1 ${-w},0 Z" ${f} ${s} />` +
        `<path d="M${x0},${y0 + ry} a${w / 2},${ry} 0 0 0 ${w},0" fill="none" ${s} />`
      );
    }

    case 'line':
      return `<line x1="${x0}" y1="${H / 2}" x2="${W - x0}" y2="${H / 2}" ${strokeAttrs({ ...o, strokeWidth: o.strokeWidth || 1.5 })} />`;

    case 'arrow':
      return (
        `<line x1="${x0}" y1="${H / 2}" x2="${W - x0 - 8}" y2="${H / 2}" ${strokeAttrs({ ...o, strokeWidth: o.strokeWidth || 1.5 })} />` +
        `<polygon points="${W - x0},${H / 2} ${W - x0 - 12},${H / 2 - 6} ${W - x0 - 12},${H / 2 + 6}" fill="${esc(o.stroke)}" />`
      );

    default:
      // Unknown kind: draw a neutral rounded rect so it is still visible/selectable.
      return `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" rx="6" ${f} ${s} />`;
  }
}

/** Full standalone SVG string for a library kind, scaled to width/height. */
export function shapeSVG(kind: string, o: ShapeSvgOpts): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${o.width}" height="${o.height}" ` +
    `viewBox="0 0 ${o.width} ${o.height}">${shapeGeometry(kind, o)}</svg>`
  );
}

/** True if this kind is drawn by an SVG template (used to decide overlay behavior). */
export function isSvgKind(kind: string | undefined): boolean {
  return !!kind;
}
