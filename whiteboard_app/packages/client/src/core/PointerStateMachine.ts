import { PORTS, portPoint, tableGrid, worldToScreen, type Point, type Bounds, type Port, type Shape } from '@wb/shared';
import type { Editor, HandleId, Tool } from './Editor.js';

export type Mode = 'idle' | 'drawing' | 'panning' | 'marquee' | 'dragging' | 'resizing' | 'resizingTable' | 'connecting' | 'copystyle';

/** Screen-space pick tolerances (constant on-screen; world math divides by zoom where needed). */
const HANDLE_HIT_PX = 10;
const PORT_HIT_PX = 10;

interface ActivePointer { id: number; sx: number; sy: number; }

/**
 * Explicit pointer state machine (no boolean soup). Uses setPointerCapture so drags survive
 * leaving the canvas. Two-finger pinch tracks both pointers (center + distance ratio) and feeds
 * the SAME shared zoom code via Editor.zoomAroundScreen. Pointermove only mutates transient state
 * and flips dirty flags — it NEVER draws (the rAF loop in Editor draws). Object mutation is emitted
 * as intents to the Editor (B4 owns the logic); this machine only computes geometry + transitions.
 */
export class PointerStateMachine {
  mode: Mode = 'idle';

  /** Live marquee rectangle in WORLD coords (Renderer reads this to draw the overlay). */
  marqueeWorld: Bounds | null = null;
  /** Live connector draft endpoints in WORLD coords (Renderer reads this). */
  connectDraft: { from: Point; to: Point } | null = null;

  // transient gesture state
  private pointers = new Map<number, ActivePointer>();
  private start: Point | null = null;         // world point where the gesture began
  private startScreen: { x: number; y: number } | null = null;
  private last: { x: number; y: number } | null = null; // last screen point (panning delta)
  private activeHandle: HandleId | null = null;
  private tableDivider: { shapeId: string; axis: 'col' | 'row'; index: number; prevFracs: number[] } | null = null;
  private connectFrom: { shapeId?: string; port?: Port; world: Point } | null = null;
  private additive = false;

  // pinch state
  private pinchStartDist = 0;
  private pinchStartZoom = 1;

  private handleDown = (e: PointerEvent) => this.onDown(e);
  private handleMove = (e: PointerEvent) => this.onMove(e);
  private handleUp = (e: PointerEvent) => this.onUp(e);
  private handleDblClick = (e: MouseEvent) => this.onDblClick(e);

  constructor(private stage: HTMLElement, private editor: Editor) {
    stage.addEventListener('pointerdown', this.handleDown);
    stage.addEventListener('pointermove', this.handleMove);
    stage.addEventListener('pointerup', this.handleUp);
    stage.addEventListener('pointercancel', this.handleUp);
    stage.addEventListener('dblclick', this.handleDblClick);
    // prevent browser touch gestures (pinch-zoom the page) from stealing input
    stage.style.touchAction = 'none';
  }

  destroy() {
    this.stage.removeEventListener('pointerdown', this.handleDown);
    this.stage.removeEventListener('pointermove', this.handleMove);
    this.stage.removeEventListener('pointerup', this.handleUp);
    this.stage.removeEventListener('pointercancel', this.handleUp);
    this.stage.removeEventListener('dblclick', this.handleDblClick);
    this.pointers.clear();
  }

  // ----------------------------------------------------------------- helpers
  private stagePoint(e: { clientX: number; clientY: number }): { x: number; y: number } {
    const r = this.stage.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  private toolCreate(): { type: Shape['type']; kind?: string } | null {
    const t = this.editor.activeTool as Tool;
    if (t === 'sticky' || t === 'text' || t === 'frame' || t === 'table') return { type: t };
    return (typeof t === 'object' && 'create' in t) ? { type: t.create, kind: t.kind } : null;
  }

  private onDblClick(e: MouseEvent) {
    if (e.target !== this.stage && e.target !== this.editor.renderer.scene && e.target !== this.editor.renderer.overlay) return;
    const sp = this.stagePoint(e);
    const world = this.editor.toWorld(sp.x, sp.y);
    const hit = this.editor.hitTest(world);
    if (!hit || hit.type === 'image' || hit.type === 'group') return;
    this.editor.selection.clear();
    this.editor.selection.add(hit.id);
    this.editor.markOverlay();
    let cell: { row: number; col: number } | undefined;
    if (hit.type === 'table') {
      const { rows, cols, xs, ys } = tableGrid(hit);
      let col = cols - 1;
      for (let c = 0; c < cols; c++) { if (world.x <= xs[c + 1]) { col = c; break; } }
      let row = rows - 1;
      for (let r = 0; r < rows; r++) { if (world.y <= ys[r + 1]) { row = r; break; } }
      cell = { row, col };
    }
    try { window.dispatchEvent(new CustomEvent('wb:begin-text-edit', { detail: { id: hit.id, cell } })); } catch { /* non-DOM */ }
  }

  /** Which selection handle (if any) is under a screen point — constant on-screen tolerance. */
  private hitHandle(sx: number, sy: number): HandleId | null {
    const b = this.editor.selectionBoundsWorld();
    if (!b) return null;
    const vp = this.editor.viewport;
    const tl = worldToScreen(vp, b.x0, b.y0), br = worldToScreen(vp, b.x1, b.y1);
    const mx = (tl.x + br.x) / 2, my = (tl.y + br.y) / 2;
    const pts: [HandleId, number, number][] = [
      ['nw', tl.x, tl.y], ['n', mx, tl.y], ['ne', br.x, tl.y],
      ['e', br.x, my], ['se', br.x, br.y], ['s', mx, br.y],
      ['sw', tl.x, br.y], ['w', tl.x, my], ['rotate', mx, tl.y - 22],
    ];
    for (const [id, hx, hy] of pts) if (Math.hypot(sx - hx, sy - hy) <= HANDLE_HIT_PX) return id;
    return null;
  }

  /** Which shape+port snap point is under a screen point (connector binding). */
  private hitPort(sx: number, sy: number): { shapeId: string; port: Port; world: Point } | null {
    const id = this.editor.hoverShapeId;
    if (!id) return null;
    const s = this.editor.getShape(id); if (!s) return null;
    const vp = this.editor.viewport;
    for (const p of PORTS) {
      const wp = portPoint(s, p); const sp = worldToScreen(vp, wp.x, wp.y);
      if (Math.hypot(sx - sp.x, sy - sp.y) <= PORT_HIT_PX) return { shapeId: id, port: p, world: wp };
    }
    return null;
  }

  private norm(a: Point, b: Point): Bounds {
    return { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
  }

  // ----------------------------------------------------------------- pointerdown
  private onDown(e: PointerEvent) {
    // Ignore pointer events originating from UI overlays (e.g. StylePanel, InlineTextEditor) inside stage.
    if (e.target !== this.stage && e.target !== this.editor.renderer.scene && e.target !== this.editor.renderer.overlay) return;
    this.stage.setPointerCapture?.(e.pointerId);
    const sp = this.stagePoint(e);
    this.pointers.set(e.pointerId, { id: e.pointerId, sx: sp.x, sy: sp.y });

    // Two pointers down => pinch/zoom (overrides any other mode).
    if (this.pointers.size === 2) { this.beginPinch(); return; }

    const world = this.editor.toWorld(sp.x, sp.y);
    this.start = world; this.startScreen = sp; this.last = sp;
    this.additive = e.shiftKey || e.ctrlKey || e.metaKey;

    const tool = this.editor.activeTool;

    // Middle button or space-less pan tool, or explicit pan tool => panning.
    if (e.button === 1 || tool === 'pan') { this.mode = 'panning'; return; }

    // Creation tool => drag out new shape bounds.
    const create = this.toolCreate();
    if (create) { this.mode = 'drawing'; return; }

    if (tool === 'connector') {
      const port = this.hitPort(sp.x, sp.y);
      const from = port ?? { shapeId: this.editor.hitTest(world)?.id, world };
      this.connectFrom = from;
      this.connectDraft = { from: from.world, to: world };
      this.mode = 'connecting';
      this.editor.intents.connectStart?.(from);
      this.editor.markOverlay();
      return;
    }

    if (tool === 'copystyle') {
      const hit = this.editor.hitTest(world);
      if (hit) this.editor.intents.copyStylePick?.(hit.id);
      this.mode = 'copystyle';
      return;
    }

    // Select tool: handle > table divider > shape > empty(marquee).
    const handle = this.hitHandle(sp.x, sp.y);
    if (handle && this.editor.selection.size > 0) {
      this.activeHandle = handle;
      this.mode = 'resizing';
      this.editor.intents.resizeStart?.(handle, world);
      return;
    }

    const div = this.hitTableDivider(world);
    if (div) {
      this.tableDivider = div;
      this.mode = 'resizingTable';
      return;
    }

    const hit = this.editor.hitTest(world);
    if (hit) {
      // select then begin a drag of the selection
      this.editor.intents.selectAt?.(world, this.additive, hit);
      this.mode = 'dragging';
      this.editor.intents.dragStart?.(world);
    } else {
      if (!this.additive) this.editor.intents.clearSelection?.();
      this.marqueeWorld = this.norm(world, world);
      this.mode = 'marquee';
    }
    this.editor.markOverlay();
  }

  // ----------------------------------------------------------------- pointermove
  private onMove(e: PointerEvent) {
    const sp = this.stagePoint(e);
    const ptr = this.pointers.get(e.pointerId);
    if (ptr) { ptr.sx = sp.x; ptr.sy = sp.y; }

    if (this.mode !== 'connecting' && this.mode !== 'drawing') {
      // passive hover feeds port handles + cursor; cheap, index-backed.
      if (this.mode === 'idle') {
        const w = this.editor.toWorld(sp.x, sp.y);
        this.editor.setHover(this.editor.hitTest(w)?.id ?? null);
        const div = this.hitTableDivider(w);
        this.stage.style.cursor = div ? (div.axis === 'col' ? 'col-resize' : 'row-resize') : '';
      }
    }

    if (this.pointers.size >= 2) { this.updatePinch(); return; }

    const world = this.editor.toWorld(sp.x, sp.y);
    switch (this.mode) {
      case 'panning': {
        if (this.last) this.editor.panByScreen(sp.x - this.last.x, sp.y - this.last.y);
        this.last = sp;
        break;
      }
      case 'marquee': {
        if (this.start) { this.marqueeWorld = this.norm(this.start, world); this.editor.markOverlay(); }
        break;
      }
      case 'drawing': {
        if (this.start) { this.marqueeWorld = this.norm(this.start, world); this.editor.markOverlay(); }
        break;
      }
      case 'dragging': {
        if (this.start) {
          const d = { x: world.x - this.start.x, y: world.y - this.start.y };
          this.editor.intents.dragMove?.(d, world);
          this.editor.markScene(); this.editor.markOverlay();
        }
        break;
      }
      case 'resizing': {
        if (this.activeHandle) {
          this.editor.intents.resizeMove?.(this.activeHandle, world, e.shiftKey);
          this.editor.markScene(); this.editor.markOverlay();
        }
        break;
      }
      case 'resizingTable': {
        if (this.tableDivider) {
          this.applyTableDividerDrag(world);
          this.editor.markScene(); this.editor.markOverlay();
        }
        break;
      }
      case 'connecting': {
        const port = this.hitPort(sp.x, sp.y);
        const hover = this.editor.hitTest(world);
        this.editor.setHover(hover?.id ?? null);
        if (this.connectDraft) { this.connectDraft.to = port?.world ?? world; this.editor.markOverlay(); }
        this.editor.intents.connectMove?.(world, hover?.id ?? null);
        break;
      }
    }
  }

  // ----------------------------------------------------------------- pointerup
  private onUp(e: PointerEvent) {
    this.stage.releasePointerCapture?.(e.pointerId);
    this.pointers.delete(e.pointerId);

    // leaving pinch (one finger lifted) — reset to idle; a remaining finger starts fresh on next move
    if (this.mode === 'idle' && this.pointers.size > 0) return;

    const sp = this.stagePoint(e);
    const world = this.editor.toWorld(sp.x, sp.y);

    switch (this.mode) {
      case 'marquee': {
        if (this.marqueeWorld) {
          const ids = this.editor.marqueeHits(this.marqueeWorld);
          this.editor.intents.marqueeCommit?.(ids, this.additive);
        }
        break;
      }
      case 'drawing': {
        const create = this.toolCreate();
        if (create && this.start) {
          let b = this.norm(this.start, world);
          // click (no drag) => default-sized shape at the point
          if (b.x1 - b.x0 < 2 && b.y1 - b.y0 < 2) {
            const dw = create.type === 'table' ? 420 : create.type === 'frame' ? 360 : create.type === 'sticky' ? 140 : 120;
            const dh = create.type === 'table' ? 240 : create.type === 'frame' ? 240 : create.type === 'sticky' ? 140 : 80;
            b = { x0: this.start.x, y0: this.start.y, x1: this.start.x + dw, y1: this.start.y + dh };
          }
          this.editor.intents.createShape?.(create.type, create.kind, b);
        }
        break;
      }
      case 'dragging': {
        if (this.start) this.editor.intents.dragEnd?.({ x: world.x - this.start.x, y: world.y - this.start.y });
        break;
      }
      case 'resizing': {
        if (this.activeHandle) this.editor.intents.resizeEnd?.(this.activeHandle);
        break;
      }
      case 'resizingTable': {
        if (this.tableDivider) {
          const td = this.tableDivider;
          const s = this.editor.getShape(td.shapeId);
          if (s) {
            const nextFracs = [...(td.axis === 'col' ? (s.colWidths ?? td.prevFracs) : (s.rowHeights ?? td.prevFracs))];
            const prevFracs = [...td.prevFracs];
            const changed = nextFracs.some((v, idx) => Math.abs(v - prevFracs[idx]) > 1e-4);
            if (changed) {
              const ed = this.editor;
              ed.undo.push({
                do() {
                  if (td.axis === 'col') s.colWidths = [...nextFracs]; else s.rowHeights = [...nextFracs];
                  ed.updateShape({ ...s, colWidths: s.colWidths, rowHeights: s.rowHeights });
                },
                undo() {
                  if (td.axis === 'col') s.colWidths = [...prevFracs]; else s.rowHeights = [...prevFracs];
                  ed.updateShape({ ...s, colWidths: s.colWidths, rowHeights: s.rowHeights });
                },
              });
            }
          }
        }
        this.tableDivider = null;
        this.stage.style.cursor = '';
        break;
      }
      case 'connecting': {
        const port = this.hitPort(sp.x, sp.y);
        const hover = this.editor.hitTest(world);
        this.editor.intents.connectEnd?.(port ?? { shapeId: hover?.id, world });
        break;
      }
    }

    // reset transient state
    this.mode = 'idle';
    this.marqueeWorld = null;
    this.connectDraft = null;
    this.connectFrom = null;
    this.activeHandle = null;
    this.start = null; this.startScreen = null; this.last = null;
    this.editor.markOverlay();
  }

  // ----------------------------------------------------------------- pinch
  private twoPointers(): ActivePointer[] { return [...this.pointers.values()].slice(0, 2); }
  private beginPinch() {
    const [a, b] = this.twoPointers();
    if (!a || !b) return;
    this.mode = 'idle'; // pinch is handled outside the normal single-pointer modes
    this.marqueeWorld = null; this.connectDraft = null;
    this.pinchStartDist = Math.hypot(a.sx - b.sx, a.sy - b.sy) || 1;
    this.pinchStartZoom = this.editor.viewport.zoom;
  }
  private updatePinch() {
    const [a, b] = this.twoPointers();
    if (!a || !b) return;
    const dist = Math.hypot(a.sx - b.sx, a.sy - b.sy) || 1;
    const centerX = (a.sx + b.sx) / 2, centerY = (a.sy + b.sy) / 2;
    const nextZoom = this.pinchStartZoom * (dist / this.pinchStartDist);
    this.editor.zoomAroundScreen(centerX, centerY, nextZoom); // same shared zoomAround path
  }

  private hitTableDivider(world: Point): { shapeId: string; axis: 'col' | 'row'; index: number; prevFracs: number[] } | null {
    const tol = 6 / Math.max(0.1, this.editor.viewport.zoom);
    for (const id of this.editor.selection) {
      const s = this.editor.getShape(id);
      if (!s || s.type !== 'table') continue;
      if (world.x < s.x || world.x > s.x + s.width || world.y < s.y || world.y > s.y + s.height) continue;
      const { cols, rows, colFracs, rowFracs, xs, ys } = tableGrid(s);
      for (let c = 1; c < cols; c++) {
        if (Math.abs(world.x - xs[c]) <= tol) {
          return { shapeId: s.id, axis: 'col', index: c, prevFracs: [...colFracs] };
        }
      }
      for (let r = 1; r < rows; r++) {
        if (Math.abs(world.y - ys[r]) <= tol) {
          return { shapeId: s.id, axis: 'row', index: r, prevFracs: [...rowFracs] };
        }
      }
    }
    return null;
  }

  private applyTableDividerDrag(world: Point) {
    const td = this.tableDivider;
    if (!td) return;
    const s = this.editor.getShape(td.shapeId);
    if (!s || s.type !== 'table') return;
    const { colFracs, rowFracs, xs, ys } = tableGrid(s);
    if (td.axis === 'col') {
      const fracs = [...colFracs];
      const i = td.index;
      const leftEdge = xs[i - 1];
      const rightEdge = xs[i + 1];
      const minW = Math.min(24, (rightEdge - leftEdge) * 0.25);
      const clampedX = Math.max(leftEdge + minW, Math.min(rightEdge - minW, world.x));
      const pairTotal = fracs[i - 1] + fracs[i];
      fracs[i - 1] = ((clampedX - leftEdge) / Math.max(1, s.width));
      fracs[i] = pairTotal - fracs[i - 1];
      s.colWidths = fracs;
    } else {
      const fracs = [...rowFracs];
      const i = td.index;
      const topEdge = ys[i - 1];
      const bottomEdge = ys[i + 1];
      const minH = Math.min(20, (bottomEdge - topEdge) * 0.25);
      const clampedY = Math.max(topEdge + minH, Math.min(bottomEdge - minH, world.y));
      const pairTotal = fracs[i - 1] + fracs[i];
      fracs[i - 1] = ((clampedY - topEdge) / Math.max(1, s.height));
      fracs[i] = pairTotal - fracs[i - 1];
      s.rowHeights = fracs;
    }
  }
}
