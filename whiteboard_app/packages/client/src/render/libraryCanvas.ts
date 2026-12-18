import { findLibraryItem, type Shape, type Style } from '@wb/shared';
import { sanitizeSvg } from '../core/customPalette.js';

const customSvgCache = new Map<string, HTMLImageElement>();

function getCustomSvgImage(rawSvg: string): HTMLImageElement | null {
  const svg = sanitizeSvg(rawSvg);
  if (!svg) return null;
  let img = customSvgCache.get(svg);
  if (!img) {
    img = new Image();
    img.onload = () => {
      try { window.dispatchEvent(new CustomEvent('wb:redraw-scene')); } catch {}
    };
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    customSvgCache.set(svg, img);
  }
  return img;
}

function applyDash(ctx: CanvasRenderingContext2D, st: Style) {
  const w = st.strokeWidth > 0 ? st.strokeWidth : 1;
  if (st.strokeStyle === 'dashed') ctx.setLineDash([w * 4, w * 3]);
  else if (st.strokeStyle === 'dotted') ctx.setLineDash([w, w * 2]);
  else ctx.setLineDash([]);
}

function fillStrokeCurrent(ctx: CanvasRenderingContext2D, st: Style) {
  if (st.fill && st.fill !== 'none') {
    ctx.fillStyle = st.fill;
    ctx.fill();
  }
  if (st.strokeWidth > 0 && st.stroke !== 'none') {
    ctx.strokeStyle = st.stroke;
    ctx.lineWidth = st.strokeWidth;
    applyDash(ctx, st);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

function strokeOnly(ctx: CanvasRenderingContext2D, st: Style) {
  const w = st.strokeWidth > 0 ? st.strokeWidth : 1.5;
  ctx.strokeStyle = st.stroke !== 'none' ? st.stroke : '#334155';
  ctx.lineWidth = w;
  applyDash(ctx, st);
  ctx.stroke();
  ctx.setLineDash([]);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath();
  if (rr > 0) {
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  } else {
    ctx.rect(x, y, w, h);
  }
}

function drawCylinder(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, st: Style) {
  const ry = Math.min(h * 0.16, 18);
  ctx.beginPath();
  ctx.moveTo(x, y + ry);
  ctx.bezierCurveTo(x, y - ry * 0.5, x + w, y - ry * 0.5, x + w, y + ry);
  ctx.lineTo(x + w, y + h - ry);
  ctx.bezierCurveTo(x + w, y + h + ry * 0.5, x, y + h + ry * 0.5, x, y + h - ry);
  ctx.closePath();
  fillStrokeCurrent(ctx, st);
  ctx.beginPath();
  ctx.ellipse(x + w / 2, y + ry, w / 2, ry, 0, 0, Math.PI * 2);
  strokeOnly(ctx, st);
}

/**
 * Draw a library shape (`s.type === 'shape'`) onto a CanvasRenderingContext2D
 * in world coordinates, matching the silhouettes in `render/shapeSvg.ts`.
 */
export function drawLibraryShapeCanvas(
  ctx: CanvasRenderingContext2D,
  s: Shape,
  drawLabelText: (ctx: CanvasRenderingContext2D, s: Shape, text: string, pad: number) => void,
) {
  const { x, y, width: w, height: h, style: st } = s;
  const kind = s.kind || '';

  switch (kind) {
    case 'custom_svg': {
      const rawSvg = typeof s.meta?.svg === 'string' ? s.meta.svg : '';
      const img = rawSvg ? getCustomSvgImage(rawSvg) : null;
      if (img && img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, x, y, w, h);
      } else {
        roundRect(ctx, x, y, w, h, 4);
        fillStrokeCurrent(ctx, st);
      }
      if (s.text) drawLabelText(ctx, s, s.text, 6);
      return;
    }
    case 'roundrect': {
      roundRect(ctx, x, y, w, h, Math.max(10, st.radius ?? 10));
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'circle':
    case 'ellipse': {
      ctx.beginPath();
      ctx.ellipse(x + w / 2, y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2);
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'diamond': {
      const mx = x + w / 2, my = y + h / 2;
      ctx.beginPath();
      ctx.moveTo(mx, y);
      ctx.lineTo(x + w, my);
      ctx.lineTo(mx, y + h);
      ctx.lineTo(x, my);
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'triangle':
    case 'vsm_inventory': {
      ctx.beginPath();
      ctx.moveTo(x + w / 2, y);
      ctx.lineTo(x + w, y + h);
      ctx.lineTo(x, y + h);
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'parallelogram': {
      const k = w * 0.22;
      ctx.beginPath();
      ctx.moveTo(x + k, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w - k, y + h);
      ctx.lineTo(x, y + h);
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'doc': {
      const wave = Math.min(h * 0.18, 18);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w, y + h - wave * 0.6);
      ctx.quadraticCurveTo(x + w * 0.75, y + h + wave * 0.6, x + w * 0.5, y + h - wave * 0.6);
      ctx.quadraticCurveTo(x + w * 0.25, y + h - wave * 1.6, x, y + h - wave * 0.6);
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'vsm_process': {
      roundRect(ctx, x, y, w, h, st.radius ?? 4);
      fillStrokeCurrent(ctx, st);
      const barY = y + h * 0.28;
      ctx.beginPath();
      ctx.moveTo(x, barY);
      ctx.lineTo(x + w, barY);
      strokeOnly(ctx, st);
      break;
    }

    case 'vsm_shared_process': {
      roundRect(ctx, x, y, w, h, st.radius ?? 4);
      fillStrokeCurrent(ctx, st);
      ctx.beginPath();
      ctx.moveTo(x, y + h * 0.22);
      ctx.lineTo(x + w, y + h * 0.22);
      ctx.moveTo(x, y + h * 0.38);
      ctx.lineTo(x + w, y + h * 0.38);
      strokeOnly(ctx, st);
      break;
    }

    case 'vsm_workcell': {
      const t = Math.min(w, h) * 0.28;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + t, y);
      ctx.lineTo(x + t, y + h - t);
      ctx.lineTo(x + w - t, y + h - t);
      ctx.lineTo(x + w - t, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w, y + h);
      ctx.lineTo(x, y + h);
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'vsm_supermarket': {
      ctx.beginPath();
      ctx.moveTo(x + w, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + h);
      ctx.lineTo(x + w, y + h);
      ctx.moveTo(x, y + h * 0.33);
      ctx.lineTo(x + w, y + h * 0.33);
      ctx.moveTo(x, y + h * 0.67);
      ctx.lineTo(x + w, y + h * 0.67);
      strokeOnly(ctx, st);
      break;
    }

    case 'vsm_fifo': {
      ctx.beginPath();
      ctx.rect(x, y + h * 0.15, w, h * 0.7);
      fillStrokeCurrent(ctx, st);
      const my = y + h / 2;
      ctx.beginPath();
      ctx.moveTo(x + w * 0.15, my);
      ctx.lineTo(x + w * 0.85, my);
      ctx.moveTo(x + w * 0.72, my - h * 0.16);
      ctx.lineTo(x + w * 0.85, my);
      ctx.lineTo(x + w * 0.72, my + h * 0.16);
      strokeOnly(ctx, st);
      break;
    }

    case 'vsm_buffer': {
      ctx.beginPath();
      ctx.moveTo(x + w / 2, y);
      ctx.lineTo(x + w, y + h * 0.82);
      ctx.lineTo(x, y + h * 0.82);
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      ctx.beginPath();
      ctx.rect(x, y + h * 0.82, w, h * 0.18);
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'vsm_operator': {
      const r = Math.min(w, h) * 0.2;
      const cx = x + w / 2, cy = y + r + 4;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      fillStrokeCurrent(ctx, st);
      ctx.beginPath();
      ctx.ellipse(cx, y + h, w * 0.34, h * 0.42, 0, Math.PI, 0);
      strokeOnly(ctx, st);
      break;
    }

    case 'vsm_push': {
      const top = y + h * 0.25, bot = y + h * 0.75, hx = x + w * 0.6;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(hx, top);
      ctx.lineTo(hx, y);
      ctx.lineTo(x + w, y + h / 2);
      ctx.lineTo(hx, y + h);
      ctx.lineTo(hx, bot);
      ctx.lineTo(x, bot);
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      ctx.beginPath();
      ctx.moveTo(x + w * 0.2, top);
      ctx.lineTo(x + w * 0.2, bot);
      ctx.moveTo(x + w * 0.4, top);
      ctx.lineTo(x + w * 0.4, bot);
      strokeOnly(ctx, st);
      break;
    }

    case 'vsm_pull': {
      const cx = x + w / 2, cy = y + h / 2, r = Math.min(w, h) * 0.38;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 1.5);
      strokeOnly(ctx, st);
      ctx.beginPath();
      ctx.moveTo(cx - 6, cy - r - 6);
      ctx.lineTo(cx + 3, cy - r);
      ctx.lineTo(cx - 6, cy - r + 6);
      strokeOnly(ctx, st);
      break;
    }

    case 'vsm_air': {
      ctx.beginPath();
      ctx.moveTo(x, y + h * 0.55);
      ctx.lineTo(x + w * 0.35, y + h * 0.45);
      ctx.lineTo(x + w * 0.5, y);
      ctx.lineTo(x + w * 0.62, y);
      ctx.lineTo(x + w * 0.55, y + h * 0.42);
      ctx.lineTo(x + w * 0.88, y + h * 0.42);
      ctx.lineTo(x + w, y + h * 0.52);
      ctx.lineTo(x + w * 0.88, y + h * 0.62);
      ctx.lineTo(x + w * 0.55, y + h * 0.62);
      ctx.lineTo(x + w * 0.62, y + h);
      ctx.lineTo(x + w * 0.5, y + h);
      ctx.lineTo(x + w * 0.35, y + h * 0.58);
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'vsm_ship': {
      const deckY = y + h * 0.55;
      ctx.beginPath();
      ctx.moveTo(x, deckY);
      ctx.lineTo(x + w, deckY);
      ctx.lineTo(x + w * 0.85, y + h);
      ctx.lineTo(x + w * 0.15, y + h);
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      ctx.beginPath();
      ctx.rect(x + w * 0.25, y + h * 0.2, w * 0.5, h * 0.35);
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'vsm_prod_control': {
      roundRect(ctx, x, y, w, h, st.radius ?? 4);
      fillStrokeCurrent(ctx, st);
      const band = h * 0.28;
      ctx.beginPath();
      ctx.moveTo(x, y + band);
      ctx.lineTo(x + w, y + band);
      ctx.moveTo(x + w * 0.18, y + band + h * 0.25);
      ctx.lineTo(x + w * 0.82, y + band + h * 0.25);
      ctx.moveTo(x + w * 0.18, y + band + h * 0.48);
      ctx.lineTo(x + w * 0.68, y + band + h * 0.48);
      strokeOnly(ctx, st);
      break;
    }

    case 'vsm_info_manual': {
      const my = y + h / 2;
      ctx.beginPath();
      ctx.moveTo(x, my);
      ctx.lineTo(x + w, my);
      ctx.moveTo(x + w - 10, my - 6);
      ctx.lineTo(x + w, my);
      ctx.lineTo(x + w - 10, my + 6);
      strokeOnly(ctx, st);
      break;
    }

    case 'vsm_info_electronic': {
      const xm = x + w / 2;
      ctx.beginPath();
      ctx.moveTo(x, y + h * 0.65);
      ctx.lineTo(xm + 4, y + h * 0.25);
      ctx.lineTo(xm - 4, y + h * 0.75);
      ctx.lineTo(x + w, y + h * 0.32);
      ctx.moveTo(x + w - 12, y + h * 0.28);
      ctx.lineTo(x + w, y + h * 0.32);
      ctx.lineTo(x + w - 6, y + h * 0.52);
      strokeOnly(ctx, st);
      break;
    }

    case 'vsm_kanban_prod':
    case 'vsm_kanban_withdraw': {
      const fold = Math.min(w, h) * 0.26;
      ctx.beginPath();
      ctx.moveTo(x + fold, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w, y + h);
      ctx.lineTo(x, y + h);
      ctx.lineTo(x, y + fold);
      ctx.closePath();
      if (kind === 'vsm_kanban_withdraw') {
        fillStrokeCurrent(ctx, { ...st, strokeStyle: 'dashed' });
      } else {
        fillStrokeCurrent(ctx, st);
      }
      break;
    }

    case 'vsm_kanban_signal': {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w / 2, y + h);
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'vsm_kanban_post': {
      const cx = x + w / 2;
      ctx.beginPath();
      ctx.moveTo(cx, y);
      ctx.lineTo(cx, y + h);
      ctx.moveTo(cx, y + h * 0.35);
      ctx.lineTo(cx + w * 0.3, y + h * 0.15);
      ctx.moveTo(cx, y + h * 0.65);
      ctx.lineTo(cx - w * 0.3, y + h * 0.45);
      ctx.moveTo(x + w * 0.25, y + h);
      ctx.lineTo(x + w * 0.75, y + h);
      strokeOnly(ctx, st);
      break;
    }

    case 'vsm_go_see': {
      const r = Math.min(w * 0.22, h * 0.32);
      const lx = x + w * 0.28, rx = x + w * 0.72, cy = y + h * 0.55;
      ctx.beginPath();
      ctx.arc(lx, cy, r, 0, Math.PI * 2);
      fillStrokeCurrent(ctx, st);
      ctx.beginPath();
      ctx.arc(rx, cy, r, 0, Math.PI * 2);
      fillStrokeCurrent(ctx, st);
      ctx.beginPath();
      ctx.moveTo(lx + r, cy);
      ctx.quadraticCurveTo(x + w / 2, cy - r * 0.8, rx - r, cy);
      strokeOnly(ctx, st);
      break;
    }

    case 'vsm_load_leveling': {
      ctx.beginPath();
      ctx.rect(x, y + h * 0.1, w, h * 0.8);
      fillStrokeCurrent(ctx, st);
      ctx.beginPath();
      ctx.moveTo(x, y + h / 2);
      ctx.lineTo(x + w, y + h / 2);
      ctx.moveTo(x + w / 2, y + h * 0.1);
      ctx.lineTo(x + w / 2, y + h * 0.9);
      ctx.moveTo(x + w * 0.15, y + h * 0.2);
      ctx.lineTo(x + w * 0.4, y + h * 0.42);
      ctx.moveTo(x + w * 0.4, y + h * 0.2);
      ctx.lineTo(x + w * 0.15, y + h * 0.42);
      strokeOnly(ctx, st);
      break;
    }

    case 'vsm_timeline': {
      const top = y + h * 0.25, bot = y + h * 0.75;
      const x1 = x + w * 0.33, x2 = x + w * 0.67;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x1, top);
      ctx.lineTo(x1, bot);
      ctx.lineTo(x2, bot);
      ctx.lineTo(x2, top);
      ctx.lineTo(x + w, top);
      strokeOnly(ctx, st);
      break;
    }

    case 'net_server': {
      roundRect(ctx, x, y, w, h, st.radius ?? 4);
      fillStrokeCurrent(ctx, st);
      ctx.beginPath();
      ctx.moveTo(x, y + h * 0.34);
      ctx.lineTo(x + w, y + h * 0.34);
      ctx.moveTo(x, y + h * 0.67);
      ctx.lineTo(x + w, y + h * 0.67);
      strokeOnly(ctx, st);
      break;
    }

    case 'vsm_truck': {
      // Cargo box + cab + two wheels
      const cargoW = w * 0.66;
      const bodyH = h * 0.68;
      const wheelR = Math.min(w, h) * 0.12;
      const bodyBottom = y + h - wheelR * 1.1;
      const bodyTop = bodyBottom - bodyH;
      // Cargo box
      roundRect(ctx, x, bodyTop, cargoW, bodyH, 3);
      fillStrokeCurrent(ctx, st);
      // Cab
      const cabX = x + cargoW;
      const cabW = w - cargoW;
      ctx.beginPath();
      ctx.moveTo(cabX, bodyTop + bodyH * 0.28);
      ctx.lineTo(cabX + cabW * 0.68, bodyTop + bodyH * 0.28);
      ctx.lineTo(x + w, bodyTop + bodyH * 0.6);
      ctx.lineTo(x + w, bodyBottom);
      ctx.lineTo(cabX, bodyBottom);
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      // Wheels
      const wy = bodyBottom;
      for (const wx of [x + w * 0.24, x + w * 0.78]) {
        ctx.beginPath();
        ctx.arc(wx, wy, wheelR, 0, Math.PI * 2);
        ctx.fillStyle = st.stroke !== 'none' ? st.stroke : '#334155';
        ctx.fill();
      }
      break;
    }

    case 'vsm_supplier': {
      // Sawtooth factory roofline
      const roofTop = y + h * 0.08;
      const roofValley = y + h * 0.38;
      const s3 = w / 3;
      ctx.beginPath();
      ctx.moveTo(x, roofValley);
      ctx.lineTo(x + s3 * 0.5, roofTop);
      ctx.lineTo(x + s3, roofValley);
      ctx.lineTo(x + s3 * 1.5, roofTop);
      ctx.lineTo(x + s3 * 2, roofValley);
      ctx.lineTo(x + s3 * 2.5, roofTop);
      ctx.lineTo(x + w, roofValley);
      ctx.lineTo(x + w, y + h);
      ctx.lineTo(x, y + h);
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'net_router': {
      const cx = x + w / 2, cy = y + h / 2;
      const rx = Math.abs(w / 2), ry = Math.abs(h / 2);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      fillStrokeCurrent(ctx, st);
      const dx = rx * 0.55, dy = ry * 0.55;
      ctx.beginPath();
      ctx.moveTo(cx - dx, cy - dy);
      ctx.lineTo(cx + dx, cy + dy);
      ctx.moveTo(cx + dx, cy - dy);
      ctx.lineTo(cx - dx, cy + dy);
      strokeOnly(ctx, st);
      break;
    }

    case 'vsm_kaizen': {
      // 8-point starburst
      const cx = x + w / 2, cy = y + h / 2;
      const rxOuter = w * 0.5, ryOuter = h * 0.5;
      const rxInner = w * 0.3, ryInner = h * 0.3;
      const pts = 16;
      ctx.beginPath();
      for (let i = 0; i < pts; i++) {
        const angle = (i * Math.PI) / 8 - Math.PI / 2;
        const rx = i % 2 === 0 ? rxOuter : rxInner;
        const ry = i % 2 === 0 ? ryOuter : ryInner;
        const px = cx + Math.cos(angle) * rx;
        const py = cy + Math.sin(angle) * ry;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'net_cloud': {
      // Multi-lobe cloud silhouette scaled to bounding box
      const sx = w / 48, sy = h / 32;
      ctx.beginPath();
      ctx.moveTo(x + 14 * sx, y + 26 * sy);
      ctx.bezierCurveTo(x + 6 * sx, y + 26 * sy, x + 5 * sx, y + 15 * sy, x + 13 * sx, y + 14 * sy);
      ctx.bezierCurveTo(x + 15 * sx, y + 5 * sy, x + 29 * sx, y + 5 * sy, x + 32 * sx, y + 13 * sy);
      ctx.bezierCurveTo(x + 41 * sx, y + 13 * sy, x + 43 * sx, y + 26 * sy, x + 34 * sx, y + 26 * sy);
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'net_pc': {
      const monH = h * 0.72;
      roundRect(ctx, x + w * 0.06, y, w * 0.88, monH, 4);
      fillStrokeCurrent(ctx, st);
      // Stand + base
      ctx.beginPath();
      ctx.moveTo(x + w * 0.5, y + monH);
      ctx.lineTo(x + w * 0.5, y + h * 0.92);
      ctx.moveTo(x + w * 0.25, y + h * 0.94);
      ctx.lineTo(x + w * 0.75, y + h * 0.94);
      strokeOnly(ctx, st);
      break;
    }

    case 'net_mobile': {
      const phoneW = Math.min(w, h * 0.65);
      const px = x + (w - phoneW) / 2;
      roundRect(ctx, px, y, phoneW, h, 8);
      fillStrokeCurrent(ctx, st);
      // Home indicator / button dot
      ctx.beginPath();
      ctx.arc(px + phoneW / 2, y + h - Math.max(6, h * 0.08), Math.max(2, phoneW * 0.05), 0, Math.PI * 2);
      ctx.fillStyle = st.stroke !== 'none' ? st.stroke : '#334155';
      ctx.fill();
      break;
    }

    case 'db_cylinder':
      drawCylinder(ctx, x, y, w, h, st);
      break;

    case 'db_store': {
      drawCylinder(ctx, x, y, w, h, st);
      ctx.beginPath();
      ctx.ellipse(x + w / 2, y + h * 0.44, w / 2, Math.min(h * 0.12, 14), 0, 0, Math.PI);
      strokeOnly(ctx, st);
      break;
    }

    case 'line':
    case 'arrow': {
      const my = y + h / 2;
      ctx.beginPath();
      ctx.moveTo(x, my);
      ctx.lineTo(x + w, my);
      strokeOnly(ctx, st);
      if (kind === 'arrow') {
        const ah = Math.min(12, Math.max(6, w * 0.12));
        ctx.beginPath();
        ctx.moveTo(x + w - ah, my - ah * 0.6);
        ctx.lineTo(x + w, my);
        ctx.lineTo(x + w - ah, my + ah * 0.6);
        strokeOnly(ctx, st);
      }
      break;
    }

    case 'callout': {
      const bh = h * 0.78;
      const r = Math.min(10, w * 0.12, bh * 0.2);
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + bh - r);
      ctx.quadraticCurveTo(x + w, y + bh, x + w - r, y + bh);
      ctx.lineTo(x + w * 0.42, y + bh);
      ctx.lineTo(x + w * 0.22, y + h);
      ctx.lineTo(x + w * 0.24, y + bh);
      ctx.lineTo(x + r, y + bh);
      ctx.quadraticCurveTo(x, y + bh, x, y + bh - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'star': {
      const cx = x + w / 2, cy = y + h / 2;
      const rxO = w * 0.5, ryO = h * 0.5;
      const rxI = w * 0.21, ryI = h * 0.21;
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = (i * Math.PI) / 5 - Math.PI / 2;
        const rx = i % 2 === 0 ? rxO : rxI;
        const ry = i % 2 === 0 ? ryO : ryI;
        const px = cx + Math.cos(a) * rx;
        const py = cy + Math.sin(a) * ry;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'arrow_right': {
      const top = y + h * 0.28, bot = y + h * 0.72, hx = x + w * 0.56;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(hx, top);
      ctx.lineTo(hx, y);
      ctx.lineTo(x + w, y + h / 2);
      ctx.lineTo(hx, y + h);
      ctx.lineTo(hx, bot);
      ctx.lineTo(x, bot);
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'arrow_left': {
      const top = y + h * 0.28, bot = y + h * 0.72, hx = x + w * 0.44;
      ctx.beginPath();
      ctx.moveTo(x, y + h / 2);
      ctx.lineTo(hx, y);
      ctx.lineTo(hx, top);
      ctx.lineTo(x + w, top);
      ctx.lineTo(x + w, bot);
      ctx.lineTo(hx, bot);
      ctx.lineTo(hx, y + h);
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'arrow_double': {
      const top = y + h * 0.28, bot = y + h * 0.72;
      const lx = x + w * 0.34, rx = x + w * 0.66;
      ctx.beginPath();
      ctx.moveTo(x, y + h / 2);
      ctx.lineTo(lx, y);
      ctx.lineTo(lx, top);
      ctx.lineTo(rx, top);
      ctx.lineTo(rx, y);
      ctx.lineTo(x + w, y + h / 2);
      ctx.lineTo(rx, y + h);
      ctx.lineTo(rx, bot);
      ctx.lineTo(lx, bot);
      ctx.lineTo(lx, y + h);
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'pentagon':
    case 'hexagon':
    case 'octagon': {
      const sides = kind === 'pentagon' ? 5 : kind === 'hexagon' ? 6 : 8;
      const cx = x + w / 2, cy = y + h / 2, rx = w / 2, ry = h / 2;
      const offset = kind === 'octagon' ? -Math.PI / 8 : -Math.PI / 2;
      ctx.beginPath();
      for (let i = 0; i < sides; i++) {
        const a = offset + (i * 2 * Math.PI) / sides;
        const px = cx + Math.cos(a) * rx;
        const py = cy + Math.sin(a) * ry;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'predefined_process': {
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      fillStrokeCurrent(ctx, st);
      const lx = x + w * 0.18, rx = x + w * 0.82;
      ctx.beginPath();
      ctx.moveTo(lx, y);
      ctx.lineTo(lx, y + h);
      ctx.moveTo(rx, y);
      ctx.lineTo(rx, y + h);
      strokeOnly(ctx, st);
      break;
    }

    case 'trapezoid': {
      const k = w * 0.18;
      ctx.beginPath();
      ctx.moveTo(x + k, y);
      ctx.lineTo(x + w - k, y);
      ctx.lineTo(x + w, y + h);
      ctx.lineTo(x, y + h);
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'cross': {
      const x1 = x + w * 0.33, x2 = x + w * 0.67;
      const y1 = y + h * 0.33, y2 = y + h * 0.67;
      ctx.beginPath();
      ctx.moveTo(x1, y);
      ctx.lineTo(x2, y);
      ctx.lineTo(x2, y1);
      ctx.lineTo(x + w, y1);
      ctx.lineTo(x + w, y2);
      ctx.lineTo(x2, y2);
      ctx.lineTo(x2, y + h);
      ctx.lineTo(x1, y + h);
      ctx.lineTo(x1, y2);
      ctx.lineTo(x, y2);
      ctx.lineTo(x, y1);
      ctx.lineTo(x1, y1);
      ctx.closePath();
      fillStrokeCurrent(ctx, st);
      break;
    }

    case 'brace_left': {
      const mx = x + w * 0.45, cy = y + h / 2;
      ctx.beginPath();
      ctx.moveTo(x + w, y);
      ctx.quadraticCurveTo(mx, y, mx, y + h * 0.25);
      ctx.lineTo(mx, cy - h * 0.08);
      ctx.quadraticCurveTo(mx, cy, x, cy);
      ctx.quadraticCurveTo(mx, cy, mx, cy + h * 0.08);
      ctx.lineTo(mx, y + h - h * 0.25);
      ctx.quadraticCurveTo(mx, y + h, x + w, y + h);
      strokeOnly(ctx, st);
      break;
    }

    case 'brace_right': {
      const mx = x + w * 0.55, cy = y + h / 2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(mx, y, mx, y + h * 0.25);
      ctx.lineTo(mx, cy - h * 0.08);
      ctx.quadraticCurveTo(mx, cy, x + w, cy);
      ctx.quadraticCurveTo(mx, cy, mx, cy + h * 0.08);
      ctx.lineTo(mx, y + h - h * 0.25);
      ctx.quadraticCurveTo(mx, y + h, x, y + h);
      strokeOnly(ctx, st);
      break;
    }

    default: {
      roundRect(ctx, x, y, w, h, st.radius ?? 0);
      fillStrokeCurrent(ctx, st);
      break;
    }
  }

  const label = s.text ?? findLibraryItem(kind)?.label;
  if (label) drawLabelText(ctx, s, label, 6);
}

