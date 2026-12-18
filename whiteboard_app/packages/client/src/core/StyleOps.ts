import {
  defaultStyle,
  findLibraryItem,
  newId,
  type Shape,
  type ShapeType,
  type Style,
} from '@wb/shared';
import type { Editor } from './Editor.js';
import type { Command } from './UndoStack.js';

/**
 * Styling & library operations (feature 10 + 11).
 *
 * These are pure helpers over the Editor's PUBLIC surface (`shapes`, `selection`,
 * `undo`, `viewport`, `markScene()`, `rebuildIndex()`). They deliberately do NOT
 * reach into render internals (owned by B2) and do NOT mutate `packages/shared`.
 *
 * INTEGRATION NOTE (flagged, not fixed): sync emission is not wired here. If/when
 * the Editor exposes an op sink (e.g. `editor.emitOp(shape)` / `editor.updateShape`),
 * these helpers opportunistically forward through `emitUpsert()` below. Until then
 * they mutate the local model + push one undo step + mark the scene dirty, which is
 * enough for a single-client build. See "Integration / contract gaps" in the report.
 */

/** Optional op-sink shape the Editor MAY expose later (B2/B3 seam). */
interface OpSink {
  emitOp?: (shape: Shape) => void;
  updateShape?: (shape: Shape) => void;
  addShape?: (shape: Shape) => void;
}

/** Forward a changed/added shape to the Editor's op sink if one exists (best-effort). */
function emitUpsert(editor: Editor, shape: Shape): void {
  const sink = editor as unknown as OpSink;
  if (typeof sink.emitOp === 'function') sink.emitOp(shape);
  else if (typeof sink.updateShape === 'function') sink.updateShape(shape);
}

/** Shapes currently selected, in document (z) order. */
export function selectedShapes(editor: Editor): Shape[] {
  if (editor.selection.size === 0) return [];
  return editor.shapes.filter((s) => editor.selection.has(s.id));
}

/**
 * The style shown in the inspector for the current selection. Uses the first
 * selected shape's style as the representative value (common pattern for
 * multi-select inspectors). Returns null when nothing is selected.
 */
export function representativeStyle(editor: Editor): Style | null {
  const sel = selectedShapes(editor);
  return sel.length ? { ...sel[0].style } : null;
}

/**
 * Per-field "mixed" detector: true when selected shapes disagree on a style key.
 * Lets the panel show a mixed/indeterminate state instead of a misleading value.
 */
export function mixedKeys(editor: Editor): Set<keyof Style> {
  const sel = selectedShapes(editor);
  const mixed = new Set<keyof Style>();
  if (sel.length < 2) return mixed;
  const first = sel[0].style;
  for (const s of sel.slice(1)) {
    (Object.keys(first) as (keyof Style)[]).forEach((k) => {
      if (s.style[k] !== first[k]) mixed.add(k);
    });
  }
  return mixed;
}

/**
 * Apply a partial style patch to EVERY selected shape as a single undo step.
 * Returns the number of shapes affected.
 */
export function applyStyleToSelection(editor: Editor, patch: Partial<Style>): number {
  const targets = selectedShapes(editor);
  if (targets.length === 0) return 0;

  // Capture before/after for a reversible command.
  const before = new Map<string, Style>();
  const after = new Map<string, Style>();
  for (const s of targets) {
    before.set(s.id, { ...s.style });
    after.set(s.id, { ...s.style, ...patch });
  }

  const cmd: Command = {
    do() {
      for (const s of targets) {
        const next = after.get(s.id);
        if (next) s.style = { ...next };
        emitUpsert(editor, s);
      }
      editor.markScene();
    },
    undo() {
      for (const s of targets) {
        const prev = before.get(s.id);
        if (prev) s.style = { ...prev };
        emitUpsert(editor, s);
      }
      editor.markScene();
    },
  };
  editor.undo.push(cmd);
  return targets.length;
}

/** Native vector types that have first-class shape kinds (not `type:'shape'`). */
const NATIVE_TYPES: Record<string, ShapeType> = {
  rect: 'rect',
  ellipse: 'ellipse',
  circle: 'ellipse',
  diamond: 'diamond',
  triangle: 'triangle',
  line: 'line',
  arrow: 'arrow',
};

/** Default box size per kind (world units). Libraries get a sensible default. */
function defaultSizeFor(kind: string): { width: number; height: number } {
  if (kind === 'line' || kind === 'arrow') return { width: 160, height: 0 };
  if (kind === 'vsm_kaizen') return { width: 120, height: 120 };
  if (kind === 'circle') return { width: 100, height: 100 };
  return { width: 140, height: 90 };
}

/**
 * Translate a library `kind` into a concrete Shape skeleton. Native primitives use
 * their real `ShapeType`; everything else becomes `type:'shape'` discriminated by
 * `kind` (per the frozen data model). `roundrect` is a rect with a large radius.
 */
export function makeLibraryShape(kind: string, at: { x: number; y: number }): Shape {
  const item = findLibraryItem(kind);
  const { width, height } = defaultSizeFor(kind);
  const native = NATIVE_TYPES[kind];
  const type: ShapeType = native ?? 'shape';

  const style = defaultStyle(kind === 'roundrect' ? { radius: 16 } : {});

  const shape: Shape = {
    id: newId('s'),
    type,
    x: at.x,
    y: at.y,
    width,
    height,
    rotation: 0,
    zIndex: 0,
    parentId: null,
    style,
    text: '',
  };
  // Keep `kind` for non-native library items so the renderer/shapeSvg can dispatch.
  if (!native) shape.kind = kind;
  else if (kind === 'roundrect' || kind === 'circle') shape.kind = kind;
  if (item) shape.name = item.label;
  return shape;
}

/** World-space point roughly centered in the current viewport (fallback placement). */
function viewportDropPoint(editor: Editor): { x: number; y: number } {
  const vp = editor.viewport;
  // Without stage dimensions here, bias toward a visible region near the origin.
  return { x: vp.scrollX + 180 / vp.zoom, y: vp.scrollY + 120 / vp.zoom };
}

/**
 * Add a library shape to the board as a single undo step, select it, and return it.
 * `at` is an optional world-space position (e.g. a drop point from the Toolbar);
 * when omitted a viewport-relative fallback is used.
 */
export function addEmojiShape(
  editor: Editor,
  emoji: string,
  at?: { x: number; y: number },
): Shape {
  const drop = at ?? viewportDropPoint(editor);
  const shape: Shape = {
    id: newId('s'),
    type: 'text',
    x: drop.x,
    y: drop.y,
    width: 72,
    height: 72,
    rotation: 0,
    zIndex: editor.shapes.length,
    parentId: null,
    style: defaultStyle({ fill: 'transparent', stroke: 'none', strokeWidth: 0, fontSize: 48, align: 'center' }),
    text: emoji,
    name: emoji,
  };
  const sink = editor as unknown as OpSink & { deleteShape?: (id: string) => void };
  const cmd: Command = {
    do() {
      if (typeof sink.addShape === 'function') sink.addShape(shape);
      else {
        editor.shapes.push(shape);
        emitUpsert(editor, shape);
        editor.rebuildIndex();
        editor.markScene();
      }
      editor.selection.clear();
      editor.selection.add(shape.id);
      editor.markOverlay();
    },
    undo() {
      if (typeof sink.deleteShape === 'function') sink.deleteShape(shape.id);
      else {
        const i = editor.shapes.findIndex((s) => s.id === shape.id);
        if (i >= 0) editor.shapes.splice(i, 1);
        editor.rebuildIndex();
        editor.markScene();
      }
      editor.selection.delete(shape.id);
      editor.markOverlay();
    },
  };
  editor.undo.push(cmd);
  cmd.do();
  return shape;
}

export function addLibraryShape(
  editor: Editor,
  kind: string,
  at?: { x: number; y: number },
  custom?: { label: string; svg: string; width: number; height: number },
  showNameOnBoard?: boolean,
): Shape {
  const shape = makeLibraryShape(kind, at ?? viewportDropPoint(editor));
  if (custom) {
    shape.type = 'shape';
    shape.kind = 'custom_svg';
    shape.width = custom.width;
    shape.height = custom.height;
    shape.name = custom.label;
    shape.style = defaultStyle({ fill: 'transparent', stroke: 'none', strokeWidth: 0 });
    shape.meta = { svg: custom.svg };
  }
  if (showNameOnBoard && shape.name) {
    shape.text = shape.name;
  }
  shape.zIndex = editor.shapes.length;

  const sink = editor as unknown as OpSink & { deleteShape?: (id: string) => void };
  const cmd: Command = {
    do() {
      if (typeof sink.addShape === 'function') {
        sink.addShape(shape);
      } else {
        editor.shapes.push(shape);
        emitUpsert(editor, shape);
        editor.rebuildIndex();
        editor.markScene();
      }
      editor.selection.clear();
      editor.selection.add(shape.id);
      editor.markOverlay();
    },
    undo() {
      if (typeof sink.deleteShape === 'function') {
        sink.deleteShape(shape.id);
      } else {
        const i = editor.shapes.findIndex((s) => s.id === shape.id);
        if (i >= 0) editor.shapes.splice(i, 1);
        editor.rebuildIndex();
        editor.markScene();
      }
      editor.selection.delete(shape.id);
      editor.markOverlay();
    },
  };
  editor.undo.push(cmd);
  return shape;
}
