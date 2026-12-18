import {
  SpatialIndex, screenToWorld, worldToScreen, zoomAround, shapeBounds, pointInShape,
  defaultStyle, newId,
  type Shape, type Viewport, type Board, type Bounds, type Point, type Port, type DocOp,
} from '@wb/shared';
import { Renderer } from './Renderer.js';
import { PointerStateMachine } from './PointerStateMachine.js';
import { UndoStack, type Command } from './UndoStack.js';
import type { PresenceManager } from './Presence.js';
import { assetUrl, putAsset } from './assets.js';

/** Minimal op-sink the Editor talks to (wired to SyncClient by the app shell). */
export interface EditorSync {
  sendOp(op: DocOp): void;
}

/** Active tool the input machine reads. Shape-creation tools carry the kind to spawn. */
export type Tool =
  | 'select' | 'pan' | 'sticky' | 'text' | 'frame' | 'table' | 'connector' | 'image' | 'copystyle'
  | { create: Shape['type']; kind?: string };

/** Resize/rotate handle identifiers (screen-space furniture). */
export type HandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'rotate';

/**
 * Intent surface the PointerStateMachine emits into. The canvas engine (B2) does NOT implement
 * object mutation logic — that is B4's domain. B4 assigns real handlers here (or overrides the
 * Editor methods). Every handler is optional so the engine runs (pan/zoom/marquee/draw-overlay)
 * even before B4 wires behavior. All coordinates are WORLD coordinates via the shared transform.
 */
export interface EditorIntents {
  /** Click selection at a world point (additive = shift/ctrl multi-select). */
  selectAt?(world: Point, additive: boolean, hit: Shape | null): void;
  /** Marquee finished — ids fully contained were pre-computed by the engine. */
  marqueeCommit?(ids: string[], additive: boolean): void;
  /** Drag lifecycle for the current selection (one undo step from start→end). */
  dragStart?(world: Point): void;
  dragMove?(deltaWorld: Point, world: Point): void;
  dragEnd?(deltaWorld: Point): void;
  /** Resize/rotate lifecycle. `handle` identifies the grabbed furniture. */
  resizeStart?(handle: HandleId, world: Point): void;
  resizeMove?(handle: HandleId, world: Point, aspectLock: boolean): void;
  resizeEnd?(handle: HandleId): void;
  /** Connector drag: from a source shape/port to a target shape/port or free point. */
  connectStart?(from: { shapeId?: string; port?: Port; world: Point }): void;
  connectMove?(world: Point, hoverShapeId: string | null): void;
  connectEnd?(to: { shapeId?: string; port?: Port; world: Point }): void;
  /** Copy-style (format painter): pick source, then apply to clicked target(s). */
  copyStylePick?(shapeId: string): void;
  /** Create a new shape by dragging out a bounds with a creation tool. */
  createShape?(type: Shape['type'], kind: string | undefined, bounds: Bounds): void;
  /** A click that hit empty space with the select tool (clear selection unless additive). */
  clearSelection?(): void;
}

/** Transient per-shape geometry snapshot used to build reversible drag/resize commands. */
interface Geom { x: number; y: number; width: number; height: number; rotation: number; }
function geomOf(s: Shape): Geom { return { x: s.x, y: s.y, width: s.width, height: s.height, rotation: s.rotation }; }

/**
 * Central editor: owns shapes (array order = z-order), viewport, selection, spatial index,
 * renderer, input state machine, and undo. Emits changes to the SyncClient.
 *
 * B2 scope: rebuildIndex(), render/dirty wiring, viewport/zoom, hit-testing and selection-bounds
 * helpers routed through the shared transform, an image cache for the renderer, and the
 * EditorIntents hook surface the PointerStateMachine drives.
 *
 * INTEGRATION (FW-2 / FW-3): the object-mutation layer is now wired. addShape/updateShape/
 * deleteShape/reorder emit whole-shape upsert/delete/reorder DocOps (ratified Decision #2) through
 * the injected `sync` sink, each a single UndoStack step; `wireIntents()` populates `intents.*` so
 * the already-built PointerStateMachine drives select/drag/resize/rotate/connector/create. Inbound
 * server ops are applied idempotently via `applyServerOp()` with emission suppressed (no echo).
 */
export class Editor {
  shapes: Shape[] = [];
  selection = new Set<string>();
  viewport: Viewport = { scrollX: 0, scrollY: 0, zoom: 1 };
  index = new SpatialIndex(500);
  renderer: Renderer;
  input: PointerStateMachine;
  undo = new UndoStack();

  // --- state the Renderer reads ---
  background?: string;
  boardId = '';
  boardName = 'Untitled board';
  ownerId: string | null = null;
  ownerName: string | null = null;
  activeTool: Tool = 'select';
  hoverShapeId: string | null = null;
  presence: PresenceManager | null = null;

  // --- hook surface for the input machine ---
  intents: EditorIntents = {};

  // --- sync seam (wired by the app shell to SyncClient). When null, edits stay local. ---
  sync: EditorSync | null = null;
  /** Local identity (used for presence + connector label defaults). */
  self: { userId: string; name: string; color: string } | null = null;
  /** True while applying an inbound server op — suppresses DocOp re-emission (no echo loop). */
  private applyingRemote = false;

  // --- transient gesture state for intent handlers ---
  snapEnabled = true;
  snapGuides: { axis: 'x' | 'y'; pos: number }[] = [];
  private lastDragDelta: Point = { x: 0, y: 0 };
  private dragGeom: Map<string, Geom> | null = null;
  private resizeGeom: Map<string, Geom> | null = null;
  private resizeAnchor: Bounds | null = null;
  private connectDraftFrom: { shapeId?: string; port?: Port; world: Point } | null = null;

  private byId = new Map<string, Shape>();
  private zIndexById = new Map<string, number>();
  private images = new Map<string, HTMLImageElement>();
  private sceneDirty = true;
  private overlayDirty = true;
  private rafId: number | null = null;

  private handleRedrawScene = () => this.markScene();

  constructor(private stage: HTMLElement) {
    this.renderer = new Renderer(stage, this);
    this.input = new PointerStateMachine(stage, this);
    this.wireIntents();
    stage.addEventListener('wheel', this.handleWheel, { passive: false });
    window.addEventListener('wb:redraw-scene', this.handleRedrawScene);
    this.loop();
  }

  destroy() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.stage.removeEventListener('wheel', this.handleWheel);
    window.removeEventListener('wb:redraw-scene', this.handleRedrawScene);
    this.input.destroy();
    this.renderer.destroy();
  }

  loadBoard(b: Board) {
    this.shapes = b.shapes;
    this.background = b.background ?? 'plain';
    this.boardId = b.id;
    this.boardName = b.name || b.id || 'Untitled board';
    if (b.ownerId !== undefined) this.ownerId = b.ownerId;
    if (b.ownerName !== undefined) this.ownerName = b.ownerName;
    if (b.viewport) this.viewport = b.viewport;
    this.rebuildIndex();
    this.markScene();
    this.notifySelection();
    try {
      window.dispatchEvent(new CustomEvent('wb:board-renamed', { detail: { name: this.boardName } }));
      window.dispatchEvent(new CustomEvent('wb:board-background', { detail: { background: this.background } }));
      window.dispatchEvent(new CustomEvent('wb:board-owner', { detail: { ownerId: this.ownerId, ownerName: this.ownerName } }));
    } catch {}
  }

  /** Replace the entire board locally and broadcast a `replace` DocOp (for Board Owner .wbx import). */
  replaceBoard(b: Board) {
    this.loadBoard(b);
    this.emit({
      kind: 'replace',
      name: this.boardName,
      background: this.background,
      shapes: this.shapes.map(cloneShape),
    });
  }

  /** Set notebook background style ('plain' | 'ruled' | 'dotted' | 'graph' or color) and broadcast. */
  setBackground(background: string) {
    this.background = background;
    this.markScene();
    this.emit({ kind: 'background', background });
    try { window.dispatchEvent(new CustomEvent('wb:board-background', { detail: { background } })); } catch {}
  }

  /** Rename the active board and broadcast a `rename` DocOp to peers. */
  renameBoard(name: string) {
    const clean = name.trim() || 'Untitled board';
    if (clean === this.boardName) return;
    this.boardName = clean;
    this.emit({ kind: 'rename', name: clean });
    try { window.dispatchEvent(new CustomEvent('wb:board-renamed', { detail: { name: clean } })); } catch {}
  }

  markScene() { this.sceneDirty = true; }
  markOverlay() { this.overlayDirty = true; }

  // ------------------------------------------------------------ viewport / zoom
  private onWheel(e: WheelEvent) {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      // Ctrl/Cmd+wheel and trackpad pinch (arrives as wheel+ctrlKey) = zoom at cursor.
      const rect = this.stage.getBoundingClientRect();
      this.viewport = zoomAround(this.viewport, e.clientX - rect.left, e.clientY - rect.top, this.viewport.zoom * (e.deltaY < 0 ? 1.1 : 0.9));
    } else {
      this.viewport.scrollX += e.deltaX / this.viewport.zoom;
      this.viewport.scrollY += e.deltaY / this.viewport.zoom;
    }
    this.markScene(); this.markOverlay();
  }

  private handleWheel = (e: WheelEvent) => this.onWheel(e);

  private loop = () => {
    if (this.sceneDirty) { this.renderer.drawScene(); this.sceneDirty = false; }
    if (this.overlayDirty) { this.renderer.drawOverlay(); this.overlayDirty = false; }
    this.rafId = requestAnimationFrame(this.loop);
  };

  /** Pinch/zoom entry for the pointer state machine — routes through the shared zoomAround. */
  zoomAroundScreen(sx: number, sy: number, nextZoom: number) {
    this.viewport = zoomAround(this.viewport, sx, sy, nextZoom);
    this.markScene(); this.markOverlay();
  }

  /** Pan by a screen-space delta (used by the panning state). */
  panByScreen(dxScreen: number, dyScreen: number) {
    this.viewport.scrollX -= dxScreen / this.viewport.zoom;
    this.viewport.scrollY -= dyScreen / this.viewport.zoom;
    this.markScene(); this.markOverlay();
  }

  toWorld(sx: number, sy: number): Point { return screenToWorld(this.viewport, sx, sy); }
  toScreen(wx: number, wy: number): Point { return worldToScreen(this.viewport, wx, wy); }

  // ------------------------------------------------------------ index / lookup
  /** Reinsert all shape bounds into the spatial index and refresh the id lookup. */
  rebuildIndex() {
    this.index.clear();
    this.byId.clear();
    this.zIndexById.clear();
    for (let i = 0; i < this.shapes.length; i++) {
      const s = this.shapes[i];
      this.byId.set(s.id, s);
      this.zIndexById.set(s.id, i);
      this.index.insert(s.id, shapeBounds(s));
    }
  }

  /** Keep index + lookup in sync for a single shape (call after a geometry change). */
  reindexShape(s: Shape) {
    this.byId.set(s.id, s);
    if (!this.zIndexById.has(s.id)) this.zIndexById.set(s.id, this.shapes.indexOf(s));
    if (this.index.has(s.id)) this.index.move(s.id, shapeBounds(s));
    else this.index.insert(s.id, shapeBounds(s));
    this.markScene();
  }

  getShape(id: string): Shape | undefined { return this.byId.get(id); }
  zIndexOf(id: string): number { return this.zIndexById.get(id) ?? 0; }

  /** Topmost shape at a world point (broad-phase via index, then precise AABB via shared helper). */
  hitTest(world: Point): Shape | null {
    const ids = this.index.query({ x0: world.x, y0: world.y, x1: world.x, y1: world.y });
    let top: Shape | null = null; let topZ = -Infinity;
    for (const id of ids) {
      const s = this.byId.get(id);
      if (!s) continue;
      if (pointInShape(s, world.x, world.y)) {
        // Frames and tables sit behind regular items so sticky notes/shapes inside remain clickable.
        const tierPenalty = s.type === 'frame' ? 2_000_000 : s.type === 'table' ? 1_000_000 : 0;
        const z = this.zIndexOf(s.id) - tierPenalty;
        if (z >= topZ) { topZ = z; top = s; }
      }
    }
    return top;
  }

  /** Ids fully contained in a world rectangle — marquee full-containment via shared index. */
  marqueeHits(area: Bounds): string[] { return this.index.queryContained(area); }

  /** Union world bounds of the current selection (null when empty). */
  selectionBoundsWorld(): Bounds | null {
    let b: Bounds | null = null;
    for (const id of this.selection) {
      const s = this.byId.get(id); if (!s) continue;
      const sb = shapeBounds(s);
      if (!b) b = { ...sb };
      else { b.x0 = Math.min(b.x0, sb.x0); b.y0 = Math.min(b.y0, sb.y0); b.x1 = Math.max(b.x1, sb.x1); b.y1 = Math.max(b.y1, sb.y1); }
    }
    return b;
  }

  setTool(t: Tool) { this.activeTool = t; this.markOverlay(); }
  setHover(id: string | null) { if (id !== this.hoverShapeId) { this.hoverShapeId = id; this.markOverlay(); } }

  // ------------------------------------------------------------ image cache (renderer)
  /** Lazily load an asset image; returns the (possibly still-loading) element for drawImage. */
  getImage(assetId: string): HTMLImageElement | undefined {
    let img = this.images.get(assetId);
    if (img) return img;
    if (typeof Image === 'undefined') return undefined; // non-DOM (test) environment
    img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => this.markScene();
    img.src = this.boardId ? assetUrl(this.boardId, assetId) : '';
    this.images.set(assetId, img);
    return img;
  }

  // ============================================================ FW-3: sync emission
  /** Emit a DocOp to the sync layer unless we are mid-apply of an inbound op (no echo). */
  private emit(op: DocOp): void {
    if (this.applyingRemote) return;
    if (op.kind === 'upsert') {
      const who = this.self?.name || 'Unknown';
      const now = Date.now();
      op.shape.updatedBy = who;
      op.shape.updatedAt = now;
      const live = this.byId.get(op.shape.id);
      if (live) {
        live.updatedBy = who;
        live.updatedAt = now;
      }
    }
    this.sync?.sendOp(op);
  }

  /** StyleOps / library helpers call this seam to forward a changed shape as an upsert. */
  emitOp(shape: Shape): void { this.emit({ kind: 'upsert', shape: cloneShape(shape) }); }

  /**
   * Add a shape to the local model (array order = z-order), index it, and emit an upsert DocOp.
   * Mutation-only: callers that want undo wrap this in a Command (see intent handlers). The
   * whole-shape upsert honors ratified Decision #2 (no field patches).
   */
  addShape(s: Shape) {
    const existing = this.shapes.findIndex((x) => x.id === s.id);
    if (existing >= 0) this.shapes[existing] = s;
    else this.shapes.push(s);
    this.reindexShape(s);
    this.emit({ kind: 'upsert', shape: cloneShape(s) });
  }

  /** Replace a whole shape (Decision #2), reindex, and emit an upsert DocOp. */
  updateShape(s: Shape) {
    const i = this.shapes.findIndex((x) => x.id === s.id);
    if (i >= 0) this.shapes[i] = s;
    this.reindexShape(s);
    this.emit({ kind: 'upsert', shape: cloneShape(s) });
  }

  /**
   * Delete a shape and — per ratified Decision #1 — cascade-delete any connector whose bound end
   * references it (dangling policy). Emits a delete DocOp per removed id. The server performs the
   * authoritative cascade too; emitting the connector deletes here keeps the local model coherent
   * and gives undo a complete record.
   */
  deleteShape(id: string) {
    for (const cid of this.boundConnectorIds(id)) this.removeOne(cid);
    this.removeOne(id);
    this.markScene();
  }

  /** Remove a single shape from model+index+selection and emit its delete DocOp. */
  private removeOne(id: string) {
    const i = this.shapes.findIndex((x) => x.id === id);
    if (i < 0) return;
    this.shapes.splice(i, 1);
    this.byId.delete(id);
    this.index.remove(id);
    this.refreshZIndexMap();
    if (this.selection.delete(id)) this.notifySelection();
    this.emit({ kind: 'delete', id });
  }

  private refreshZIndexMap() {
    this.zIndexById.clear();
    for (let i = 0; i < this.shapes.length; i++) {
      const s = this.shapes[i];
      s.zIndex = i;
      this.zIndexById.set(s.id, i);
    }
  }

  /** Ids of connectors that bind (either endpoint) to the given shape id. */
  private boundConnectorIds(shapeId: string): string[] {
    return this.shapes
      .filter((s) => s.type === 'connector' && (s.from?.shapeId === shapeId || s.to?.shapeId === shapeId))
      .map((s) => s.id);
  }

  /** Current z-order as an id array (array order IS z-order). */
  private currentOrder(): string[] { return this.shapes.map((s) => s.id); }

  /** Apply a z-order id array to the local model and emit a reorder DocOp. */
  private applyOrder(order: string[]) {
    const pos = new Map(order.map((id, i) => [id, i] as const));
    this.shapes.sort((a, b) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0));
    this.refreshZIndexMap();
    this.markScene();
    this.emit({ kind: 'reorder', order: this.currentOrder() });
  }

  // ============================================================ FW-3: inbound server ops
  /**
   * Apply a server-sequenced DocOp to local state idempotently. Emission is suppressed so a relayed
   * op never bounces back. Called by the app shell from SyncClient.onServer for every {t:'op'} frame
   * (both our own relayed edits and peers'). Stale handling is the server's job (LWW by rev); here we
   * simply converge local state to match the authoritative op.
   */
  applyServerOp(op: DocOp): void {
    this.applyingRemote = true;
    try {
      switch (op.kind) {
        case 'upsert': {
          const s = op.shape;
          const i = this.shapes.findIndex((x) => x.id === s.id);
          if (i >= 0) this.shapes[i] = s; else { this.shapes.push(s); this.refreshZIndexMap(); }
          this.reindexShape(s);
          this.markOverlay();
          break;
        }
        case 'delete': {
          const i = this.shapes.findIndex((x) => x.id === op.id);
          if (i >= 0) { this.shapes.splice(i, 1); this.refreshZIndexMap(); }
          this.byId.delete(op.id);
          this.index.remove(op.id);
          this.selection.delete(op.id);
          this.markScene();
          this.markOverlay();
          break;
        }
        case 'reorder': {
          const pos = new Map(op.order.map((id, i) => [id, i] as const));
          this.shapes.sort((a, b) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0));
          this.refreshZIndexMap();
          this.markScene();
          break;
        }
        case 'timer':
          // Timer state is owned by TimerStore; the app shell forwards it there. No shape model change.
          break;
        case 'rename':
          this.boardName = op.name.trim() || this.boardName;
          try { window.dispatchEvent(new CustomEvent('wb:board-renamed', { detail: { name: this.boardName } })); } catch {}
          break;
        case 'background':
          this.background = op.background;
          this.markScene();
          try { window.dispatchEvent(new CustomEvent('wb:board-background', { detail: { background: this.background } })); } catch {}
          break;
        case 'replace':
          this.shapes = op.shapes;
          if (op.name?.trim()) this.boardName = op.name.trim();
          if (op.background) this.background = op.background;
          this.selection.clear();
          this.rebuildIndex();
          this.markScene();
          this.markOverlay();
          this.notifySelection();
          try {
            window.dispatchEvent(new CustomEvent('wb:board-renamed', { detail: { name: this.boardName } }));
            window.dispatchEvent(new CustomEvent('wb:board-background', { detail: { background: this.background ?? 'plain' } }));
          } catch {}
          break;
      }
    } finally {
      this.applyingRemote = false;
    }
  }

  // ============================================================ z-order commands (feature 5)
  /** Move the current selection to the front (end of array). One undo step + reorder DocOp. */
  bringToFront() { this.reorderSelection('front'); }
  /** Move the current selection to the back (start of array). */
  sendToBack() { this.reorderSelection('back'); }
  /** Move the selection one step toward the front. */
  bringForward() { this.reorderSelection('forward'); }
  /** Move the selection one step toward the back. */
  sendBackward() { this.reorderSelection('backward'); }

  private reorderSelection(dir: 'front' | 'back' | 'forward' | 'backward') {
    if (this.selection.size === 0) return;
    const before = this.currentOrder();
    const ids = before.filter((id) => this.selection.has(id));
    if (ids.length === 0) return;
    const rest = before.filter((id) => !this.selection.has(id));
    let after: string[];
    if (dir === 'front') after = [...rest, ...ids];
    else if (dir === 'back') after = [...ids, ...rest];
    else {
      // forward/backward: move past the next overlapping non-selected shape (or adjacent if none overlap).
      after = [...before];
      const selBounds = this.selectionBoundsWorld();
      const overlapsSel = (id: string) => {
        if (!selBounds) return true;
        const sh = this.byId.get(id);
        if (!sh) return false;
        const b = shapeBounds(sh);
        return b.x0 <= selBounds.x1 && b.x1 >= selBounds.x0 && b.y0 <= selBounds.y1 && b.y1 >= selBounds.y0;
      };
      if (dir === 'forward') {
        const lastIdx = Math.max(...before.map((id, i) => (this.selection.has(id) ? i : -1)));
        let targetIdx = -1;
        for (let j = lastIdx + 1; j < after.length; j++) {
          if (!this.selection.has(after[j]) && overlapsSel(after[j])) { targetIdx = j; break; }
        }
        if (targetIdx < 0 && lastIdx < after.length - 1) targetIdx = lastIdx + 1;
        if (targetIdx > lastIdx) {
          const moved = after.filter((id) => this.selection.has(id));
          const targetId = after[targetIdx];
          const remaining = after.filter((id) => !this.selection.has(id));
          const insertAt = remaining.indexOf(targetId) + 1;
          remaining.splice(insertAt, 0, ...moved);
          after = remaining;
        }
      } else {
        const firstIdx = Math.min(...before.map((id, i) => (this.selection.has(id) ? i : Infinity)));
        let targetIdx = -1;
        for (let j = firstIdx - 1; j >= 0; j--) {
          if (!this.selection.has(after[j]) && overlapsSel(after[j])) { targetIdx = j; break; }
        }
        if (targetIdx < 0 && firstIdx > 0) targetIdx = firstIdx - 1;
        if (targetIdx >= 0 && targetIdx < firstIdx) {
          const moved = after.filter((id) => this.selection.has(id));
          const targetId = after[targetIdx];
          const remaining = after.filter((id) => !this.selection.has(id));
          const insertAt = remaining.indexOf(targetId);
          remaining.splice(insertAt, 0, ...moved);
          after = remaining;
        }
      }
    }
    this.commitReorder(before, after);
  }

  /** Push a reversible reorder command (one undo step) that also emits a reorder DocOp. */
  private commitReorder(before: string[], after: string[]) {
    if (before.join(',') === after.join(',')) return;
    const cmd: Command = {
      do: () => this.applyOrder(after),
      undo: () => this.applyOrder(before),
    };
    this.undo.push(cmd);
  }

  // ============================================================ FW-2: intent handlers
  /**
   * Populate `intents.*` with real mutation logic the PointerStateMachine already invokes. Each
   * gesture that changes the document is captured as ONE reversible UndoStack command (whole drag =
   * one step) and emits a whole-shape upsert/delete DocOp through the sync sink.
   */
  private wireIntents(): void {
    this.intents = {
      selectAt: (_world, additive, hit) => {
        if (!hit) { if (!additive) this.selection.clear(); this.markOverlay(); this.notifySelection(); return; }
        const targetId = hit.parentId && this.byId.get(hit.parentId)?.type === 'group' ? hit.parentId : hit.id;
        if (additive) {
          if (this.selection.has(targetId)) this.selection.delete(targetId);
          else this.selection.add(targetId);
        } else if (!this.selection.has(targetId)) {
          this.selection.clear();
          this.selection.add(targetId);
        }
        this.markOverlay();
        this.notifySelection();
      },

      clearSelection: () => { this.selection.clear(); this.markOverlay(); this.notifySelection(); },

      marqueeCommit: (ids, additive) => {
        if (!additive) this.selection.clear();
        for (const id of ids) this.selection.add(id);
        this.markOverlay();
        this.notifySelection();
      },

      // ---- drag: snapshot geometry at start, live-move, commit one undo step at end ----
      dragStart: () => {
        this.dragGeom = new Map();
        this.snapGuides = [];
        this.lastDragDelta = { x: 0, y: 0 };
        for (const id of this.selection) {
          const s = this.byId.get(id);
          if (!s) continue;
          this.dragGeom.set(id, geomOf(s));
          // Moving a group also moves all its child shapes.
          if (s.type === 'group') {
            for (const child of this.shapes) {
              if (child.parentId === s.id && !this.dragGeom.has(child.id)) {
                this.dragGeom.set(child.id, geomOf(child));
              }
            }
          }
          // Moving a frame or table also moves every non-container item whose center lies inside it.
          if (s.type === 'frame' || s.type === 'table') {
            for (const child of this.shapes) {
              if (child.id === s.id || child.type === 'frame' || child.type === 'table' || this.dragGeom.has(child.id)) continue;
              const cx = child.x + child.width / 2;
              const cy = child.y + child.height / 2;
              if (cx >= s.x && cx <= s.x + s.width && cy >= s.y && cy <= s.y + s.height) {
                this.dragGeom.set(child.id, geomOf(child));
              }
            }
          }
        }
      },
      dragMove: (delta) => {
        if (!this.dragGeom) return;
        const snapped = this.snapEnabled
          ? this.computeSnap(this.dragGeom, delta)
          : { dx: delta.x, dy: delta.y, guides: [] };
        this.lastDragDelta = { x: snapped.dx, y: snapped.dy };
        this.snapGuides = snapped.guides;
        for (const [id, g0] of this.dragGeom) {
          const s = this.byId.get(id);
          if (!s) continue;
          s.x = g0.x + snapped.dx;
          s.y = g0.y + snapped.dy;
          this.reindexShape(s);
        }
        this.markScene(); this.markOverlay();
      },
      dragEnd: (delta) => {
        const geom = this.dragGeom; this.dragGeom = null;
        this.snapGuides = [];
        this.markOverlay();
        if (!geom) return;
        const finalDelta = this.snapEnabled ? this.lastDragDelta : delta;
        if (Math.abs(finalDelta.x) < 0.001 && Math.abs(finalDelta.y) < 0.001) return; // no-op click
        this.commitGeometry(geom, (s, g0) => { s.x = g0.x + finalDelta.x; s.y = g0.y + finalDelta.y; });
      },

      // ---- resize/rotate: snapshot at start, transform live, commit one step at end ----
      resizeStart: (_handle) => {
        this.resizeGeom = new Map();
        for (const id of this.selection) {
          const s = this.byId.get(id);
          if (s) this.resizeGeom.set(id, geomOf(s));
        }
        this.resizeAnchor = this.selectionBoundsWorld();
      },
      resizeMove: (handle, world, aspectLock) => {
        if (!this.resizeGeom || !this.resizeAnchor) return;
        this.transformResize(handle, world, aspectLock, (s, next) => {
          s.x = next.x; s.y = next.y; s.width = next.width; s.height = next.height; s.rotation = next.rotation;
          this.reindexShape(s);
        });
        this.markScene(); this.markOverlay();
      },
      resizeEnd: () => {
        const geom = this.resizeGeom; this.resizeGeom = null; this.resizeAnchor = null;
        if (!geom) return;
        // Capture the final geometry reached by the live preview and wrap it as one undo step.
        const finalGeom = new Map<string, Geom>();
        for (const id of geom.keys()) { const s = this.byId.get(id); if (s) finalGeom.set(id, geomOf(s)); }
        const changed = [...geom.keys()].some((id) => {
          const a = geom.get(id)!; const b = finalGeom.get(id); if (!b) return false;
          return a.x !== b.x || a.y !== b.y || a.width !== b.width || a.height !== b.height || a.rotation !== b.rotation;
        });
        if (!changed) return;
        this.commitGeometry(geom, (s, _g0) => { const f = finalGeom.get(s.id); if (f) Object.assign(s, f); });
      },

      // ---- connector create: dropped onto a shape/port (bound) or free point ----
      connectStart: (from) => { this.connectDraftFrom = from; },
      connectEnd: (to) => {
        const from = this.connectDraftFrom;
        this.connectDraftFrom = null;
        if (!from) return;
        const connector = this.makeConnector(from, to);
        if (!connector) return;
        const cmd: Command = {
          do: () => { this.insertShape(connector); this.selectOnly(connector.id); },
          undo: () => { this.removeOne(connector.id); this.markOverlay(); },
        };
        this.undo.push(cmd);
      },

      createShape: (type, kind, bounds) => {
        const shape = this.makeShape(type, kind, bounds);
        const cmd: Command = {
          do: () => { this.insertShape(shape); this.selectOnly(shape.id); },
          undo: () => { this.removeOne(shape.id); this.markOverlay(); },
        };
        this.undo.push(cmd);
        // New text-bearing shapes open for inline editing (StylePanel/InlineTextEditor own the UI).
        if (type === 'sticky' || type === 'text') {
          try { window.dispatchEvent(new CustomEvent('wb:begin-text-edit', { detail: { id: shape.id } })); } catch { /* non-DOM */ }
        }
      },

      copyStylePick: (_shapeId) => { /* StylePainter owns capture→paint; nothing to do here. */ },
    };
  }

  /** Build one reversible command from a start-geometry snapshot + a forward transform. */
  private commitGeometry(start: Map<string, Geom>, apply: (s: Shape, g0: Geom) => void): void {
    const ids = [...start.keys()];
    const before = new Map(ids.map((id) => [id, { ...start.get(id)! }] as const));
    const cmd: Command = {
      do: () => {
        for (const id of ids) {
          const s = this.byId.get(id); const g0 = start.get(id);
          if (!s || !g0) continue;
          apply(s, g0);
          this.reindexShape(s);
          this.emit({ kind: 'upsert', shape: cloneShape(s) });
        }
        this.markScene(); this.markOverlay();
      },
      undo: () => {
        for (const id of ids) {
          const s = this.byId.get(id); const g0 = before.get(id);
          if (!s || !g0) continue;
          Object.assign(s, g0);
          this.reindexShape(s);
          this.emit({ kind: 'upsert', shape: cloneShape(s) });
        }
        this.markScene(); this.markOverlay();
      },
    };
    // Apply the forward transform exactly once and record it (do() runs on push).
    this.undo.push(cmd);
  }

  /** Live resize math for a single handle, applied to every selected shape proportionally. */
  private transformResize(
    handle: HandleId, world: Point, aspectLock: boolean,
    set: (s: Shape, next: Geom) => void,
  ): void {
    const anchor = this.resizeAnchor!;
    const geom = this.resizeGeom!;
    if (handle === 'rotate') {
      // Rotate the whole selection about the anchor center; store DEGREES (Decision #3).
      const cx = (anchor.x0 + anchor.x1) / 2, cy = (anchor.y0 + anchor.y1) / 2;
      const deg = (Math.atan2(world.y - cy, world.x - cx) * 180) / Math.PI + 90;
      for (const [id, g0] of geom) {
        const s = this.byId.get(id); if (!s) continue;
        set(s, { ...g0, rotation: Math.round(deg) });
      }
      return;
    }
    // Scale the selection bounding box; the grabbed corner/edge moves to the cursor.
    const left = handle.includes('w'), right = handle.includes('e');
    const top = handle.includes('n'), bottom = handle.includes('s');
    let { x0, y0, x1, y1 } = anchor;
    if (left) x0 = Math.min(world.x, x1 - 1);
    if (right) x1 = Math.max(world.x, x0 + 1);
    if (top) y0 = Math.min(world.y, y1 - 1);
    if (bottom) y1 = Math.max(world.y, y0 + 1);
    const aw = anchor.x1 - anchor.x0 || 1, ah = anchor.y1 - anchor.y0 || 1;
    let sx = (x1 - x0) / aw, sy = (y1 - y0) / ah;
    if (aspectLock) { const u = Math.max(Math.abs(sx), Math.abs(sy)); sx = Math.sign(sx || 1) * u; sy = Math.sign(sy || 1) * u; }
    for (const [id, g0] of geom) {
      const s = this.byId.get(id); if (!s) continue;
      set(s, {
        rotation: g0.rotation,
        x: x0 + (g0.x - anchor.x0) * sx,
        y: y0 + (g0.y - anchor.y0) * sy,
        width: g0.width * sx,
        height: g0.height * sy,
      });
    }
  }

  /** Insert a shape into model+index without creating its own undo step (caller owns the command). */
  private insertShape(s: Shape) {
    this.shapes.push(s);
    this.byId.set(s.id, s);
    this.refreshZIndexMap();
    this.index.insert(s.id, shapeBounds(s));
    this.markScene();
    this.emit({ kind: 'upsert', shape: cloneShape(s) });
  }

  private selectOnly(id: string) { this.selection.clear(); this.selection.add(id); this.markOverlay(); this.notifySelection(); }

  private notifySelection() {
    try { window.dispatchEvent(new CustomEvent('wb:selection-changed')); } catch { /* non-DOM */ }
  }

  /** Construct a new shape from a creation tool + dragged-out world bounds. */
  private makeShape(type: Shape['type'], kind: string | undefined, b: Bounds): Shape {
    const base: Shape = {
      id: newId('s'),
      type,
      kind,
      x: Math.min(b.x0, b.x1),
      y: Math.min(b.y0, b.y1),
      width: Math.abs(b.x1 - b.x0),
      height: Math.abs(b.y1 - b.y0),
      rotation: 0,
      zIndex: this.shapes.length,
      parentId: null,
      style: defaultStyle(
        type === 'sticky'
          ? { fill: '#fff6b8', stroke: 'none', strokeWidth: 0, align: 'left' }
          : type === 'table'
            ? { fill: '#ffffff', stroke: '#c1c7d0', strokeWidth: 1, align: 'left' }
            : {}
      ),
      text: '',
      ...(type === 'table' ? { cells: [['', '', ''], ['', '', ''], ['', '', '']] } : {}),
    };
    return base;
  }

  /** Construct a connector shape from a drag's bound/free endpoints. */
  private makeConnector(
    from: { shapeId?: string; port?: Port; world: Point },
    to: { shapeId?: string; port?: Port; world: Point },
  ): Shape | null {
    const x0 = from.world.x, y0 = from.world.y, x1 = to.world.x, y1 = to.world.y;
    if (from.shapeId == null && to.shapeId == null && Math.hypot(x1 - x0, y1 - y0) < 2) return null; // ignore stray taps
    return {
      id: newId('c'),
      type: 'connector',
      x: Math.min(x0, x1),
      y: Math.min(y0, y1),
      width: Math.abs(x1 - x0),
      height: Math.abs(y1 - y0),
      rotation: 0,
      zIndex: this.shapes.length,
      parentId: null,
      style: defaultStyle({ fill: 'none', strokeWidth: 2 }),
      routing: 'straight',
      from: from.shapeId ? { shapeId: from.shapeId, port: from.port } : { x: x0, y: y0 },
      to: to.shapeId ? { shapeId: to.shapeId, port: to.port } : { x: x1, y: y1 },
    };
  }

  // ============================================================ clipboard (feature 9)
  /** In-app clipboard (deep shape snapshots). Not the OS clipboard — purely local/on-host. */
  private clipboard: Shape[] = [];

  /** Copy the current selection to the in-app + cross-tab clipboard. */
  copy(): void {
    this.clipboard = this.shapes.filter((s) => this.selection.has(s.id)).map(cloneShape);
    try {
      localStorage.setItem(
        'wb_clipboard_v1',
        JSON.stringify({ sourceBoardId: this.boardId, shapes: this.clipboard }),
      );
    } catch {
      // ignore storage quota errors
    }
  }

  /** Cut = copy the selection, then delete it as one logical action. */
  cut(): void {
    this.copy();
    const ids = [...this.selection];
    for (const id of ids) this.deleteShape(id);
  }

  /**
   * Insert a block of shapes (from cross-board paste or `.wbx` merge) with fresh ids,
   * remapped internal parent/connector references, and a single undo step.
   */
  insertShapes(shapes: Shape[], offset = 0): void {
    if (shapes.length === 0) return;
    const idMap = new Map<string, string>();
    for (const s of shapes) idMap.set(s.id, newId(s.type === 'connector' ? 'c' : 's'));

    const fresh: Shape[] = shapes.map((orig) => {
      const s = cloneShape(orig);
      s.id = idMap.get(orig.id)!;
      s.x += offset;
      s.y += offset;
      s.parentId = s.parentId && idMap.has(s.parentId) ? idMap.get(s.parentId)! : null;
      if (s.type === 'connector') {
        if (s.from?.shapeId) {
          if (idMap.has(s.from.shapeId)) s.from = { ...s.from, shapeId: idMap.get(s.from.shapeId)! };
          else if (!this.byId.has(s.from.shapeId)) s.from = { ...s.from, shapeId: undefined };
        }
        if (s.to?.shapeId) {
          if (idMap.has(s.to.shapeId)) s.to = { ...s.to, shapeId: idMap.get(s.to.shapeId)! };
          else if (!this.byId.has(s.to.shapeId)) s.to = { ...s.to, shapeId: undefined };
        }
      }
      return s;
    });

    const cmd: Command = {
      do: () => {
        this.selection.clear();
        for (const s of fresh) { this.insertShape(s); this.selection.add(s.id); }
        this.markOverlay();
        this.notifySelection();
      },
      undo: () => { for (const s of fresh) this.removeOne(s.id); this.markScene(); this.markOverlay(); this.notifySelection(); },
    };
    this.undo.push(cmd);
  }

  /** Paste from local or cross-tab clipboard with fresh ids, rehosting images across boards. */
  paste(offset = 16): void {
    let sourceBoardId = this.boardId;
    let items = this.clipboard;
    try {
      const raw = localStorage.getItem('wb_clipboard_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as { sourceBoardId?: string; shapes?: Shape[] };
        if (Array.isArray(parsed.shapes) && parsed.shapes.length > 0) {
          items = parsed.shapes;
          if (parsed.sourceBoardId) sourceBoardId = parsed.sourceBoardId;
        }
      }
    } catch {
      // fall back to in-memory clipboard
    }
    if (items.length === 0) return;

    if (sourceBoardId && this.boardId && sourceBoardId !== this.boardId) {
      const targetBoardId = this.boardId;
      const snapshot = items.map(cloneShape);
      void (async () => {
        for (const s of snapshot) {
          if (s.type === 'image' && s.assetId) {
            try {
              const res = await fetch(assetUrl(sourceBoardId, s.assetId));
              if (res.ok) {
                const bytes = new Uint8Array(await res.arrayBuffer());
                const mime = res.headers.get('Content-Type') || 'image/png';
                await putAsset(targetBoardId, s.assetId, bytes, mime);
              }
            } catch {
              // continue inserting even if an asset fetch fails
            }
          }
        }
        this.insertShapes(snapshot, offset);
      })();
      return;
    }

    this.insertShapes(items, offset);
  }

  /** Duplicate the selection in place (copy + paste), feature 9. */
  duplicate(): void { this.copy(); this.paste(); }

  // ============================================================ grouping (feature 6)
  /** True if `s` is a table or its center lies inside any table on the board. */
  isInsideTable(s: Shape): boolean {
    if (s.type === 'table') return true;
    const cx = s.x + s.width / 2;
    const cy = s.y + s.height / 2;
    return this.shapes.some(
      (t) => t.type === 'table' && t.id !== s.id && cx >= t.x && cx <= t.x + t.width && cy >= t.y && cy <= t.y + t.height,
    );
  }

  /** True when >= 2 selected shapes are eligible to be grouped (not inside a table). */
  canGroup(): boolean {
    const eligible = this.shapes.filter((s) => this.selection.has(s.id) && s.type !== 'group' && !this.isInsideTable(s));
    return eligible.length >= 2;
  }

  /** True when at least one selected shape is a group or belongs to a group. */
  canUngroup(): boolean {
    return this.shapes.some(
      (s) => this.selection.has(s.id) && (s.type === 'group' || (s.parentId != null && this.byId.get(s.parentId)?.type === 'group')),
    );
  }

  /** Group the current multi-selection under a new logical `group` shape (excluding shapes in a table). */
  group(): void {
    const members = this.shapes.filter((s) => this.selection.has(s.id) && s.type !== 'group' && !this.isInsideTable(s));
    if (members.length < 2) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const m of members) {
      const sb = shapeBounds(m);
      if (sb.x0 < x0) x0 = sb.x0;
      if (sb.y0 < y0) y0 = sb.y0;
      if (sb.x1 > x1) x1 = sb.x1;
      if (sb.y1 > y1) y1 = sb.y1;
    }
    if (!Number.isFinite(x0)) return;
    const g: Shape = {
      id: newId('g'), type: 'group', x: x0, y: y0, width: x1 - x0, height: y1 - y0,
      rotation: 0, zIndex: this.shapes.length, parentId: null,
      style: defaultStyle({ fill: 'none', stroke: 'none', strokeWidth: 0 }), name: 'Group',
    };
    const prevParents = new Map(members.map((s) => [s.id, s.parentId] as const));
    const cmd: Command = {
      do: () => {
        this.insertShape(g);
        for (const s of members) { s.parentId = g.id; this.emit({ kind: 'upsert', shape: cloneShape(s) }); }
        this.selectOnly(g.id);
      },
      undo: () => {
        for (const s of members) { s.parentId = prevParents.get(s.id) ?? null; this.emit({ kind: 'upsert', shape: cloneShape(s) }); }
        this.removeOne(g.id);
        this.selection.clear();
        for (const s of members) this.selection.add(s.id);
        this.markOverlay();
        this.notifySelection();
      },
    };
    this.undo.push(cmd);
  }

  /** Ungroup: detach children of every selected group and remove the group shells. */
  ungroup(): void {
    const groupIds = new Set<string>();
    for (const s of this.shapes) {
      if (!this.selection.has(s.id)) continue;
      if (s.type === 'group') groupIds.add(s.id);
      else if (s.parentId && this.byId.get(s.parentId)?.type === 'group') groupIds.add(s.parentId);
    }
    const groups = this.shapes.filter((s) => s.type === 'group' && groupIds.has(s.id));
    if (groups.length === 0) return;
    const gids = new Set(groups.map((g) => g.id));
    const children = this.shapes.filter((s) => s.parentId != null && gids.has(s.parentId));
    const parentById = new Map(children.map((c) => [c.id, c.parentId] as const));
    const cmd: Command = {
      do: () => {
        for (const c of children) { c.parentId = null; this.emit({ kind: 'upsert', shape: cloneShape(c) }); }
        for (const g of groups) this.removeOne(g.id);
        this.selection.clear();
        for (const c of children) this.selection.add(c.id);
        this.markScene();
        this.markOverlay();
        this.notifySelection();
      },
      undo: () => {
        for (const g of groups) this.insertShape(g);
        for (const c of children) { c.parentId = parentById.get(c.id) ?? null; this.emit({ kind: 'upsert', shape: cloneShape(c) }); }
        this.selection.clear();
        for (const g of groups) this.selection.add(g.id);
        this.markScene();
        this.markOverlay();
        this.notifySelection();
      },
    };
    this.undo.push(cmd);
  }

  setSnapEnabled(enabled: boolean) {
    this.snapEnabled = enabled;
    if (!enabled) {
      this.snapGuides = [];
      this.markOverlay();
    }
  }

  /** Sorted unique list of all tags present on shapes across the board. */
  allBoardTags(): string[] {
    const set = new Set<string>();
    for (const s of this.shapes) {
      for (const t of s.tags ?? []) set.add(t);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }

  /** Add a tag to every currently selected shape (one undo step). */
  addTagToSelection(rawTag: string): void {
    const tag = rawTag.trim();
    if (!tag || this.selection.size === 0) return;
    const targets = this.shapes.filter((s) => this.selection.has(s.id) && !(s.tags ?? []).includes(tag));
    if (targets.length === 0) return;
    const prev = new Map(targets.map((s) => [s.id, [...(s.tags ?? [])]] as const));
    this.undo.push({
      do: () => {
        for (const s of targets) {
          s.tags = [...(prev.get(s.id) ?? []), tag];
          this.emit({ kind: 'upsert', shape: cloneShape(s) });
        }
        this.markScene();
      },
      undo: () => {
        for (const s of targets) {
          s.tags = [...(prev.get(s.id) ?? [])];
          this.emit({ kind: 'upsert', shape: cloneShape(s) });
        }
        this.markScene();
      },
    });
  }

  /** Remove a tag from every currently selected shape (one undo step). */
  removeTagFromSelection(tag: string): void {
    if (!tag || this.selection.size === 0) return;
    const targets = this.shapes.filter((s) => this.selection.has(s.id) && (s.tags ?? []).includes(tag));
    if (targets.length === 0) return;
    const prev = new Map(targets.map((s) => [s.id, [...(s.tags ?? [])]] as const));
    this.undo.push({
      do: () => {
        for (const s of targets) {
          s.tags = (prev.get(s.id) ?? []).filter((t) => t !== tag);
          this.emit({ kind: 'upsert', shape: cloneShape(s) });
        }
        this.markScene();
      },
      undo: () => {
        for (const s of targets) {
          s.tags = [...(prev.get(s.id) ?? [])];
          this.emit({ kind: 'upsert', shape: cloneShape(s) });
        }
        this.markScene();
      },
    });
  }

  /** Select every shape on the board that carries `tag`. */
  selectByTag(tag: string): void {
    this.selection.clear();
    for (const s of this.shapes) {
      if ((s.tags ?? []).includes(tag)) this.selection.add(s.id);
    }
    this.markOverlay();
    this.notifySelection();
  }

  /** Return the frame containing all given non-frame shapes' centers, or null. */
  containingFrame(shapes: Shape[]): Shape | null {
    if (shapes.length === 0) return null;
    const nonFrames = shapes.filter((s) => s.type !== 'frame');
    if (nonFrames.length === 0) return null;
    for (const f of this.shapes) {
      if (f.type !== 'frame') continue;
      const allIn = nonFrames.every((s) => {
        const cx = s.x + s.width / 2;
        const cy = s.y + s.height / 2;
        return cx >= f.x && cx <= f.x + f.width && cy >= f.y && cy <= f.y + f.height;
      });
      if (allIn) return f;
    }
    return null;
  }

  /** Align or distribute the selected shapes relative to themselves or their containing frame. */
  alignSelection(
    op: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom' | 'dist-h' | 'dist-v',
    target: 'selection' | 'frame' = 'selection',
  ): void {
    const sel = this.shapes.filter((s) => this.selection.has(s.id) && s.type !== 'connector' && s.type !== 'group');
    if (sel.length === 0) return;

    const frame = target === 'frame' ? this.containingFrame(sel) : null;
    if (target === 'frame' && !frame) return;
    if (target === 'selection' && sel.length < 2) return;
    if ((op === 'dist-h' || op === 'dist-v') && sel.length < 3) return;

    let ref: Bounds;
    if (frame) {
      ref = { x0: frame.x, y0: frame.y, x1: frame.x + frame.width, y1: frame.y + frame.height };
    } else {
      ref = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      for (const s of sel) {
        if (s.x < ref.x0) ref.x0 = s.x;
        if (s.y < ref.y0) ref.y0 = s.y;
        if (s.x + s.width > ref.x1) ref.x1 = s.x + s.width;
        if (s.y + s.height > ref.y1) ref.y1 = s.y + s.height;
      }
    }

    const start = new Map<string, Geom>(sel.map((s) => [s.id, geomOf(s)]));
    const nextPos = new Map<string, { x: number; y: number }>();

    if (op === 'dist-h') {
      const sorted = [...sel].sort((a, b) => a.x - b.x);
      const totalW = sorted.reduce((sum, s) => sum + s.width, 0);
      const span = ref.x1 - ref.x0;
      const gap = (span - totalW) / Math.max(1, sorted.length - 1);
      let curX = ref.x0;
      for (const s of sorted) {
        nextPos.set(s.id, { x: curX, y: s.y });
        curX += s.width + gap;
      }
    } else if (op === 'dist-v') {
      const sorted = [...sel].sort((a, b) => a.y - b.y);
      const totalH = sorted.reduce((sum, s) => sum + s.height, 0);
      const span = ref.y1 - ref.y0;
      const gap = (span - totalH) / Math.max(1, sorted.length - 1);
      let curY = ref.y0;
      for (const s of sorted) {
        nextPos.set(s.id, { x: s.x, y: curY });
        curY += s.height + gap;
      }
    } else {
      const refCx = (ref.x0 + ref.x1) / 2;
      const refCy = (ref.y0 + ref.y1) / 2;
      for (const s of sel) {
        let x = s.x;
        let y = s.y;
        if (op === 'left') x = ref.x0;
        else if (op === 'center') x = refCx - s.width / 2;
        else if (op === 'right') x = ref.x1 - s.width;
        else if (op === 'top') y = ref.y0;
        else if (op === 'middle') y = refCy - s.height / 2;
        else if (op === 'bottom') y = ref.y1 - s.height;
        nextPos.set(s.id, { x, y });
      }
    }

    const changed = sel.some((s) => {
      const np = nextPos.get(s.id);
      return np && (Math.abs(np.x - s.x) > 0.01 || Math.abs(np.y - s.y) > 0.01);
    });
    if (!changed) return;

    this.commitGeometry(start, (s) => {
      const np = nextPos.get(s.id);
      if (np) { s.x = np.x; s.y = np.y; }
    });
  }

  /**
   * Snap dragged selection bounds to left/center/right and top/middle/bottom
   * of non-selected shapes within ~8 screen pixels.
   */
  private computeSnap(
    geom: Map<string, Geom>,
    delta: Point,
  ): { dx: number; dy: number; guides: { axis: 'x' | 'y'; pos: number }[] } {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const g0 of geom.values()) {
      const x0 = g0.x + delta.x, y0 = g0.y + delta.y;
      if (x0 < minX) minX = x0;
      if (y0 < minY) minY = y0;
      if (x0 + g0.width > maxX) maxX = x0 + g0.width;
      if (y0 + g0.height > maxY) maxY = y0 + g0.height;
    }
    if (!Number.isFinite(minX)) return { dx: delta.x, dy: delta.y, guides: [] };

    const dragXs = [minX, (minX + maxX) / 2, maxX];
    const dragYs = [minY, (minY + maxY) / 2, maxY];
    const tol = 8 / Math.max(0.1, this.viewport.zoom);

    let bestDx = 0, bestXDist = tol, snapXPos: number | null = null;
    let bestDy = 0, bestYDist = tol, snapYPos: number | null = null;

    for (const s of this.shapes) {
      if (geom.has(s.id) || s.type === 'connector' || s.type === 'group') continue;
      const tXs = [s.x, s.x + s.width / 2, s.x + s.width];
      const tYs = [s.y, s.y + s.height / 2, s.y + s.height];
      for (const dx0 of dragXs) {
        for (const tx of tXs) {
          const d = Math.abs(tx - dx0);
          if (d < bestXDist) {
            bestXDist = d;
            bestDx = tx - dx0;
            snapXPos = tx;
          }
        }
      }
      for (const dy0 of dragYs) {
        for (const ty of tYs) {
          const d = Math.abs(ty - dy0);
          if (d < bestYDist) {
            bestYDist = d;
            bestDy = ty - dy0;
            snapYPos = ty;
          }
        }
      }
    }

    const guides: { axis: 'x' | 'y'; pos: number }[] = [];
    if (snapXPos !== null) guides.push({ axis: 'x', pos: snapXPos });
    if (snapYPos !== null) guides.push({ axis: 'y', pos: snapYPos });
    return { dx: delta.x + bestDx, dy: delta.y + bestDy, guides };
  }
}

/** Deep-ish clone of a shape for wire emission (never ship a live model reference). */
function cloneShape(s: Shape): Shape {
  return JSON.parse(JSON.stringify(s)) as Shape;
}
