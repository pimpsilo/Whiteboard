import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { tableGrid, worldToScreen, type Shape } from '@wb/shared';
import type { Editor } from '../core/Editor.js';
import type { Command } from '../core/UndoStack.js';

/**
 * Inline text editor overlay (feature 10/11).
 *
 * Renders a <textarea> positioned OVER a shape's screen box, with a higher z-index
 * than the canvas/overlay so — for shapes drawn as SVG — the editor sits ABOVE the
 * shape art. On open, existing text is SELECTED so typing replaces it (newly created
 * shapes open empty + focused, matching "open for editing immediately").
 *
 * Integration contract (flagged): this component expects the host to tell it WHICH
 * shape is being edited. B2/B4 own the double-click → begin-edit gesture. Until that
 * is wired, `App`/host can drive editing via the `editingId` prop (e.g. set it when
 * `addLibraryShape` returns a new shape). The component reads geometry from the live
 * Editor each frame-ish via `editor.viewport` + the shape's world box.
 */

export interface InlineTextEditorProps {
  editor: React.MutableRefObject<Editor | null>;
  /** Id of the shape currently being text-edited, or null when not editing. */
  editingId: string | null;
  /** Optional cell coordinates when editing a table shape. */
  editingCell?: { row: number; col: number } | null;
  /** Called when editing ends (commit or cancel). */
  onClose: () => void;
  /** Whether to pre-select existing text on open (default true). */
  selectOnOpen?: boolean;
}

export function InlineTextEditor({
  editor,
  editingId,
  editingCell = null,
  onClose,
  selectOnOpen = true,
}: InlineTextEditorProps) {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState('');
  const originalRef = useRef<string>('');
  const shapeRef = useRef<Shape | null>(null);

  // Load the shape + seed the textarea when editing starts.
  useEffect(() => {
    const ed = editor.current;
    if (!ed || !editingId) {
      shapeRef.current = null;
      return;
    }
    const shape = ed.shapes.find((s) => s.id === editingId) ?? null;
    shapeRef.current = shape;
    let text = '';
    if (shape) {
      if (shape.type === 'table' && editingCell) {
        text = shape.cells?.[editingCell.row]?.[editingCell.col] ?? '';
      } else if (shape.type === 'frame') {
        text = shape.text ?? shape.name ?? 'Frame';
      } else {
        text = shape.text ?? '';
      }
    }
    originalRef.current = text;
    setValue(text);
  }, [editor, editingId, editingCell]);

  // Focus + select after the textarea mounts.
  useLayoutEffect(() => {
    if (!editingId) return;
    const ta = taRef.current;
    if (!ta) return;
    ta.focus();
    if (selectOnOpen && ta.value.length > 0) ta.select();
    else ta.setSelectionRange(ta.value.length, ta.value.length);
  }, [editingId, selectOnOpen]);

  if (!editingId) return null;
  const ed = editor.current;
  const shape = ed?.shapes.find((s) => s.id === editingId) ?? shapeRef.current;
  if (!ed || !shape) return null;

  // Compute screen-space box from the shape's world box.
  const vp = ed.viewport;
  const tl = worldToScreen(vp, shape.x, shape.y);
  const w = shape.width * vp.zoom;
  const h = shape.height * vp.zoom;

  const commit = () => {
    const s = shapeRef.current;
    const editor2 = editor.current;
    if (!s || !editor2) {
      onClose();
      return;
    }
    const next = value;
    const prev = originalRef.current;
    if (next !== prev) {
      const sink = editor2 as unknown as {
        emitOp?: (sh: Shape) => void;
        updateShape?: (sh: Shape) => void;
      };
      const forward = (sh: Shape) => {
        if (typeof sink.emitOp === 'function') sink.emitOp(sh);
        else if (typeof sink.updateShape === 'function') sink.updateShape(sh);
      };
      const cmd: Command = {
        do() {
          if (s.type === 'table' && editingCell) {
            const cells = (s.cells ?? [['', '', ''], ['', '', ''], ['', '', '']]).map((r) => [...r]);
            while (cells.length <= editingCell.row) cells.push([]);
            while (cells[editingCell.row].length <= editingCell.col) cells[editingCell.row].push('');
            cells[editingCell.row][editingCell.col] = next;
            s.cells = cells;
          } else {
            s.text = next;
          }
          forward(s);
          editor2.markScene();
        },
        undo() {
          if (s.type === 'table' && editingCell) {
            const cells = (s.cells ?? [['', '', ''], ['', '', ''], ['', '', '']]).map((r) => [...r]);
            if (cells[editingCell.row]) cells[editingCell.row][editingCell.col] = prev;
            s.cells = cells;
          } else {
            s.text = prev;
          }
          forward(s);
          editor2.markScene();
        },
      };
      editor2.undo.push(cmd);
    }
    onClose();
  };

  const cancel = () => {
    setValue(originalRef.current);
    onClose();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      cancel();
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || shape.type === 'frame')) {
      // Cmd/Ctrl+Enter commits (and plain Enter commits frame title); otherwise Enter inserts a newline.
      e.preventDefault();
      commit();
    }
  };

  const st = shape.style;
  const isFrame = shape.type === 'frame';
  const isTableCell = shape.type === 'table' && editingCell != null;
  const grid = isTableCell ? tableGrid(shape) : null;
  const cIdx = editingCell?.col ?? 0;
  const rIdx = editingCell?.row ?? 0;
  const boxLeft = isTableCell && grid ? worldToScreen(vp, grid.xs[cIdx] ?? shape.x, shape.y).x : tl.x;
  const boxTop = isFrame
    ? tl.y - 28
    : isTableCell && grid
      ? worldToScreen(vp, shape.x, grid.ys[rIdx] ?? shape.y).y
      : tl.y;
  const cellW = isTableCell && grid ? ((grid.xs[cIdx + 1] ?? shape.x + shape.width) - (grid.xs[cIdx] ?? shape.x)) * vp.zoom : w;
  const cellH = isTableCell && grid ? ((grid.ys[rIdx + 1] ?? shape.y + shape.height) - (grid.ys[rIdx] ?? shape.y)) * vp.zoom : h;
  const boxWidth = isFrame ? Math.max(160, Math.min(w, 320)) : isTableCell ? Math.max(24, cellW) : Math.max(16, w);
  const boxHeight = isFrame ? 26 : isTableCell ? Math.max(24, cellH) : Math.max(16, h);
  return (
    <textarea
      ref={taRef}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={onKeyDown}
      spellCheck={false}
      style={{
        position: 'absolute',
        left: boxLeft,
        top: boxTop,
        width: boxWidth,
        height: boxHeight,
        // Above both canvas layers (scene z=1, overlay z=2) so it covers SVG art.
        zIndex: 10,
        margin: 0,
        padding: isFrame ? '2px 6px' : 4,
        boxSizing: 'border-box',
        resize: 'none',
        border: '1px solid #5b9bf7',
        borderRadius: isFrame ? 4 : 0,
        outline: 'none',
        background: isFrame || isTableCell ? '#ffffff' : 'transparent',
        textAlign: isFrame || isTableCell ? 'left' : st.align,
        fontWeight: isFrame ? 600 : (st.bold ? 700 : 400),
        fontStyle: st.italic ? 'italic' : 'normal',
        fontSize: isFrame ? 13 : st.fontSize * vp.zoom,
        fontFamily: st.fontFamily,
        color: isFrame ? '#172b4d' : st.textColor,
        lineHeight: 1.2,
        overflow: 'hidden',
      }}
    />
  );
}
