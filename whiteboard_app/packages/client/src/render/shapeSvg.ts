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

    case 'vsm_shared_process': {
      const b1 = h * 0.22;
      const b2 = h * 0.36;
      return (
        `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" ${f} ${s} />` +
        `<line x1="${x0}" y1="${y0 + b1}" x2="${W - x0}" y2="${y0 + b1}" ${s} />` +
        `<line x1="${x0}" y1="${y0 + b2}" x2="${W - x0}" y2="${y0 + b2}" ${s} />`
      );
    }

    case 'vsm_workcell': {
      const t = Math.min(w, h) * 0.28;
      return `<path d="M${x0},${y0} H${x0 + t} V${H - y0 - t} H${W - x0 - t} V${y0} H${W - x0} V${H - y0} H${x0} Z" ${f} ${s} />`;
    }

    case 'vsm_supermarket': {
      const xR = W - x0;
      return (
        `<path d="M${xR},${y0} H${x0} V${H - y0} H${xR} M${x0},${y0 + h * 0.33} H${xR} M${x0},${y0 + h * 0.67} H${xR}" fill="none" ${s} />`
      );
    }

    case 'vsm_fifo': {
      return (
        `<rect x="${x0}" y="${y0 + h * 0.15}" width="${w}" height="${h * 0.7}" ${f} ${s} />` +
        `<line x1="${x0 + w * 0.15}" y1="${H / 2}" x2="${W - x0 - w * 0.15}" y2="${H / 2}" ${s} />` +
        `<polyline points="${W - x0 - w * 0.28},${H / 2 - h * 0.16} ${W - x0 - w * 0.15},${H / 2} ${W - x0 - w * 0.28},${H / 2 + h * 0.16}" fill="none" ${s} />`
      );
    }

    case 'vsm_buffer': {
      return (
        `<polygon points="${W / 2},${y0} ${W - x0},${H - y0 - h * 0.18} ${x0},${H - y0 - h * 0.18}" ${f} ${s} />` +
        `<rect x="${x0}" y="${H - y0 - h * 0.18}" width="${w}" height="${h * 0.18}" ${f} ${s} />`
      );
    }

    case 'vsm_operator': {
      const r = Math.min(w, h) * 0.2;
      const cx = W / 2, cy = y0 + r + 1;
      return (
        `<circle cx="${cx}" cy="${cy}" r="${r}" ${f} ${s} />` +
        `<path d="M${x0 + w * 0.18},${H - y0} A${w * 0.32},${h * 0.42} 0 0 1 ${W - x0 - w * 0.18},${H - y0}" fill="none" ${s} />`
      );
    }

    case 'vsm_push': {
      const top = y0 + h * 0.25, bot = y0 + h * 0.75, hx = x0 + w * 0.6;
      return (
        `<polygon points="${x0},${top} ${hx},${top} ${hx},${y0} ${W - x0},${H / 2} ${hx},${H - y0} ${hx},${bot} ${x0},${bot}" ${f} ${s} />` +
        `<line x1="${x0 + w * 0.2}" y1="${top}" x2="${x0 + w * 0.2}" y2="${bot}" ${s} />` +
        `<line x1="${x0 + w * 0.4}" y1="${top}" x2="${x0 + w * 0.4}" y2="${bot}" ${s} />`
      );
    }

    case 'vsm_pull': {
      const cx = W / 2, cy = H / 2, r = Math.min(w, h) * 0.38;
      return (
        `<path d="M${cx + r},${cy} A${r},${r} 0 1 1 ${cx},${cy - r}" fill="none" ${s} />` +
        `<polyline points="${cx - 4},${cy - r - 4} ${cx + 2},${cy - r} ${cx - 4},${cy - r + 4}" fill="none" ${s} />`
      );
    }

    case 'vsm_air': {
      return `<path d="M${x0},${H * 0.55} L${x0 + w * 0.35},${H * 0.45} L${x0 + w * 0.5},${y0} L${x0 + w * 0.62},${y0} L${x0 + w * 0.55},${H * 0.42} L${W - x0 - w * 0.12},${H * 0.42} L${W - x0},${H * 0.52} L${W - x0 - w * 0.12},${H * 0.62} L${x0 + w * 0.55},${H * 0.62} L${x0 + w * 0.62},${H - y0} L${x0 + w * 0.5},${H - y0} L${x0 + w * 0.35},${H * 0.58} Z" ${f} ${s} />`;
    }

    case 'vsm_ship': {
      const deckY = y0 + h * 0.55;
      return (
        `<polygon points="${x0},${deckY} ${W - x0},${deckY} ${W - x0 - w * 0.15},${H - y0} ${x0 + w * 0.15},${H - y0}" ${f} ${s} />` +
        `<rect x="${x0 + w * 0.25}" y="${y0 + h * 0.2}" width="${w * 0.5}" height="${h * 0.35}" ${f} ${s} />`
      );
    }

    case 'vsm_prod_control': {
      const band = h * 0.28;
      return (
        `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" ${f} ${s} />` +
        `<line x1="${x0}" y1="${y0 + band}" x2="${W - x0}" y2="${y0 + band}" ${s} />` +
        `<line x1="${x0 + w * 0.18}" y1="${y0 + band + h * 0.25}" x2="${W - x0 - w * 0.18}" y2="${y0 + band + h * 0.25}" ${s} />` +
        `<line x1="${x0 + w * 0.18}" y1="${y0 + band + h * 0.48}" x2="${W - x0 - w * 0.32}" y2="${y0 + band + h * 0.48}" ${s} />`
      );
    }

    case 'vsm_info_manual': {
      return (
        `<line x1="${x0}" y1="${H / 2}" x2="${W - x0 - 4}" y2="${H / 2}" ${s} />` +
        `<polyline points="${W - x0 - 8},${H / 2 - 4} ${W - x0},${H / 2} ${W - x0 - 8},${H / 2 + 4}" fill="none" ${s} />`
      );
    }

    case 'vsm_info_electronic': {
      const xm = W / 2;
      return (
        `<polyline points="${x0},${H * 0.65} ${xm + 2},${H * 0.25} ${xm - 2},${H * 0.75} ${W - x0 - 3},${H * 0.35}" fill="none" ${s} />` +
        `<polyline points="${W - x0 - 8},${H * 0.3} ${W - x0},${H * 0.32} ${W - x0 - 4},${H * 0.55}" fill="none" ${s} />`
      );
    }

    case 'vsm_kanban_prod':
    case 'vsm_kanban_withdraw': {
      const fold = Math.min(w, h) * 0.26;
      const dash = kind === 'vsm_kanban_withdraw' ? ' stroke-dasharray="3 2"' : '';
      return `<polygon points="${x0 + fold},${y0} ${W - x0},${y0} ${W - x0},${H - y0} ${x0},${H - y0} ${x0},${y0 + fold}" ${f} ${s}${dash} />`;
    }

    case 'vsm_kanban_signal': {
      return `<polygon points="${x0},${y0} ${W - x0},${y0} ${W / 2},${H - y0}" ${f} ${s} />`;
    }

    case 'vsm_kanban_post': {
      const cx = W / 2;
      return (
        `<line x1="${cx}" y1="${y0}" x2="${cx}" y2="${H - y0}" ${s} />` +
        `<line x1="${cx}" y1="${y0 + h * 0.35}" x2="${cx + w * 0.3}" y2="${y0 + h * 0.15}" ${s} />` +
        `<line x1="${cx}" y1="${y0 + h * 0.65}" x2="${cx - w * 0.3}" y2="${y0 + h * 0.45}" ${s} />` +
        `<line x1="${x0 + w * 0.25}" y1="${H - y0}" x2="${W - x0 - w * 0.25}" y2="${H - y0}" ${s} />`
      );
    }

    case 'vsm_go_see': {
      const r = Math.min(w * 0.22, h * 0.32);
      const lx = x0 + w * 0.28, rx = W - x0 - w * 0.28, cy = H * 0.55;
      return (
        `<circle cx="${lx}" cy="${cy}" r="${r}" ${f} ${s} />` +
        `<circle cx="${rx}" cy="${cy}" r="${r}" ${f} ${s} />` +
        `<path d="M${lx + r},${cy} Q${W / 2},${cy - r * 0.8} ${rx - r},${cy}" fill="none" ${s} />`
      );
    }

    case 'vsm_load_leveling': {
      return (
        `<rect x="${x0}" y="${y0 + h * 0.1}" width="${w}" height="${h * 0.8}" ${f} ${s} />` +
        `<line x1="${x0}" y1="${H / 2}" x2="${W - x0}" y2="${H / 2}" ${s} />` +
        `<line x1="${W / 2}" y1="${y0 + h * 0.1}" x2="${W / 2}" y2="${H - y0 - h * 0.1}" ${s} />` +
        `<line x1="${x0 + w * 0.15}" y1="${y0 + h * 0.2}" x2="${W / 2 - w * 0.1}" y2="${H / 2 - h * 0.08}" ${s} />` +
        `<line x1="${W / 2 - w * 0.1}" y1="${y0 + h * 0.2}" x2="${x0 + w * 0.15}" y2="${H / 2 - h * 0.08}" ${s} />`
      );
    }

    case 'vsm_timeline': {
      const top = y0 + h * 0.25, bot = H - y0 - h * 0.25;
      const x1 = x0 + w * 0.33, x2 = x0 + w * 0.67;
      return `<polyline points="${x0},${top} ${x1},${top} ${x1},${bot} ${x2},${bot} ${x2},${top} ${W - x0},${top}" fill="none" ${s} />`;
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

    case 'callout': {
      const r = Math.min(8, w * 0.15, h * 0.15);
      const bh = h * 0.78;
      const tailX1 = x0 + w * 0.24;
      const tailTipX = x0 + w * 0.22;
      const tailX2 = x0 + w * 0.42;
      return `<path d="M${x0 + r},${y0} H${W - x0 - r} Q${W - x0},${y0} ${W - x0},${y0 + r} V${y0 + bh - r} Q${W - x0},${y0 + bh} ${W - x0 - r},${y0 + bh} H${tailX2} L${tailTipX},${H - y0} L${tailX1},${y0 + bh} H${x0 + r} Q${x0},${y0 + bh} ${x0},${y0 + bh - r} V${y0 + r} Q${x0},${y0} ${x0 + r},${y0} Z" ${f} ${s} />`;
    }

    case 'star': {
      const cx = W / 2, cy = H / 2;
      const rxO = w * 0.48, ryO = h * 0.48;
      const rxI = w * 0.2, ryI = h * 0.2;
      const pts: string[] = [];
      for (let i = 0; i < 10; i++) {
        const a = (i * Math.PI) / 5 - Math.PI / 2;
        const rx = i % 2 === 0 ? rxO : rxI;
        const ry = i % 2 === 0 ? ryO : ryI;
        pts.push(`${(cx + Math.cos(a) * rx).toFixed(1)},${(cy + Math.sin(a) * ry).toFixed(1)}`);
      }
      return `<polygon points="${pts.join(' ')}" ${f} ${s} />`;
    }

    case 'arrow_right': {
      const shaftTop = y0 + h * 0.28, shaftBot = y0 + h * 0.72, headX = x0 + w * 0.56;
      return `<polygon points="${x0},${shaftTop} ${headX},${shaftTop} ${headX},${y0} ${W - x0},${H / 2} ${headX},${H - y0} ${headX},${shaftBot} ${x0},${shaftBot}" ${f} ${s} />`;
    }

    case 'arrow_left': {
      const shaftTop = y0 + h * 0.28, shaftBot = y0 + h * 0.72, headX = x0 + w * 0.44;
      return `<polygon points="${x0},${H / 2} ${headX},${y0} ${headX},${shaftTop} ${W - x0},${shaftTop} ${W - x0},${shaftBot} ${headX},${shaftBot} ${headX},${H - y0}" ${f} ${s} />`;
    }

    case 'arrow_double': {
      const shaftTop = y0 + h * 0.28, shaftBot = y0 + h * 0.72;
      const lx = x0 + w * 0.34, rx = x0 + w * 0.66;
      return `<polygon points="${x0},${H / 2} ${lx},${y0} ${lx},${shaftTop} ${rx},${shaftTop} ${rx},${y0} ${W - x0},${H / 2} ${rx},${H - y0} ${rx},${shaftBot} ${lx},${shaftBot} ${lx},${H - y0}" ${f} ${s} />`;
    }

    case 'pentagon':
    case 'hexagon':
    case 'octagon': {
      const sides = kind === 'pentagon' ? 5 : kind === 'hexagon' ? 6 : 8;
      const cx = W / 2, cy = H / 2, rx = w / 2, ry = h / 2;
      const offset = kind === 'octagon' ? -Math.PI / 8 : -Math.PI / 2;
      const pts: string[] = [];
      for (let i = 0; i < sides; i++) {
        const a = offset + (i * 2 * Math.PI) / sides;
        pts.push(`${(cx + Math.cos(a) * rx).toFixed(1)},${(cy + Math.sin(a) * ry).toFixed(1)}`);
      }
      return `<polygon points="${pts.join(' ')}" ${f} ${s} />`;
    }

    case 'predefined_process': {
      const lx = x0 + w * 0.18, rx = W - x0 - w * 0.18;
      return `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" ${f} ${s} /><line x1="${lx}" y1="${y0}" x2="${lx}" y2="${H - y0}" ${s} /><line x1="${rx}" y1="${y0}" x2="${rx}" y2="${H - y0}" ${s} />`;
    }

    case 'trapezoid': {
      const k = w * 0.18;
      return `<polygon points="${x0 + k},${y0} ${W - x0 - k},${y0} ${W - x0},${H - y0} ${x0},${H - y0}" ${f} ${s} />`;
    }

    case 'cross': {
      const x1 = x0 + w * 0.33, x2 = x0 + w * 0.67;
      const y1 = y0 + h * 0.33, y2 = y0 + h * 0.67;
      return `<polygon points="${x1},${y0} ${x2},${y0} ${x2},${y1} ${W - x0},${y1} ${W - x0},${y2} ${x2},${y2} ${x2},${H - y0} ${x1},${H - y0} ${x1},${y2} ${x0},${y2} ${x0},${y1} ${x1},${y1}" ${f} ${s} />`;
    }

    case 'brace_left': {
      const rx = W - x0, mx = x0 + w * 0.45;
      const bs = strokeAttrs({ ...o, strokeWidth: o.strokeWidth || 2 });
      return `<path d="M${rx},${y0} Q${mx},${y0} ${mx},${y0 + h * 0.25} V${H / 2 - h * 0.08} Q${mx},${H / 2} ${x0},${H / 2} Q${mx},${H / 2} ${mx},${H / 2 + h * 0.08} V${H - y0 - h * 0.25} Q${mx},${H - y0} ${rx},${H - y0}" fill="none" ${bs} />`;
    }

    case 'brace_right': {
      const lx = x0, mx = x0 + w * 0.55;
      const bs = strokeAttrs({ ...o, strokeWidth: o.strokeWidth || 2 });
      return `<path d="M${lx},${y0} Q${mx},${y0} ${mx},${y0 + h * 0.25} V${H / 2 - h * 0.08} Q${mx},${H / 2} ${W - x0},${H / 2} Q${mx},${H / 2} ${mx},${H / 2 + h * 0.08} V${H - y0 - h * 0.25} Q${mx},${H - y0} ${lx},${H - y0}" fill="none" ${bs} />`;
    }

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
