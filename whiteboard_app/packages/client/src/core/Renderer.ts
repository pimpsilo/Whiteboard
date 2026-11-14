import {
  worldToScreen,
  portPoint,
  PORTS,
  tableGrid,
  type Shape,
  type Style,
  type Viewport,
  type Bounds,
  type Port,
  type ConnectorEnd,
} from '@wb/shared';
import type { Editor } from './Editor.js';
import { renderShapesToPng, type PngExportOptions } from '../render/pngExport.js';
import { drawLibraryShapeCanvas } from '../render/libraryCanvas.js';

/** Screen-space furniture sizes (constant on-screen, NOT scaled by zoom). */
const HANDLE_PX = 8;          // resize handle square side
const PORT_PX = 7;            // connector snap-point radius
const ROTATE_OFFSET_PX = 22;  // rotate handle distance above top edge
const CURSOR_PX = 14;         // remote cursor arrow size

/**
 * Two stacked canvases:
 *   scene   — all content; redrawn only when a shape/viewport changes (dirty flag, not a timer)
 *   overlay — selections, handles, marquee, snap guides, remote cursors; redrawn during gestures
 * Both are device-pixel-ratio aware (or Retina users get blur).
 *
 * All world→screen mapping goes through the shared transform (`worldToScreen`) — either directly
 * (overlay furniture, drawn in screen space) or by programming the scene context with the exact
 * same affine matrix so shapes can be authored in world coordinates. There is ONE transform.
 */
export class Renderer {
  scene: HTMLCanvasElement; overlay: HTMLCanvasElement;
  private sctx: CanvasRenderingContext2D; private octx: CanvasRenderingContext2D;
  private dpr = 1;
  private cssW = 0; private cssH = 0;
  private ro: ResizeObserver;
  private dprMedia: MediaQueryList | null = null;
  private onDprChange = () => { this.resize(); this.watchDpr(); };

  constructor(private host: HTMLElement, private editor: Editor) {
    this.scene = this.mkCanvas(1); this.overlay = this.mkCanvas(2);
    this.sctx = this.scene.getContext('2d')!; this.octx = this.overlay.getContext('2d')!;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.watchDpr();
  }

  private watchDpr() {
    this.dprMedia?.removeEventListener('change', this.onDprChange);
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      this.dprMedia = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      this.dprMedia.addEventListener('change', this.onDprChange);
    }
  }

  destroy() {
    this.ro.disconnect();
    this.dprMedia?.removeEventListener('change', this.onDprChange);
    this.dprMedia = null;
    this.scene.remove();
    this.overlay.remove();
  }
  private mkCanvas(z: number) {
    const c = document.createElement('canvas');
    Object.assign(c.style, { position: 'absolute', inset: '0', zIndex: String(z) });
    // overlay must pass pointer events through to the stage; the stage owns input.
    c.style.pointerEvents = 'none';
    this.host.appendChild(c); return c;
  }
  private resize() {
    const dpr = window.devicePixelRatio || 1, w = this.host.clientWidth, h = this.host.clientHeight;
    this.dpr = dpr; this.cssW = w; this.cssH = h;
    for (const [c, ctx] of [[this.scene, this.sctx], [this.overlay, this.octx]] as const) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
      c.style.width = w + 'px'; c.style.height = h + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    this.editor.markScene(); this.editor.markOverlay();
  }

  /** World bounds currently visible (shared transform), used for viewport culling. */
  private viewportWorldBounds(): Bounds {
    const vp = this.editor.viewport;
    const tl = { x: vp.scrollX, y: vp.scrollY };
    const br = { x: vp.scrollX + this.cssW / vp.zoom, y: vp.scrollY + this.cssH / vp.zoom };
    return { x0: tl.x, y0: tl.y, x1: br.x, y1: br.y };
  }

  /** Program the scene/overlay context so world coordinates map exactly like worldToScreen. */
  private applyWorldTransform(ctx: CanvasRenderingContext2D) {
    const vp = this.editor.viewport, d = this.dpr, z = vp.zoom;
    // deviceX = dpr * (wx - scrollX) * zoom  =>  a = dpr*zoom, e = -dpr*zoom*scrollX
    ctx.setTransform(d * z, 0, 0, d * z, -d * z * vp.scrollX, -d * z * vp.scrollY);
  }
  private resetScreenTransform(ctx: CanvasRenderingContext2D) {
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  // ------------------------------------------------------------------ SCENE
  drawScene() {
    const ctx = this.sctx, vp = this.editor.viewport;
    this.resetScreenTransform(ctx);
    ctx.clearRect(0, 0, this.cssW, this.cssH);

    // Moleskine-style notebook background or custom color.
    const bg = this.editor.background || 'plain';
    const isPattern = bg === 'plain' || bg === 'ruled' || bg === 'dotted' || bg === 'graph';
    ctx.fillStyle = isPattern ? '#fdfbf7' : bg;
    ctx.fillRect(0, 0, this.cssW, this.cssH);

    // Cull to visible via the shared SpatialIndex (O(visible), not O(total)).
    const area = this.viewportWorldBounds();
    const visible = this.editor.index.query(area);

    this.applyWorldTransform(ctx);
    if (isPattern && bg !== 'plain') {
      this.drawNotebookPattern(ctx, bg, area, vp.zoom);
    }
    // Array order = z-order. Sort only the visible subset by z-index.
    const visibleShapes: Shape[] = [];
    for (const id of visible) {
      const s = this.editor.getShape(id);
      if (s) visibleShapes.push(s);
    }
    visibleShapes.sort((a, b) => {
      const tier = (s: Shape) => (s.type === 'frame' ? 0 : s.type === 'table' ? 1 : 2);
      const td = tier(a) - tier(b);
      if (td !== 0) return td;
      return this.editor.zIndexOf(a.id) - this.editor.zIndexOf(b.id);
    });
    for (const s of visibleShapes) {
      this.drawShape(ctx, s, vp);
    }
  }

  private drawNotebookPattern(
    ctx: CanvasRenderingContext2D,
    kind: 'ruled' | 'dotted' | 'graph',
    area: Bounds,
    zoom: number,
  ) {
    let step = kind === 'ruled' ? 28 : 24;
    while (step * zoom < 8) step *= 2;
    const xStart = Math.floor(area.x0 / step) * step;
    const yStart = Math.floor(area.y0 / step) * step;
    const invZ = 1 / Math.max(0.05, zoom);

    ctx.save();
    if (kind === 'ruled') {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.38)';
      ctx.lineWidth = invZ;
      ctx.beginPath();
      for (let y = yStart; y <= area.y1; y += step) {
        ctx.moveTo(area.x0, y);
        ctx.lineTo(area.x1, y);
      }
      ctx.stroke();
    } else if (kind === 'dotted') {
      ctx.fillStyle = 'rgba(100, 116, 139, 0.34)';
      const r = Math.min(1.25 * invZ, step * 0.06);
      for (let x = xStart; x <= area.x1; x += step) {
        for (let y = yStart; y <= area.y1; y += step) {
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (kind === 'graph') {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
      ctx.lineWidth = invZ;
      ctx.beginPath();
      for (let x = xStart; x <= area.x1; x += step) {
        ctx.moveTo(x, area.y0);
        ctx.lineTo(x, area.y1);
      }
      for (let y = yStart; y <= area.y1; y += step) {
        ctx.moveTo(area.x0, y);
        ctx.lineTo(area.x1, y);
      }
      ctx.stroke();

      const major = step * 5;
      const mxStart = Math.floor(area.x0 / major) * major;
      const myStart = Math.floor(area.y0 / major) * major;
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.35)';
      ctx.beginPath();
      for (let x = mxStart; x <= area.x1; x += major) {
        ctx.moveTo(x, area.y0);
        ctx.lineTo(x, area.y1);
      }
      for (let y = myStart; y <= area.y1; y += major) {
        ctx.moveTo(area.x0, y);
        ctx.lineTo(area.x1, y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawShape(ctx: CanvasRenderingContext2D, s: Shape, vp: Viewport) {
    ctx.save();
    ctx.globalAlpha = clamp01(s.style.opacity);
    // Rotation is DEGREES in the model (Decision 3); convert to radians only here, about center.
    if (s.rotation) {
      const cx = s.x + s.width / 2, cy = s.y + s.height / 2;
      ctx.translate(cx, cy); ctx.rotate((s.rotation * Math.PI) / 180); ctx.translate(-cx, -cy);
    }
    switch (s.type) {
      case 'rect': this.pathRect(ctx, s); this.fillStroke(ctx, s); this.drawLabel(ctx, s); break;
      case 'ellipse': this.pathEllipse(ctx, s); this.fillStroke(ctx, s); this.drawLabel(ctx, s); break;
      case 'diamond': this.pathDiamond(ctx, s); this.fillStroke(ctx, s); this.drawLabel(ctx, s); break;
      case 'triangle': this.pathTriangle(ctx, s); this.fillStroke(ctx, s); this.drawLabel(ctx, s); break;
      case 'line': this.drawLine(ctx, s, false); break;
      case 'arrow': this.drawLine(ctx, s, true); break;
      case 'sticky': this.drawSticky(ctx, s); break;
      case 'text': this.drawTextBlock(ctx, s); break;
      case 'frame': this.drawFrame(ctx, s); break;
      case 'image': this.drawImage(ctx, s); break;
      case 'table': this.drawTable(ctx, s); break;
      case 'connector': this.drawConnector(ctx, s); break;
      case 'shape': this.drawLibraryShape(ctx, s); break;
      case 'group': /* groups are logical; children render themselves */ break;
      default: this.pathRect(ctx, s); this.fillStroke(ctx, s); this.drawLabel(ctx, s); break;
    }
    ctx.restore();
  }

  // ---- primitive paths (world coords) ----
  private pathRect(ctx: CanvasRenderingContext2D, s: Shape) {
    const r = Math.max(0, Math.min(s.style.radius ?? 0, Math.min(s.width, s.height) / 2));
    ctx.beginPath();
    if (r > 0) roundRectPath(ctx, s.x, s.y, s.width, s.height, r);
    else ctx.rect(s.x, s.y, s.width, s.height);
  }
  private pathEllipse(ctx: CanvasRenderingContext2D, s: Shape) {
    ctx.beginPath();
    ctx.ellipse(s.x + s.width / 2, s.y + s.height / 2, Math.abs(s.width / 2), Math.abs(s.height / 2), 0, 0, Math.PI * 2);
  }
  private pathDiamond(ctx: CanvasRenderingContext2D, s: Shape) {
    const mx = s.x + s.width / 2, my = s.y + s.height / 2;
    ctx.beginPath();
    ctx.moveTo(mx, s.y); ctx.lineTo(s.x + s.width, my); ctx.lineTo(mx, s.y + s.height); ctx.lineTo(s.x, my); ctx.closePath();
  }
  private pathTriangle(ctx: CanvasRenderingContext2D, s: Shape) {
    ctx.beginPath();
    ctx.moveTo(s.x + s.width / 2, s.y); ctx.lineTo(s.x + s.width, s.y + s.height); ctx.lineTo(s.x, s.y + s.height); ctx.closePath();
  }
  private pathParallelogram(ctx: CanvasRenderingContext2D, s: Shape) {
    const k = s.width * 0.22;
    ctx.beginPath();
    ctx.moveTo(s.x + k, s.y); ctx.lineTo(s.x + s.width, s.y);
    ctx.lineTo(s.x + s.width - k, s.y + s.height); ctx.lineTo(s.x, s.y + s.height); ctx.closePath();
  }

  /** Apply fill + stroke (respecting strokeWidth/strokeStyle/0=no-border). */
  private fillStroke(ctx: CanvasRenderingContext2D, s: Shape) {
    const st = s.style;
    if (st.fill && st.fill !== 'none') { ctx.fillStyle = st.fill; ctx.fill(); }
    if (st.strokeWidth > 0 && st.stroke && st.stroke !== 'none') {
      ctx.lineWidth = st.strokeWidth;
      applyDash(ctx, st);
      ctx.strokeStyle = st.stroke; ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  private drawLine(ctx: CanvasRenderingContext2D, s: Shape, arrow: boolean) {
    const st = s.style;
    const x0 = s.x, y0 = s.y, x1 = s.x + s.width, y1 = s.y + s.height;
    ctx.lineWidth = st.strokeWidth > 0 ? st.strokeWidth : 1.5;
    ctx.strokeStyle = (st.stroke && st.stroke !== 'none') ? st.stroke : st.textColor;
    applyDash(ctx, st);
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    ctx.setLineDash([]);
    if (arrow) this.arrowHead(ctx, x0, y0, x1, y1, ctx.strokeStyle as string, ctx.lineWidth);
  }

  private arrowHead(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color: string, lw: number) {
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

  private drawSticky(ctx: CanvasRenderingContext2D, s: Shape) {
    const st = s.style;
    // subtle shadow for the classic sticky look
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.18)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 2;
    ctx.fillStyle = st.fill || '#fff6b8';
    ctx.beginPath(); ctx.rect(s.x, s.y, s.width, s.height); ctx.fill();
    ctx.restore();
    if (st.strokeWidth > 0 && st.stroke && st.stroke !== 'none') {
      ctx.lineWidth = st.strokeWidth; applyDash(ctx, st); ctx.strokeStyle = st.stroke;
      ctx.strokeRect(s.x, s.y, s.width, s.height); ctx.setLineDash([]);
    }
    this.drawLabel(ctx, s, 8);
  }

  private drawTextBlock(ctx: CanvasRenderingContext2D, s: Shape) {
    // free text: no box, just text (optional faint border handled by style.strokeWidth)
    if (s.style.strokeWidth > 0 && s.style.stroke && s.style.stroke !== 'none') {
      ctx.lineWidth = s.style.strokeWidth; applyDash(ctx, s.style); ctx.strokeStyle = s.style.stroke;
      ctx.strokeRect(s.x, s.y, s.width, s.height); ctx.setLineDash([]);
    }
    this.drawLabel(ctx, s, 4);
  }

  private drawFrame(ctx: CanvasRenderingContext2D, s: Shape) {
    const st = s.style;
    ctx.fillStyle = st.fill || 'rgba(255,255,255,0.35)';
    ctx.fillRect(s.x, s.y, s.width, s.height);
    ctx.lineWidth = st.strokeWidth > 0 ? st.strokeWidth : 1.5;
    ctx.strokeStyle = st.stroke && st.stroke !== 'none' ? st.stroke : '#8993a4';
    applyDash(ctx, st);
    ctx.strokeRect(s.x, s.y, s.width, s.height);
    ctx.setLineDash([]);
    // Frame title outside above the top-left edge, rescaled by 1/zoom so it stays readable.
    const title = s.text || s.name || 'Frame';
    const zoom = Math.max(0.05, this.editor.viewport.zoom);
    const fh = Math.min(Math.max(13 / zoom, 11), 120);
    ctx.font = `600 ${fh}px Inter, sans-serif`;
    ctx.textBaseline = 'bottom'; ctx.textAlign = 'left';
    ctx.fillStyle = '#5e6c84';
    ctx.fillText(title, s.x, s.y - 4 / zoom);
  }

  private drawImage(ctx: CanvasRenderingContext2D, s: Shape) {
    const img = s.assetId ? this.editor.getImage(s.assetId) : undefined;
    if (img && img.complete && img.naturalWidth > 0) {
      try { ctx.drawImage(img, s.x, s.y, s.width, s.height); return; } catch { /* fall through to placeholder */ }
    }
    // placeholder box while the asset loads / is missing
    ctx.fillStyle = '#eef1f5'; ctx.fillRect(s.x, s.y, s.width, s.height);
    ctx.strokeStyle = '#c1c7d0'; ctx.lineWidth = 1; ctx.strokeRect(s.x, s.y, s.width, s.height);
    ctx.fillStyle = '#97a0af';
    ctx.font = `12px Inter, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('🖼 image', s.x + s.width / 2, s.y + s.height / 2);
  }

  private drawTable(ctx: CanvasRenderingContext2D, s: Shape) {
    const st = s.style;
    ctx.fillStyle = st.fill || '#ffffff'; ctx.fillRect(s.x, s.y, s.width, s.height);
    const { rows, cols, xs, ys } = tableGrid(s);
    ctx.strokeStyle = st.stroke && st.stroke !== 'none' ? st.stroke : '#c1c7d0';
    ctx.lineWidth = st.strokeWidth > 0 ? st.strokeWidth : 1;
    ctx.beginPath();
    for (let c = 0; c <= cols; c++) { ctx.moveTo(xs[c], s.y); ctx.lineTo(xs[c], s.y + s.height); }
    for (let r = 0; r <= rows; r++) { ctx.moveTo(s.x, ys[r]); ctx.lineTo(s.x + s.width, ys[r]); }
    ctx.stroke();
    ctx.fillStyle = st.textColor; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.font = fontOf(st);
    if (s.cells) for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const cw = xs[c + 1] - xs[c];
      const rh = ys[r + 1] - ys[r];
      const txt = s.cells[r]?.[c]; if (txt) ctx.fillText(txt, xs[c] + 4, ys[r] + rh / 2, Math.max(4, cw - 8));
    }
  }

  /** Connector drawn in world space; endpoints resolved via shared portPoint()/free coords. */
  private drawConnector(ctx: CanvasRenderingContext2D, s: Shape) {
    const a = this.resolveEnd(s.from); const b = this.resolveEnd(s.to);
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
    this.arrowHead(ctx, a.x, a.y, b.x, b.y, ctx.strokeStyle as string, ctx.lineWidth);
    const label = s.label || s.text;
    if (label) {
      ctx.fillStyle = st.textColor; ctx.font = fontOf(st);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, (a.x + b.x) / 2, (a.y + b.y) / 2);
    }
  }

  private resolveEnd(e?: ConnectorEnd): { x: number; y: number } | null {
    if (!e) return null;
    if (e.shapeId) {
      const t = this.editor.getShape(e.shapeId);
      if (t) return portPoint(t, (e.port ?? 'C') as Port);
    }
    if (e.x != null && e.y != null) return { x: e.x, y: e.y };
    return null;
  }

  /** Library-shape rendering matching `render/shapeSvg.ts` silhouettes. */
  private drawLibraryShape(ctx: CanvasRenderingContext2D, s: Shape) {
    drawLibraryShapeCanvas(ctx, s, (c, shape, text, pad) => this.drawLabelText(c, shape, text, pad));
  }

  private drawCylinder(ctx: CanvasRenderingContext2D, s: Shape) {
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
    // top ellipse
    ctx.beginPath(); ctx.ellipse(s.x + s.width / 2, s.y + ry, s.width / 2, ry, 0, 0, Math.PI * 2);
    if (st.strokeWidth > 0) ctx.stroke();
    ctx.setLineDash([]);
  }

  // ---- text ----
  private drawLabel(ctx: CanvasRenderingContext2D, s: Shape, pad = 6) {
    if (s.text) this.drawLabelText(ctx, s, s.text, pad);
  }
  private drawLabelText(ctx: CanvasRenderingContext2D, s: Shape, text: string, pad: number) {
    const st = s.style;
    ctx.fillStyle = st.textColor;
    ctx.font = fontOf(st);
    ctx.textBaseline = 'middle';
    const align = st.align;
    ctx.textAlign = align;
    const maxW = Math.max(0, s.width - pad * 2);
    const lines = wrapText(ctx, text, maxW);
    const lh = st.fontSize * 1.25;
    const total = lines.length * lh;
    let y = s.y + s.height / 2 - total / 2 + lh / 2;
    const x = align === 'left' ? s.x + pad : align === 'right' ? s.x + s.width - pad : s.x + s.width / 2;
    for (const ln of lines) { ctx.fillText(ln, x, y, maxW || undefined); y += lh; }
  }

  // ------------------------------------------------------------------ OVERLAY
  drawOverlay() {
    const ctx = this.octx, vp = this.editor.viewport, ed = this.editor, psm = ed.input;
    this.resetScreenTransform(ctx);
    ctx.clearRect(0, 0, this.cssW, this.cssH);

    // 1) hover ports (connector snap points) — constant on-screen size
    if (ed.hoverShapeId) {
      const hs = ed.getShape(ed.hoverShapeId);
      if (hs) this.drawPorts(ctx, hs, vp);
    }

    // 2) selection outlines + resize handles
    const sel = [...ed.selection].map((id) => ed.getShape(id)).filter(Boolean) as Shape[];
    for (const s of sel) this.drawSelectionOutline(ctx, s, vp);
    const selBounds = ed.selectionBoundsWorld();
    if (selBounds && ed.activeTool !== 'connector') this.drawResizeHandles(ctx, selBounds, vp);

    // 3) live marquee (world bounds -> screen)
    if (psm && psm.marqueeWorld) this.drawMarquee(ctx, psm.marqueeWorld, vp);

    // 4) connector draft line
    if (psm && psm.connectDraft) {
      const a = worldToScreen(vp, psm.connectDraft.from.x, psm.connectDraft.from.y);
      const b = worldToScreen(vp, psm.connectDraft.to.x, psm.connectDraft.to.y);
      ctx.strokeStyle = '#5b9bf7'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
    }

    // 4b) snap alignment guides
    if (ed.snapGuides.length > 0) {
      ctx.save();
      ctx.strokeStyle = '#ec4899';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      for (const g of ed.snapGuides) {
        const sp = worldToScreen(vp, g.axis === 'x' ? g.pos : 0, g.axis === 'y' ? g.pos : 0);
        ctx.beginPath();
        if (g.axis === 'x') {
          ctx.moveTo(Math.round(sp.x) + 0.5, 0);
          ctx.lineTo(Math.round(sp.x) + 0.5, this.cssH);
        } else {
          ctx.moveTo(0, Math.round(sp.y) + 0.5);
          ctx.lineTo(this.cssW, Math.round(sp.y) + 0.5);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    // 5) remote presence cursors + selections (ephemeral; drawn only, never persisted)
    this.drawPresence(ctx, vp);
  }

  private drawSelectionOutline(ctx: CanvasRenderingContext2D, s: Shape, vp: Viewport) {
    ctx.save();
    const cx = s.x + s.width / 2, cy = s.y + s.height / 2;
    const c = worldToScreen(vp, cx, cy);
    ctx.translate(c.x, c.y);
    if (s.rotation) ctx.rotate((s.rotation * Math.PI) / 180);
    const w = s.width * vp.zoom, h = s.height * vp.zoom;
    ctx.strokeStyle = '#2b7fff'; ctx.lineWidth = 1.5; ctx.setLineDash([]);
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    ctx.restore();
  }

  private drawResizeHandles(ctx: CanvasRenderingContext2D, b: Bounds, vp: Viewport) {
    const tl = worldToScreen(vp, b.x0, b.y0), br = worldToScreen(vp, b.x1, b.y1);
    const xs = [tl.x, (tl.x + br.x) / 2, br.x];
    const ys = [tl.y, (tl.y + br.y) / 2, br.y];
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#2b7fff'; ctx.lineWidth = 1.5;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      if (i === 1 && j === 1) continue; // skip center
      this.handleSquare(ctx, xs[i], ys[j]);
    }
    // rotate handle above top-center
    const rx = (tl.x + br.x) / 2, ry = tl.y - ROTATE_OFFSET_PX;
    ctx.beginPath(); ctx.moveTo(rx, tl.y); ctx.lineTo(rx, ry); ctx.stroke();
    ctx.beginPath(); ctx.arc(rx, ry, HANDLE_PX / 2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
  private handleSquare(ctx: CanvasRenderingContext2D, x: number, y: number) {
    ctx.beginPath(); ctx.rect(x - HANDLE_PX / 2, y - HANDLE_PX / 2, HANDLE_PX, HANDLE_PX); ctx.fill(); ctx.stroke();
  }

  private drawPorts(ctx: CanvasRenderingContext2D, s: Shape, vp: Viewport) {
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#5b9bf7'; ctx.lineWidth = 1.5;
    for (const p of PORTS) {
      const wp = portPoint(s, p); const sp = worldToScreen(vp, wp.x, wp.y);
      ctx.beginPath(); ctx.arc(sp.x, sp.y, PORT_PX / 2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
  }

  private drawMarquee(ctx: CanvasRenderingContext2D, b: Bounds, vp: Viewport) {
    const tl = worldToScreen(vp, b.x0, b.y0), br = worldToScreen(vp, b.x1, b.y1);
    ctx.fillStyle = 'rgba(43,127,255,0.08)'; ctx.strokeStyle = '#2b7fff'; ctx.lineWidth = 1;
    ctx.setLineDash([4, 2]);
    ctx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
    ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
    ctx.setLineDash([]);
  }

  private drawPresence(ctx: CanvasRenderingContext2D, vp: Viewport) {
    const pm = this.editor.presence;
    if (!pm) return;
    for (const p of pm.peers.values()) {
      // remote selections
      if (p.selection) for (const id of p.selection) {
        const s = this.editor.getShape(id); if (!s) continue;
        const tl = worldToScreen(vp, s.x, s.y);
        ctx.strokeStyle = p.color; ctx.lineWidth = 1.5; ctx.setLineDash([3, 2]);
        ctx.strokeRect(tl.x, tl.y, s.width * vp.zoom, s.height * vp.zoom); ctx.setLineDash([]);
      }
      // remote cursor (interpolated position is maintained by PresenceManager; we just draw it)
      const cur = (pm.renderCursor ? pm.renderCursor(p.userId) : p.cursor);
      if (cur) {
        const sp = worldToScreen(vp, cur.x, cur.y);
        this.drawCursor(ctx, sp.x, sp.y, p.color, p.name);
      }
    }
  }

  private drawCursor(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, name: string) {
    ctx.save();
    ctx.fillStyle = color; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + CURSOR_PX);
    ctx.lineTo(x + CURSOR_PX * 0.3, y + CURSOR_PX * 0.72);
    ctx.lineTo(x + CURSOR_PX * 0.52, y + CURSOR_PX * 1.15);
    ctx.lineTo(x + CURSOR_PX * 0.68, y + CURSOR_PX * 1.08);
    ctx.lineTo(x + CURSOR_PX * 0.46, y + CURSOR_PX * 0.64);
    ctx.lineTo(x + CURSOR_PX * 0.8, y + CURSOR_PX * 0.64);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    if (name) {
      ctx.font = '11px Inter, sans-serif'; ctx.textBaseline = 'top'; ctx.textAlign = 'left';
      const w = ctx.measureText(name).width + 8;
      ctx.fillStyle = color; ctx.fillRect(x + 10, y + 12, w, 15);
      ctx.fillStyle = '#ffffff'; ctx.fillText(name, x + 14, y + 14);
    }
    ctx.restore();
  }

  // ------------------------------------------------------------------ PNG export (feature 9 & 13)
  /**
   * Render the given shapes to a PNG Blob on an OFFSCREEN canvas at export resolution (never the
   * on-screen viewport). Delegates the heavy raster to {@link renderShapesToPng} (shared draw
   * paths), passing the editor's decoded image cache and boardId so image shapes resolve. Used by
   * the export menu for selection / frame / whole-board PNG. The underlying helper uses an
   * OffscreenCanvas (falling back to a detached <canvas> + toBlob/toDataURL) so output size is
   * independent of the current zoom.
   */
  async exportPng(shapes: Shape[], opts: PngExportOptions = {}): Promise<Blob> {
    const images = new Map<string, CanvasImageSource>();
    for (const s of shapes) {
      if (s.type === 'image' && s.assetId) {
        const img = this.editor.getImage(s.assetId);
        if (img) images.set(s.assetId, img);
      }
    }
    return renderShapesToPng(shapes, { boardId: this.editor.boardId, images, ...opts }, this.editor.shapes);
  }
}

// --------------------------------------------------------------------- helpers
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
/** Greedy word-wrap against a world-space max width (0/undefined => single line). */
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
