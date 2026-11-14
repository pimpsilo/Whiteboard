import React, { useCallback, useEffect, useRef, useState } from 'react';
import { LIBRARY_CATEGORIES, SHAPE_LIBRARIES, type LibraryItem } from '@wb/shared';
import type { Editor } from '../core/Editor.js';
import type { Mode } from '../core/PointerStateMachine.js';
import { addLibraryShape } from '../core/StyleOps.js';
import { shapeSVG } from '../render/shapeSvg.js';

/**
 * Left rail: tool buttons with one-letter keyboard shortcuts + a toggleable, draggable
 * floating shape-library toolbar built from SHAPE_LIBRARIES (feature 11).
 */

interface ToolDef {
  id: string;
  label: string;
  shortcut: string;
  mode?: Mode;
  glyph: string;
}

const TOOLS: ToolDef[] = [
  { id: 'select', label: 'Select', shortcut: 's', mode: 'idle', glyph: '⟱' },
  { id: 'pan', label: 'Pan', shortcut: 'p', mode: 'panning', glyph: '✋' },
  { id: 'sticky', label: 'Sticky note', shortcut: 'n', mode: 'drawing', glyph: '▧' },
  { id: 'text', label: 'Text', shortcut: 't', mode: 'drawing', glyph: 'T' },
  { id: 'frame', label: 'Frame', shortcut: 'f', mode: 'drawing', glyph: '⊞' },
  { id: 'table', label: 'Table', shortcut: 'b', mode: 'drawing', glyph: '▦' },
  { id: 'connector', label: 'Connector', shortcut: 'c', mode: 'connecting', glyph: '↳' },
  { id: 'image', label: 'Image', shortcut: 'i', glyph: '🖼' },
  { id: 'copystyle', label: 'Format copy', shortcut: 'F', mode: 'copystyle', glyph: '🖌' },
];

/** Optional Editor seams this toolbar will use if present (B2/B4 own them). */
interface ToolEditor {
  setTool?: (toolId: string) => void;
  beginTextEdit?: (shapeId: string) => void;
  input?: { mode: Mode };
}

function setActiveTool(editor: Editor, tool: ToolDef): void {
  const e = editor as unknown as ToolEditor;
  if (typeof e.setTool === 'function') {
    e.setTool(tool.id);
    return;
  }
  if (tool.mode && e.input) e.input.mode = tool.mode;
}

export function Toolbar({
  editor,
  onBeginTextEdit,
}: {
  editor: React.MutableRefObject<Editor | null>;
  /** Host hook: open the inline editor for a newly added shape. */
  onBeginTextEdit?: (shapeId: string) => void;
}) {
  const [activeTool, setActive] = useState('select');
  const [libOpen, setLibOpen] = useState(false);
  const [category, setCategory] = useState<string>(LIBRARY_CATEGORIES[0]);
  const [floatPos, setFloatPos] = useState<{ x: number; y: number }>({ x: 68, y: 64 });
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  const pickTool = useCallback((tool: ToolDef) => {
    const ed = editor.current;
    if (!ed) return;
    setActive(tool.id);
    setActiveTool(ed, tool);
    if (tool.id === 'image') {
      window.dispatchEvent(new CustomEvent('wb:pick-image'));
    }
  }, [editor]);

  // One-letter keyboard shortcuts: (s)elect, (p)an, (n)ote, (t)ext, (c)onnector, (i)mage, (F)ormat copy, (S)hape library
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }
      if (e.key === 'S' && e.shiftKey) {
        e.preventDefault();
        setLibOpen((v) => !v);
        return;
      }
      if (e.key === 'F' && e.shiftKey) {
        const fmt = TOOLS.find((t) => t.id === 'copystyle');
        if (fmt) { e.preventDefault(); pickTool(fmt); }
        return;
      }
      if (e.shiftKey) return;
      const tool = TOOLS.find((t) => t.shortcut === e.key);
      if (tool) {
        e.preventDefault();
        pickTool(tool);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pickTool]);

  // Drag support for the floating shape-library toolbar
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      setFloatPos({
        x: Math.max(8, d.origX + (e.clientX - d.startX)),
        y: Math.max(8, d.origY + (e.clientY - d.startY)),
      });
    };
    const onUp = () => { dragRef.current = null; };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, []);

  const pickLibraryItem = (item: LibraryItem) => {
    const ed = editor.current;
    if (!ed) return;
    const shape = addLibraryShape(ed, item.kind);
    // Keep floating shape toolbar open until toggled off by user.
    const e = ed as unknown as ToolEditor;
    if (onBeginTextEdit) onBeginTextEdit(shape.id);
    else if (typeof e.beginTextEdit === 'function') e.beginTextEdit(shape.id);
    else window.dispatchEvent(new CustomEvent('wb:begin-text-edit', { detail: { id: shape.id } }));
    window.dispatchEvent(new CustomEvent('wb:selection-changed'));
  };

  return (
    <nav
      aria-label="Tools"
      style={{ width: 56, borderRight: '1px solid #dfe1e6', background: '#fafbfc', position: 'relative', flexShrink: 0 }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, padding: '8px 0' }}>
        {TOOLS.map((t) => (
          <button
            key={t.id}
            type="button"
            title={`${t.label} (${t.shortcut})`}
            aria-label={`${t.label} (${t.shortcut})`}
            aria-pressed={activeTool === t.id}
            onClick={() => pickTool(t)}
            style={{
              position: 'relative',
              width: 40,
              height: 40,
              fontSize: 18,
              borderRadius: 6,
              border: '1px solid',
              borderColor: activeTool === t.id ? '#4c9aff' : 'transparent',
              background: activeTool === t.id ? '#deebff' : 'transparent',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <span>{t.glyph}</span>
            <span
              style={{
                position: 'absolute',
                right: 3,
                bottom: 1,
                fontSize: 9,
                fontWeight: 600,
                color: activeTool === t.id ? '#0747a6' : '#8993a4',
                lineHeight: 1,
              }}
            >
              {t.shortcut}
            </span>
          </button>
        ))}

        {/* Floating shape-library toolbar toggle */}
        <button
          type="button"
          title="Shape library (S)"
          aria-label="Shape library (S)"
          aria-expanded={libOpen}
          aria-pressed={libOpen}
          onClick={() => setLibOpen((v) => !v)}
          style={{
            position: 'relative',
            width: 40,
            height: 40,
            fontSize: 18,
            borderRadius: 6,
            border: '1px solid',
            borderColor: libOpen ? '#4c9aff' : 'transparent',
            background: libOpen ? '#deebff' : 'transparent',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <span>◫</span>
          <span
            style={{
              position: 'absolute',
              right: 3,
              bottom: 1,
              fontSize: 9,
              fontWeight: 600,
              color: libOpen ? '#0747a6' : '#8993a4',
              lineHeight: 1,
            }}
          >
            S
          </span>
        </button>
      </div>

      {libOpen && (
        <div
          role="dialog"
          aria-label="Shape libraries"
          style={{
            position: 'fixed',
            left: floatPos.x,
            top: floatPos.y,
            width: 268,
            background: '#fff',
            border: '1px solid #dfe1e6',
            borderRadius: 10,
            boxShadow: '0 8px 24px rgba(9,30,66,0.18)',
            zIndex: 50,
            overflow: 'hidden',
          }}
        >
          {/* Draggable header bar */}
          <div
            onPointerDown={(e) => {
              dragRef.current = { startX: e.clientX, startY: e.clientY, origX: floatPos.x, origY: floatPos.y };
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '6px 10px',
              background: '#f4f5f7',
              borderBottom: '1px solid #ebecf0',
              cursor: 'grab',
              userSelect: 'none',
            }}
          >
            <span style={{ fontSize: 11, fontWeight: 700, color: '#172b4d' }}>Shape Libraries</span>
            <button
              type="button"
              aria-label="Close shape library"
              title="Close (S)"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => setLibOpen(false)}
              style={{
                border: 'none',
                background: 'transparent',
                color: '#5e6c84',
                fontSize: 14,
                lineHeight: 1,
                cursor: 'pointer',
                padding: '2px 4px',
              }}
            >
              ×
            </button>
          </div>

          {/* Category tabs (data-driven from LIBRARY_CATEGORIES) */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 2, padding: 6, borderBottom: '1px solid #ebecf0' }}>
            {LIBRARY_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                style={{
                  fontSize: 10,
                  padding: '3px 6px',
                  borderRadius: 4,
                  border: '1px solid #c1c7d0',
                  background: category === cat ? '#deebff' : '#fff',
                  cursor: 'pointer',
                }}
              >
                {cat}
              </button>
            ))}
          </div>

          {/* Items in the active category */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, padding: 8, maxHeight: 320, overflowY: 'auto' }}>
            {(SHAPE_LIBRARIES[category] ?? []).map((item) => (
              <button
                key={item.kind}
                type="button"
                title={item.label}
                onClick={() => pickLibraryItem(item)}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 2,
                  padding: 4,
                  border: '1px solid #ebecf0',
                  borderRadius: 6,
                  background: '#fff',
                  cursor: 'pointer',
                }}
              >
                <span
                  style={{ width: 44, height: 30, display: 'block' }}
                  dangerouslySetInnerHTML={{
                    __html: shapeSVG(item.kind, {
                      width: 44,
                      height: 30,
                      fill: '#cfe3ff',
                      stroke: '#5b9bf7',
                      strokeWidth: 1.5,
                      strokeStyle: 'solid',
                      radius: 6,
                    }),
                  }}
                />
                <span style={{ fontSize: 9, color: '#5e6c84', textAlign: 'center', lineHeight: 1.1 }}>
                  {item.label}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </nav>
  );
}
