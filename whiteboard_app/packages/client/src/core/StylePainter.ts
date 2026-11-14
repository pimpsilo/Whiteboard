import type { Shape, Style } from '@wb/shared';
import type { Editor } from './Editor.js';
import type { Command } from './UndoStack.js';

/**
 * Format painter (feature 12).
 *
 * `captureStyle` snapshots a source shape's FULL style set; `paintStyle` copies that
 * snapshot onto a destination. `CopyStyleController` wires the 'copystyle' pointer
 * flow: capture once from a source, then paint onto one or many targets with each
 * paint action (single target OR a whole multi-selection) collapsing to ONE undo step.
 */

// Full Style set — every key in the frozen `Style` interface. Keeping this explicit
// (rather than Object.keys at runtime) means a contract change surfaces as a compile
// error here instead of silently dropping a field.
const STYLE_KEYS: (keyof Style)[] = [
  'fill',
  'stroke',
  'strokeWidth',
  'strokeStyle',
  'opacity',
  'radius',
  'bold',
  'italic',
  'fontSize',
  'fontFamily',
  'textColor',
  'align',
];

/** Capture one shape's style (deep copy of the plain style block). */
export function captureStyle(src: Shape): Style {
  return { ...src.style };
}

/** Paint a captured style onto a destination shape (covers the full Style set). */
export function paintStyle(dst: Shape, st: Style): void {
  for (const k of STYLE_KEYS) (dst.style as any)[k] = (st as any)[k];
}

/**
 * Drives the copy-style tool. Lifetime is a single tool activation:
 *   1. `capture(sourceId)` — grab the source style (also auto-captures if the user
 *      clicks a first shape while the clipboard is empty).
 *   2. `paintOnto(targetIds)` — apply to any number of targets as one undo step.
 *      Can be called repeatedly (sticky painter) until the tool is dismissed.
 */
export class CopyStyleController {
  private clipboard: Style | null = null;
  private sourceId: string | null = null;

  constructor(private editor: Editor) {}

  get hasStyle(): boolean {
    return this.clipboard != null;
  }

  get source(): string | null {
    return this.sourceId;
  }

  /** Reset between activations of the copy-style tool. */
  reset(): void {
    this.clipboard = null;
    this.sourceId = null;
  }

  /** Capture the style of `shapeId` (becomes the brush). No-op if shape missing. */
  capture(shapeId: string): boolean {
    const src = this.editor.shapes.find((s) => s.id === shapeId);
    if (!src) return false;
    this.clipboard = captureStyle(src);
    this.sourceId = shapeId;
    return true;
  }

  /**
   * Single click handler for the copystyle tool: if nothing captured yet, the click
   * captures the source; otherwise it paints onto that shape. Returns the phase that
   * ran so the caller/cursor can reflect it.
   */
  handleClick(shapeId: string): 'captured' | 'painted' | 'none' {
    if (!this.clipboard) {
      return this.capture(shapeId) ? 'captured' : 'none';
    }
    return this.paintOnto([shapeId]) ? 'painted' : 'none';
  }

  /**
   * Paint the captured style onto the given target shapes as ONE undo step.
   * Supports painting onto a multi-selection. Returns false if nothing to paint.
   */
  paintOnto(targetIds: string[]): boolean {
    if (!this.clipboard || targetIds.length === 0) return false;
    const brush = this.clipboard;
    const targets = this.editor.shapes.filter(
      (s) => targetIds.includes(s.id) && s.id !== this.sourceId,
    );
    if (targets.length === 0) return false;

    const before = new Map<string, Style>();
    for (const s of targets) before.set(s.id, { ...s.style });

    const editor = this.editor;
    const sink = editor as unknown as { emitOp?: (s: Shape) => void; updateShape?: (s: Shape) => void };
    const forward = (s: Shape) => {
      if (typeof sink.emitOp === 'function') sink.emitOp(s);
      else if (typeof sink.updateShape === 'function') sink.updateShape(s);
    };

    const cmd: Command = {
      do() {
        for (const s of targets) {
          paintStyle(s, brush);
          forward(s);
        }
        editor.markScene();
      },
      undo() {
        for (const s of targets) {
          const prev = before.get(s.id);
          if (prev) s.style = { ...prev };
          forward(s);
        }
        editor.markScene();
      },
    };
    editor.undo.push(cmd);
    return true;
  }
}
