import { findLibraryItem, type Shape, type Style } from '@wb/shared';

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

    default: {
      roundRect(ctx, x, y, w, h, st.radius ?? 0);
      fillStrokeCurrent(ctx, st);
      break;
    }
  }

  const label = s.text ?? findLibraryItem(kind)?.label;
  if (label) drawLabelText(ctx, s, label, 6);
}

