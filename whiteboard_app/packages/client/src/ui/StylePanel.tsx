import React, { useCallback, useEffect, useState } from 'react';
import {
  COLOR_PRESETS,
  isValidColor,
  type Align,
  type StrokeStyle,
  type Style,
} from '@wb/shared';
import type { Editor } from '../core/Editor.js';
import type { Command } from '../core/UndoStack.js';
import {
  applyStyleToSelection,
  mixedKeys,
  representativeStyle,
  selectedShapes,
} from '../core/StyleOps.js';

/**
 * Contextual inspector for the current selection (feature 10).
 *  - Fill: COLOR_PRESETS swatches + custom #hex/rgb() (validated) + native picker
 *  - Border: color + width (0-10, 0 = none) + style (solid/dashed/dotted)
 *  - Text: bold / italic / size / font-family / color
 *  - A single shared "recent colors" palette (fill/border/text), persisted in
 *    localStorage, shown under each color control.
 *
 * Edits apply to the WHOLE selection via `applyStyleToSelection` (one undo step
 * per change). Rendering is owned by B2's Editor/Renderer — this panel only mutates
 * the model through the Editor's public surface.
 */

// ---- Recent-colors store (single shared palette), persisted on-host in the browser.
const KEY = 'wb_recent_colors_v1';
export function pushRecent(color: string, max = 10): void {
  if (!isValidColor(color)) return;
  const c = color.toLowerCase();
  let arr: string[] = [];
  try {
    arr = JSON.parse(localStorage.getItem(KEY) || '[]');
  } catch {
    arr = [];
  }
  const next = [c, ...arr.filter((x) => x !== c)].slice(0, max);
  localStorage.setItem(KEY, JSON.stringify(next));
  // Notify any mounted panels so the palette refreshes immediately.
  window.dispatchEvent(new CustomEvent('wb:recent-colors'));
}
export const getRecent = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '[]');
  } catch {
    return [];
  }
};

/** Back-compat: some callers referenced a fixed preset list. Mirror the shared presets. */
export const FILL_PRESETS: readonly string[] = COLOR_PRESETS;

const FONT_FAMILIES = [
  'Inter, sans-serif',
  'Arial, sans-serif',
  'Georgia, serif',
  'Times New Roman, serif',
  'Courier New, monospace',
  'Comic Sans MS, cursive',
];

const STROKE_STYLES: StrokeStyle[] = ['solid', 'dashed', 'dotted'];
const ALIGNS: Align[] = ['left', 'center', 'right'];

// ---------------------------------------------------------------------------
// Reusable swatch grid + color control
// ---------------------------------------------------------------------------

function Swatch({
  color,
  active,
  onPick,
  title,
}: {
  color: string;
  active?: boolean;
  onPick: (c: string) => void;
  title?: string;
}) {
  return (
    <button
      type="button"
      title={title ?? color}
      onClick={() => onPick(color)}
      style={{
        width: 20,
        height: 20,
        borderRadius: 4,
        background: color,
        border: active ? '2px solid #172b4d' : '1px solid #c1c7d0',
        cursor: 'pointer',
        padding: 0,
      }}
    />
  );
}

function ColorControl({
  label,
  value,
  mixed,
  recent,
  onChange,
}: {
  label: string;
  value: string;
  mixed?: boolean;
  recent: string[];
  onChange: (c: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const valid = isValidColor(draft);

  const commit = (c: string) => {
    if (isValidColor(c)) onChange(c);
  };

  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontSize: 11, color: '#5e6c84', marginBottom: 4 }}>
        {label}
        {mixed ? ' (mixed)' : ''}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 4 }}>
        {COLOR_PRESETS.map((c) => (
          <Swatch key={c} color={c} active={!mixed && c.toLowerCase() === value.toLowerCase()} onPick={commit} />
        ))}
      </div>
      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
        <input
          type="color"
          // Native picker only accepts #rrggbb; pass through when value is a hex6.
          value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : '#ffffff'}
          onChange={(e) => commit(e.target.value)}
          style={{ width: 28, height: 24, padding: 0, border: '1px solid #c1c7d0', borderRadius: 4 }}
          title="Color picker"
        />
        <input
          type="text"
          value={draft}
          spellCheck={false}
          placeholder="#hex or rgb()"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => commit(draft)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit(draft);
          }}
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 12,
            padding: '3px 6px',
            border: `1px solid ${valid ? '#c1c7d0' : '#ff5630'}`,
            borderRadius: 4,
          }}
        />
      </div>
      {recent.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
          <span style={{ fontSize: 10, color: '#97a0af', width: '100%' }}>Recent</span>
          {recent.map((c) => (
            <Swatch key={c} color={c} onPick={commit} title={`Recent: ${c}`} />
          ))}
        </div>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ padding: '8px 10px', borderBottom: '1px solid #ebecf0' }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: '#172b4d', marginBottom: 6 }}>{title}</div>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------

export function StylePanel({ editor }: { editor: React.MutableRefObject<Editor | null> }) {
  // Local tick to re-read the selection/style after external changes.
  const [, setTick] = useState(0);
  const rerender = useCallback(() => setTick((t) => t + 1), []);
  const [recent, setRecent] = useState<string[]>(getRecent());

  useEffect(() => {
    const onRecent = () => setRecent(getRecent());
    window.addEventListener('wb:recent-colors', onRecent);
    // Poll selection changes cheaply: the Editor doesn't yet expose a subscribe
    // hook (see integration note), so we listen for a conventional event that B2
    // MAY emit, and also offer a manual refresh via window event.
    const onSel = () => rerender();
    window.addEventListener('wb:selection-changed', onSel);
    return () => {
      window.removeEventListener('wb:recent-colors', onRecent);
      window.removeEventListener('wb:selection-changed', onSel);
    };
  }, [rerender]);

  const ed = editor.current;
  if (!ed) return null;
  const sel = selectedShapes(ed);
  const style = representativeStyle(ed);
  if (!style || sel.length === 0) return null;

  const mixed = mixedKeys(ed);

  const apply = (patch: Partial<Style>) => {
    applyStyleToSelection(ed, patch);
    rerender();
  };
  const applyColor = (patch: Partial<Style>, color: string) => {
    pushRecent(color);
    apply(patch);
  };

  const panelStyle: React.CSSProperties = {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 240,
    maxHeight: 'calc(100% - 16px)',
    overflowY: 'auto',
    background: '#ffffff',
    border: '1px solid #dfe1e6',
    borderRadius: 8,
    boxShadow: '0 4px 16px rgba(9,30,66,0.15)',
    zIndex: 5,
    fontFamily: 'Inter, sans-serif',
  };

  const tableShape = sel.length === 1 && sel[0].type === 'table' ? sel[0] : null;
  const mutateTableCells = (transform: (cells: string[][]) => string[][]) => {
    if (!tableShape) return;
    const prev = (tableShape.cells ?? [['', '', ''], ['', '', ''], ['', '', '']]).map((r) => [...r]);
    const prevColWidths = tableShape.colWidths ? [...tableShape.colWidths] : undefined;
    const prevRowHeights = tableShape.rowHeights ? [...tableShape.rowHeights] : undefined;
    const next = transform(prev.map((r) => [...r]));
    const nextRows = next.length;
    const nextCols = next[0]?.length || 1;
    const adjustFracs = (arr: number[] | undefined, count: number): number[] | undefined => {
      if (!arr) return undefined;
      if (arr.length === count) return [...arr];
      const resized = arr.length < count
        ? [...arr, ...Array(count - arr.length).fill(1 / Math.max(1, arr.length))]
        : arr.slice(0, count);
      const sum = resized.reduce((a, b) => a + b, 0) || 1;
      return resized.map((v) => v / sum);
    };
    const nextColWidths = adjustFracs(prevColWidths, nextCols);
    const nextRowHeights = adjustFracs(prevRowHeights, nextRows);
    const cmd: Command = {
      do() {
        tableShape.cells = next.map((r) => [...r]);
        tableShape.colWidths = nextColWidths ? [...nextColWidths] : undefined;
        tableShape.rowHeights = nextRowHeights ? [...nextRowHeights] : undefined;
        ed.updateShape({ ...tableShape, cells: tableShape.cells, colWidths: tableShape.colWidths, rowHeights: tableShape.rowHeights });
        rerender();
      },
      undo() {
        tableShape.cells = prev.map((r) => [...r]);
        tableShape.colWidths = prevColWidths ? [...prevColWidths] : undefined;
        tableShape.rowHeights = prevRowHeights ? [...prevRowHeights] : undefined;
        ed.updateShape({ ...tableShape, cells: tableShape.cells, colWidths: tableShape.colWidths, rowHeights: tableShape.rowHeights });
        rerender();
      },
    };
    ed.undo.push(cmd);
  };

  return (
    <div aria-label="Style inspector" style={panelStyle}>
      <div style={{ padding: '8px 10px', borderBottom: '1px solid #ebecf0', fontSize: 12, color: '#5e6c84' }}>
        {sel.length} object{sel.length === 1 ? '' : 's'} selected
      </div>

      {/* ARRANGE */}
      <Section title="Arrange">
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>
          <button
            type="button"
            onClick={() => ed.bringToFront()}
            title="Bring to front (Cmd/Ctrl+Shift+])"
            style={{ fontSize: 11, padding: '4px 6px', border: '1px solid #c1c7d0', borderRadius: 4, background: '#fff', cursor: 'pointer' }}
          >
            To Front
          </button>
          <button
            type="button"
            onClick={() => ed.bringForward()}
            title="Bring forward (Cmd/Ctrl+])"
            style={{ fontSize: 11, padding: '4px 6px', border: '1px solid #c1c7d0', borderRadius: 4, background: '#fff', cursor: 'pointer' }}
          >
            Forward
          </button>
          <button
            type="button"
            onClick={() => ed.sendBackward()}
            title="Send backward (Cmd/Ctrl+[)"
            style={{ fontSize: 11, padding: '4px 6px', border: '1px solid #c1c7d0', borderRadius: 4, background: '#fff', cursor: 'pointer' }}
          >
            Backward
          </button>
          <button
            type="button"
            onClick={() => ed.sendToBack()}
            title="Send to back (Cmd/Ctrl+Shift+[)"
            style={{ fontSize: 11, padding: '4px 6px', border: '1px solid #c1c7d0', borderRadius: 4, background: '#fff', cursor: 'pointer' }}
          >
            To Back
          </button>
        </div>
        {(sel.length >= 2 || ed.canUngroup()) && (
          <div style={{ display: 'flex', gap: 4, marginTop: 6 }}>
            <button
              type="button"
              disabled={!ed.canGroup()}
              onClick={() => { ed.group(); rerender(); }}
              title={ed.canGroup() ? 'Group selected shapes (Cmd/Ctrl+G)' : 'Select 2+ shapes outside tables to group'}
              style={{
                flex: 1,
                fontSize: 11,
                padding: '4px 6px',
                border: '1px solid #c1c7d0',
                borderRadius: 4,
                background: '#fff',
                color: ed.canGroup() ? '#172b4d' : '#a5adba',
                cursor: ed.canGroup() ? 'pointer' : 'not-allowed',
              }}
            >
              Group
            </button>
            <button
              type="button"
              disabled={!ed.canUngroup()}
              onClick={() => { ed.ungroup(); rerender(); }}
              title="Ungroup selection (Cmd/Ctrl+Shift+G)"
              style={{
                flex: 1,
                fontSize: 11,
                padding: '4px 6px',
                border: '1px solid #c1c7d0',
                borderRadius: 4,
                background: '#fff',
                color: ed.canUngroup() ? '#172b4d' : '#a5adba',
                cursor: ed.canUngroup() ? 'pointer' : 'not-allowed',
              }}
            >
              Ungroup
            </button>
          </div>
        )}
      </Section>

      {/* TABLE */}
      {tableShape && (() => {
        const rows = tableShape.cells?.length || 1;
        const cols = tableShape.cells?.[0]?.length || 1;
        return (
          <Section title="Table">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6, fontSize: 12 }}>
              <span style={{ color: '#42526e' }}>Rows ({rows})</span>
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  type="button"
                  disabled={rows <= 1}
                  onClick={() => mutateTableCells((c) => (c.length > 1 ? c.slice(0, -1) : c))}
                  style={{ fontSize: 12, padding: '2px 8px', border: '1px solid #c1c7d0', borderRadius: 4, background: '#fff', cursor: rows <= 1 ? 'not-allowed' : 'pointer' }}
                >
                  - Row
                </button>
                <button
                  type="button"
                  onClick={() => mutateTableCells((c) => [...c, Array(c[0]?.length || 1).fill('')])}
                  style={{ fontSize: 12, padding: '2px 8px', border: '1px solid #c1c7d0', borderRadius: 4, background: '#fff', cursor: 'pointer' }}
                >
                  + Row
                </button>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12 }}>
              <span style={{ color: '#42526e' }}>Cols ({cols})</span>
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  type="button"
                  disabled={cols <= 1}
                  onClick={() => mutateTableCells((c) => c.map((r) => (r.length > 1 ? r.slice(0, -1) : r)))}
                  style={{ fontSize: 12, padding: '2px 8px', border: '1px solid #c1c7d0', borderRadius: 4, background: '#fff', cursor: cols <= 1 ? 'not-allowed' : 'pointer' }}
                >
                  - Col
                </button>
                <button
                  type="button"
                  onClick={() => mutateTableCells((c) => c.map((r) => [...r, '']))}
                  style={{ fontSize: 12, padding: '2px 8px', border: '1px solid #c1c7d0', borderRadius: 4, background: '#fff', cursor: 'pointer' }}
                >
                  + Col
                </button>
              </div>
            </div>
          </Section>
        );
      })()}

      {/* FILL */}
      <Section title="Fill">
        <ColorControl
          label="Fill color"
          value={style.fill}
          mixed={mixed.has('fill')}
          recent={recent}
          onChange={(c) => applyColor({ fill: c }, c)}
        />
        <label style={{ fontSize: 11, color: '#5e6c84', display: 'block' }}>
          Opacity: {Math.round(style.opacity * 100)}%
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={style.opacity}
            onChange={(e) => apply({ opacity: Number(e.target.value) })}
            style={{ width: '100%' }}
          />
        </label>
      </Section>

      {/* BORDER */}
      <Section title="Border">
        <ColorControl
          label="Border color"
          value={style.stroke}
          mixed={mixed.has('stroke')}
          recent={recent}
          onChange={(c) => applyColor({ stroke: c }, c)}
        />
        <label style={{ fontSize: 11, color: '#5e6c84', display: 'block', marginBottom: 6 }}>
          Width: {style.strokeWidth}px{style.strokeWidth === 0 ? ' (none)' : ''}
          <input
            type="range"
            min={0}
            max={10}
            step={0.5}
            value={style.strokeWidth}
            onChange={(e) => apply({ strokeWidth: Number(e.target.value) })}
            style={{ width: '100%' }}
          />
        </label>
        <div style={{ display: 'flex', gap: 4 }}>
          {STROKE_STYLES.map((ss) => (
            <button
              key={ss}
              type="button"
              onClick={() => apply({ strokeStyle: ss })}
              style={{
                flex: 1,
                fontSize: 11,
                padding: '4px 0',
                textTransform: 'capitalize',
                border: '1px solid #c1c7d0',
                borderRadius: 4,
                background: !mixed.has('strokeStyle') && style.strokeStyle === ss ? '#deebff' : '#fff',
                cursor: 'pointer',
              }}
            >
              {ss}
            </button>
          ))}
        </div>
      </Section>

      {/* TEXT */}
      <Section title="Text">
        <div style={{ display: 'flex', gap: 4, marginBottom: 6 }}>
          <button
            type="button"
            onClick={() => apply({ bold: !style.bold })}
            style={{
              flex: 1,
              fontWeight: 700,
              padding: '4px 0',
              border: '1px solid #c1c7d0',
              borderRadius: 4,
              background: !mixed.has('bold') && style.bold ? '#deebff' : '#fff',
              cursor: 'pointer',
            }}
          >
            B
          </button>
          <button
            type="button"
            onClick={() => apply({ italic: !style.italic })}
            style={{
              flex: 1,
              fontStyle: 'italic',
              padding: '4px 0',
              border: '1px solid #c1c7d0',
              borderRadius: 4,
              background: !mixed.has('italic') && style.italic ? '#deebff' : '#fff',
              cursor: 'pointer',
            }}
          >
            I
          </button>
        </div>
        <label style={{ fontSize: 11, color: '#5e6c84', display: 'block', marginBottom: 6 }}>
          Font size: {style.fontSize}px
          <input
            type="range"
            min={8}
            max={96}
            step={1}
            value={style.fontSize}
            onChange={(e) => apply({ fontSize: Number(e.target.value) })}
            style={{ width: '100%' }}
          />
        </label>
        <select
          value={style.fontFamily}
          onChange={(e) => apply({ fontFamily: e.target.value })}
          style={{ width: '100%', fontSize: 12, padding: '3px 4px', marginBottom: 6, border: '1px solid #c1c7d0', borderRadius: 4 }}
        >
          {FONT_FAMILIES.map((f) => (
            <option key={f} value={f} style={{ fontFamily: f }}>
              {f.split(',')[0]}
            </option>
          ))}
          {/* If the selection's font isn't in the list, show it so it's not lost. */}
          {!FONT_FAMILIES.includes(style.fontFamily) && (
            <option value={style.fontFamily}>{style.fontFamily.split(',')[0]}</option>
          )}
        </select>
        <div style={{ display: 'flex', gap: 4, marginBottom: 8 }}>
          {ALIGNS.map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => apply({ align: a })}
              style={{
                flex: 1,
                fontSize: 11,
                padding: '4px 0',
                textTransform: 'capitalize',
                border: '1px solid #c1c7d0',
                borderRadius: 4,
                background: !mixed.has('align') && style.align === a ? '#deebff' : '#fff',
                cursor: 'pointer',
              }}
            >
              {a}
            </button>
          ))}
        </div>
        <ColorControl
          label="Text color"
          value={style.textColor}
          mixed={mixed.has('textColor')}
          recent={recent}
          onChange={(c) => applyColor({ textColor: c }, c)}
        />
      </Section>
    </div>
  );
}
