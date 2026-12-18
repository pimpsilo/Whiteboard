import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  COLOR_PRESETS,
  isValidColor,
  shapeBounds,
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
import { AlignIconButton, ArrangeIcon, IconTooltipButton, StrokeStyleIcon, TextAlignIcon, type AlignOp } from './AlignIcons.js';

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
  compact = false,
}: {
  label: string;
  value: string;
  mixed?: boolean;
  recent: string[];
  onChange: (c: string) => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; right: number }>({ top: 0, right: 8 });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => setDraft(value), [value]);
  const valid = isValidColor(draft);

  const commit = (c: string) => {
    if (isValidColor(c)) onChange(c);
  };

  useEffect(() => {
    if (!open) return;
    const updatePos = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const right = Math.max(8, window.innerWidth - rect.right);
      const estHeight = 210;
      if (rect.bottom + estHeight > window.innerHeight && rect.top > estHeight) {
        setPos({ bottom: window.innerHeight - rect.top + 4, right });
      } else {
        setPos({ top: rect.bottom + 4, right });
      }
    };
    updatePos();

    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', updatePos);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updatePos);
    };
  }, [open]);

  const isTransparent = value === 'none' || value === 'transparent';

  return (
    <div style={{ position: 'relative', marginBottom: compact ? 0 : 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        {!compact && (
          <span style={{ fontSize: 11, color: '#5e6c84' }}>
            {label}
            {mixed ? ' (mixed)' : ''}
          </span>
        )}
        <button
          ref={triggerRef}
          type="button"
          title={label}
          aria-label={label}
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={() => setOpen((o) => !o)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: compact ? 4 : 6,
            padding: compact ? '4px 6px' : '3px 7px',
            borderRadius: 5,
            border: open ? '1px solid #4c9aff' : compact ? '1px solid transparent' : '1px solid #c1c7d0',
            background: open ? '#f4f5f7' : compact ? 'transparent' : '#ffffff',
            cursor: 'pointer',
            fontSize: 11,
            color: '#172b4d',
          }}
        >
          <span
            style={{
              width: compact ? 16 : 14,
              height: compact ? 16 : 14,
              borderRadius: compact ? '50%' : 3,
              border: '1px solid #c1c7d0',
              background: isTransparent
                ? 'repeating-conic-gradient(#dfe1e6 0% 25%, #fff 0% 50%) 50% / 8px 8px'
                : value,
              flexShrink: 0,
            }}
          />
          {!compact && (
            <span
              style={{
                fontFamily: 'monospace',
                maxWidth: 68,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {mixed ? 'Mixed' : value}
            </span>
          )}
          <span style={{ fontSize: 9, color: '#5e6c84' }}>▾</span>
        </button>
      </div>

      {open && (
        <div
          ref={popoverRef}
          role="dialog"
          aria-label={`${label} picker`}
          style={{
            ...(compact
              ? {
                  position: 'absolute',
                  top: 'calc(100% + 6px)',
                  left: 0,
                }
              : {
                  position: 'fixed',
                  top: pos.top,
                  bottom: pos.bottom,
                  right: pos.right,
                }),
            width: 216,
            padding: 10,
            background: '#ffffff',
            border: '1px solid #dfe1e6',
            borderRadius: 8,
            boxShadow: '0 8px 24px rgba(9,30,66,0.18)',
            zIndex: 1000,
          }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 20px)', justifyContent: 'space-between', gap: 6, marginBottom: 8 }}>
            {COLOR_PRESETS.map((c) => (
              <Swatch
                key={c}
                color={c}
                active={!mixed && c.toLowerCase() === value.toLowerCase()}
                onPick={(picked) => {
                  commit(picked);
                  setOpen(false);
                }}
              />
            ))}
          </div>
          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            <input
              type="color"
              // Native picker only accepts #rrggbb; pass through when value is a hex6.
              value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : '#ffffff'}
              onChange={(e) => commit(e.target.value)}
              style={{ width: 28, height: 24, padding: 0, border: '1px solid #c1c7d0', borderRadius: 4, flexShrink: 0 }}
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
                if (e.key === 'Enter') {
                  commit(draft);
                  if (isValidColor(draft)) setOpen(false);
                }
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
            <div style={{ marginTop: 8, paddingTop: 6, borderTop: '1px solid #ebecf0' }}>
              <div style={{ fontSize: 10, color: '#97a0af', marginBottom: 4 }}>Recent</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 20px)', justifyContent: 'space-between', gap: 6 }}>
                {recent.map((c) => (
                  <Swatch
                    key={c}
                    color={c}
                    onPick={(picked) => {
                      commit(picked);
                      setOpen(false);
                    }}
                    title={`Recent: ${c}`}
                  />
                ))}
              </div>
            </div>
          )}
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
  const [alignTarget, setAlignTarget] = useState<'selection' | 'frame'>('selection');
  const [moreOpen, setMoreOpen] = useState(false);
  const [inspectorExpanded, setInspectorExpanded] = useState(false);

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
  const sel = ed ? selectedShapes(ed) : [];
  const selKey = sel.map((s) => s.id).join(',');
  const isSingleSticky = sel.length === 1 && sel[0].type === 'sticky';

  useEffect(() => {
    setInspectorExpanded(false);
  }, [selKey]);

  useEffect(() => {
    if (!isSingleSticky || inspectorExpanded) return;
    const onMove = (e: PointerEvent) => {
      if (e.buttons > 0) rerender();
    };
    window.addEventListener('wheel', rerender, { passive: true });
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', rerender);
    window.addEventListener('resize', rerender);
    window.addEventListener('wb:redraw-scene', rerender);
    return () => {
      window.removeEventListener('wheel', rerender);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', rerender);
      window.removeEventListener('resize', rerender);
      window.removeEventListener('wb:redraw-scene', rerender);
    };
  }, [isSingleSticky, inspectorExpanded, rerender]);

  if (!ed) return null;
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

  if (isSingleSticky && !inspectorExpanded) {
    const sticky = sel[0];
    const b = shapeBounds(sticky);
    const topCenter = ed.toScreen((b.x0 + b.x1) / 2, b.y0);
    const stageW = ed.renderer.scene.clientWidth || window.innerWidth;
    const left = Math.min(Math.max(165, topCenter.x), Math.max(165, stageW - 165));
    const top = Math.max(52, topCenter.y - 10);
    const quickSizes = [12, 14, 18, 24, 32];
    const sizeOptions = quickSizes.includes(style.fontSize)
      ? quickSizes
      : [...quickSizes, style.fontSize].sort((a, b) => a - b);

    return (
      <div
        role="toolbar"
        aria-label="Sticky note quick actions"
        style={{
          position: 'absolute',
          left,
          top,
          transform: 'translate(-50%, -100%)',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          padding: '4px 6px',
          background: '#ffffff',
          border: '1px solid #dfe1e6',
          borderRadius: 8,
          boxShadow: '0 4px 14px rgba(9,30,66,0.16)',
          zIndex: 6,
          fontFamily: 'Inter, sans-serif',
          whiteSpace: 'nowrap',
        }}
      >
        <ColorControl
          label="Fill color"
          value={style.fill}
          mixed={mixed.has('fill')}
          recent={recent}
          onChange={(c) => applyColor({ fill: c }, c)}
          compact
        />
        <span style={{ width: 1, height: 18, background: '#ebecf0', margin: '0 2px' }} />
        <select
          aria-label="Font size"
          title="Font size"
          value={style.fontSize}
          onChange={(e) => apply({ fontSize: Number(e.target.value) })}
          style={{
            fontSize: 11,
            padding: '3px 4px',
            border: '1px solid #dfe1e6',
            borderRadius: 4,
            background: '#ffffff',
            color: '#172b4d',
            cursor: 'pointer',
          }}
        >
          {sizeOptions.map((sz) => (
            <option key={sz} value={sz}>
              {sz}px
            </option>
          ))}
        </select>
        <button
          type="button"
          title="Bold"
          aria-label="Bold"
          aria-pressed={!mixed.has('bold') && style.bold}
          onClick={() => apply({ bold: !style.bold })}
          style={{
            width: 26,
            height: 26,
            fontWeight: 700,
            fontSize: 12,
            border: '1px solid transparent',
            borderRadius: 4,
            background: !mixed.has('bold') && style.bold ? '#deebff' : 'transparent',
            color: !mixed.has('bold') && style.bold ? '#0747a6' : '#42526e',
            cursor: 'pointer',
          }}
        >
          B
        </button>
        {ALIGNS.map((a) => {
          const isActive = !mixed.has('align') && style.align === a;
          return (
            <button
              key={a}
              type="button"
              title={`Align text ${a}`}
              aria-label={`Align text ${a}`}
              aria-pressed={isActive}
              onClick={() => apply({ align: a })}
              style={{
                width: 26,
                height: 26,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: '1px solid transparent',
                borderRadius: 4,
                background: isActive ? '#deebff' : 'transparent',
                cursor: 'pointer',
                padding: 0,
              }}
            >
              <TextAlignIcon op={a} active={isActive} />
            </button>
          );
        })}
        <span style={{ width: 1, height: 18, background: '#ebecf0', margin: '0 2px' }} />
        <button
          type="button"
          title="Duplicate (Cmd/Ctrl+D)"
          aria-label="Duplicate"
          onClick={() => { ed.duplicate(); rerender(); }}
          style={{
            width: 26,
            height: 26,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            border: '1px solid transparent',
            borderRadius: 4,
            background: 'transparent',
            color: '#42526e',
            fontSize: 13,
            cursor: 'pointer',
          }}
        >
          ⧉
        </button>
        <button
          type="button"
          title="Delete (Backspace)"
          aria-label="Delete"
          onClick={() => { ed.deleteShape(sticky.id); rerender(); }}
          style={{
            width: 26,
            height: 26,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            border: '1px solid transparent',
            borderRadius: 4,
            background: 'transparent',
            color: '#de350b',
            fontSize: 13,
            cursor: 'pointer',
          }}
        >
          ✕
        </button>
        <button
          type="button"
          title="More styling options"
          aria-label="More styling options"
          onClick={() => setInspectorExpanded(true)}
          style={{
            height: 26,
            padding: '0 6px',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            border: '1px solid transparent',
            borderRadius: 4,
            background: 'transparent',
            color: '#42526e',
            fontSize: 12,
            fontWeight: 700,
            letterSpacing: 1,
            cursor: 'pointer',
          }}
        >
          •••
        </button>
      </div>
    );
  }

  return (
    <div aria-label="Style inspector" style={panelStyle}>
      <div
        style={{
          padding: '8px 10px',
          borderBottom: '1px solid #ebecf0',
          fontSize: 12,
          color: '#5e6c84',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <span>
          {sel.length} object{sel.length === 1 ? '' : 's'} selected
        </span>
        {isSingleSticky && (
          <button
            type="button"
            onClick={() => setInspectorExpanded(false)}
            style={{
              fontSize: 10,
              padding: '2px 6px',
              border: '1px solid #dfe1e6',
              borderRadius: 4,
              background: '#f4f5f7',
              color: '#5e6c84',
              cursor: 'pointer',
            }}
          >
            Compact
          </button>
        )}
      </div>

      {/* ALIGN */}
      {(() => {
        const frame = ed.containingFrame(sel);
        if (sel.length < 2 && !frame) return null;
        const effectiveTarget: 'selection' | 'frame' =
          alignTarget === 'frame' && frame ? 'frame' : 'selection';
        const canAlign = sel.length >= 2 || (effectiveTarget === 'frame' && sel.length >= 1 && !!frame);
        const canDist = sel.length >= 3;
        const alignBtn = (op: AlignOp, title: string, enabled: boolean) => (
          <AlignIconButton
            key={op}
            op={op}
            label={title}
            disabled={!enabled}
            onClick={() => { ed.alignSelection(op, effectiveTarget); rerender(); }}
          />
        );
        return (
          <Section title="Align">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4 }}>
              {alignBtn('left', 'Align Left', canAlign)}
              {alignBtn('center', 'Align Center', canAlign)}
              {alignBtn('right', 'Align Right', canAlign)}
              {alignBtn('dist-h', 'Distribute Horizontally', canDist)}
              {alignBtn('top', 'Align Top', canAlign)}
              {alignBtn('middle', 'Align Middle', canAlign)}
              {alignBtn('bottom', 'Align Bottom', canAlign)}
              {alignBtn('dist-v', 'Distribute Vertically', canDist)}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 6, paddingTop: 6, borderTop: '1px solid #ebecf0' }}>
              <button
                type="button"
                onClick={() => setAlignTarget('selection')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 11,
                  padding: '3px 6px',
                  border: '1px solid transparent',
                  borderRadius: 4,
                  background: effectiveTarget === 'selection' ? '#deebff' : 'transparent',
                  color: '#172b4d',
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <span style={{ width: 12, textAlign: 'center' }}>{effectiveTarget === 'selection' ? '✓' : ''}</span>
                <span>Align Selected Objects</span>
              </button>
              <button
                type="button"
                disabled={!frame}
                onClick={() => setAlignTarget('frame')}
                title={frame ? `Align within "${frame.text || 'Frame'}"` : 'Place selected objects inside a Frame to enable'}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 11,
                  padding: '3px 6px',
                  border: '1px solid transparent',
                  borderRadius: 4,
                  background: effectiveTarget === 'frame' ? '#deebff' : 'transparent',
                  color: frame ? '#172b4d' : '#a5adba',
                  cursor: frame ? 'pointer' : 'not-allowed',
                  textAlign: 'left',
                }}
              >
                <span style={{ width: 12, textAlign: 'center' }}>{effectiveTarget === 'frame' ? '✓' : ''}</span>
                <span>Align to Frame</span>
              </button>
            </div>
          </Section>
        );
      })()}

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
      </Section>

      {/* BORDER */}
      {(() => {
        const hasBorder = mixed.has('strokeWidth') || style.strokeWidth > 0;
        if (!hasBorder) {
          return (
            <div style={{ padding: '8px 10px', borderBottom: '1px solid #ebecf0', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: '#172b4d' }}>Border</span>
              <button
                type="button"
                onClick={() => {
                  const needsStroke = style.stroke === 'none' || style.stroke === 'transparent';
                  apply(needsStroke ? { strokeWidth: 2, stroke: '#172b4d' } : { strokeWidth: 2 });
                }}
                style={{
                  fontSize: 11,
                  padding: '3px 8px',
                  border: '1px solid #c1c7d0',
                  borderRadius: 4,
                  background: '#ffffff',
                  color: '#42526e',
                  cursor: 'pointer',
                }}
              >
                + Add
              </button>
            </div>
          );
        }
        return (
          <Section title="Border">
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: -24, marginBottom: 8 }}>
              <button
                type="button"
                onClick={() => apply({ strokeWidth: 0 })}
                style={{
                  fontSize: 10,
                  padding: '2px 6px',
                  border: '1px solid #dfe1e6',
                  borderRadius: 4,
                  background: '#f4f5f7',
                  color: '#5e6c84',
                  cursor: 'pointer',
                }}
              >
                Remove
              </button>
            </div>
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
              {STROKE_STYLES.map((ss) => {
                const isActive = !mixed.has('strokeStyle') && style.strokeStyle === ss;
                const label = `${ss.charAt(0).toUpperCase() + ss.slice(1)} border`;
                return (
                  <IconTooltipButton
                    key={ss}
                    icon={<StrokeStyleIcon op={ss} active={isActive} />}
                    label={label}
                    active={isActive}
                    onClick={() => apply({ strokeStyle: ss })}
                  />
                );
              })}
            </div>
          </Section>
        );
      })()}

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
        <div style={{ display: 'flex', gap: 4, marginBottom: 8 }}>
          {ALIGNS.map((a) => {
            const isActive = !mixed.has('align') && style.align === a;
            const label = `Align text ${a}`;
            return (
              <IconTooltipButton
                key={a}
                icon={<TextAlignIcon op={a} active={isActive} />}
                label={label}
                active={isActive}
                onClick={() => apply({ align: a })}
              />
            );
          })}
        </div>
        <ColorControl
          label="Text color"
          value={style.textColor}
          mixed={mixed.has('textColor')}
          recent={recent}
          onChange={(c) => applyColor({ textColor: c }, c)}
        />
      </Section>

      {/* MORE (Arrange, Opacity, Font) */}
      <div style={{ padding: '8px 10px' }}>
        <button
          type="button"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((o) => !o)}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: 'transparent',
            border: 'none',
            padding: 0,
            fontSize: 12,
            fontWeight: 700,
            color: '#172b4d',
            cursor: 'pointer',
          }}
        >
          <span>More</span>
          <span style={{ fontSize: 10, color: '#5e6c84' }}>{moreOpen ? '▴' : '▾'}</span>
        </button>
        {moreOpen && (
          <div style={{ marginTop: 8 }}>
            <div style={{ fontSize: 11, color: '#5e6c84', marginBottom: 4 }}>Arrange</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4, marginBottom: 8 }}>
              <IconTooltipButton
                icon={<ArrangeIcon op="to-front" />}
                label="Bring to front (Cmd/Ctrl+Shift+])"
                onClick={() => ed.bringToFront()}
              />
              <IconTooltipButton
                icon={<ArrangeIcon op="forward" />}
                label="Bring forward (Cmd/Ctrl+])"
                onClick={() => ed.bringForward()}
              />
              <IconTooltipButton
                icon={<ArrangeIcon op="backward" />}
                label="Send backward (Cmd/Ctrl+[)"
                onClick={() => ed.sendBackward()}
              />
              <IconTooltipButton
                icon={<ArrangeIcon op="to-back" />}
                label="Send to back (Cmd/Ctrl+Shift+[)"
                onClick={() => ed.sendToBack()}
              />
            </div>
            {(sel.length >= 2 || ed.canUngroup()) && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, marginBottom: 8 }}>
                <IconTooltipButton
                  icon={<ArrangeIcon op="group" disabled={!ed.canGroup()} />}
                  label={ed.canGroup() ? 'Group (Cmd/Ctrl+G)' : 'Select 2+ shapes outside tables to group'}
                  disabled={!ed.canGroup()}
                  onClick={() => { ed.group(); rerender(); }}
                />
                <IconTooltipButton
                  icon={<ArrangeIcon op="ungroup" disabled={!ed.canUngroup()} />}
                  label="Ungroup (Cmd/Ctrl+Shift+G)"
                  disabled={!ed.canUngroup()}
                  onClick={() => { ed.ungroup(); rerender(); }}
                />
              </div>
            )}
            <label style={{ fontSize: 11, color: '#5e6c84', display: 'block', marginBottom: 8 }}>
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
            <div style={{ fontSize: 11, color: '#5e6c84', marginBottom: 4 }}>Font</div>
            <select
              value={style.fontFamily}
              onChange={(e) => apply({ fontFamily: e.target.value })}
              style={{ width: '100%', fontSize: 12, padding: '3px 4px', border: '1px solid #c1c7d0', borderRadius: 4 }}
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
          </div>
        )}
      </div>
    </div>
  );
}
