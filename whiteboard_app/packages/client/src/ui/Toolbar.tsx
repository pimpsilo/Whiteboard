import React, { useCallback, useEffect, useRef, useState } from 'react';
import { LIBRARY_CATEGORIES, SHAPE_LIBRARIES, type LibraryItem } from '@wb/shared';
import type { Editor } from '../core/Editor.js';
import type { Mode } from '../core/PointerStateMachine.js';
import { addEmojiShape, addLibraryShape } from '../core/StyleOps.js';
import {
  addCustomSvgItem,
  addCustomTab,
  deleteCustomTab,
  exportPackJson,
  importPackJson,
  loadPaletteConfig,
  moveCustomSvgItem,
  moveTab,
  removeCustomSvgItem,
  renameCustomSvgItem,
  renameTab,
  resetPaletteConfig,
  setShowNameOnBoard,
  toggleTabHidden,
  type CustomSvgItem,
  type PaletteConfig,
} from '../core/customPalette.js';
import { shapeSVG } from '../render/shapeSvg.js';

/**
 * Left rail: tool buttons with one-letter keyboard shortcuts + a toggleable, draggable
 * floating shape-library toolbar built from SHAPE_LIBRARIES (feature 11).
 */

const EMOJI_GROUPS: { name: string; items: Array<{ char: string; label: string }> }[] = [
  {
    name: 'Reactions',
    items: [
      { char: '😀', label: 'grin smile happy' },
      { char: '😂', label: 'laugh joy' },
      { char: '😍', label: 'love heart eyes' },
      { char: '🤔', label: 'thinking hmm' },
      { char: '😎', label: 'cool sunglasses' },
      { char: '🥳', label: 'party celebrate' },
      { char: '👍', label: 'thumbs up yes approve' },
      { char: '👎', label: 'thumbs down no' },
      { char: '👏', label: 'clap applause' },
      { char: '🙌', label: 'raise hands hooray' },
      { char: '❤️', label: 'heart love' },
      { char: '🔥', label: 'fire hot' },
    ],
  },
  {
    name: 'Status & Callouts',
    items: [
      { char: '✅', label: 'check done pass' },
      { char: '❌', label: 'cross error fail' },
      { char: '⚠️', label: 'warning alert' },
      { char: '⭐', label: 'star favorite' },
      { char: '💡', label: 'idea lightbulb' },
      { char: '🚀', label: 'rocket launch' },
      { char: '🎯', label: 'target goal' },
      { char: '📌', label: 'pin' },
      { char: '👀', label: 'eyes look review' },
      { char: '💬', label: 'comment chat' },
      { char: '⚡', label: 'lightning fast' },
      { char: '🔒', label: 'lock secure' },
    ],
  },
  {
    name: 'Work & Agile',
    items: [
      { char: '📊', label: 'chart analytics' },
      { char: '🛠️', label: 'tools build' },
      { char: '🧩', label: 'puzzle integration' },
      { char: '📅', label: 'calendar date' },
      { char: '⏱️', label: 'timer clock' },
      { char: '☕', label: 'coffee break' },
    ],
  },
];

function ToolIcon({ id, active }: { id: string; active: boolean }) {
  const color = active ? '#4262ff' : '#3f4451';
  const common = {
    width: 20,
    height: 20,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: color,
    strokeWidth: 1.85,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  switch (id) {
    case 'select':
      return (
        <svg width={20} height={20} viewBox="0 0 24 24" fill={active ? '#4262ff' : 'none'} stroke={color} strokeWidth={1.85} strokeLinejoin="round">
          <path d="M5 3l14 9-6.5 1.8L9.5 20 5 3z" />
        </svg>
      );
    case 'pan':
      return (
        <svg {...common}>
          <path d="M18 11V6a2 2 0 0 0-4 0v4" />
          <path d="M14 10V4a2 2 0 0 0-4 0v6" />
          <path d="M10 10V5a2 2 0 0 0-4 0v9" />
          <path d="M6 14v-1a2 2 0 0 0-4 0v2a7 7 0 0 0 7 7h3a7 7 0 0 0 7-7v-4a2 2 0 0 0-4 0" />
        </svg>
      );
    case 'sticky':
      return (
        <svg {...common}>
          <path d="M4 4h16v11l-5 5H4V4z" />
          <path d="M15 20v-5h5" />
        </svg>
      );
    case 'text':
      return (
        <svg {...common}>
          <path d="M5 6V4h14v2" />
          <path d="M12 4v16" />
          <path d="M9 20h6" />
        </svg>
      );
    case 'frame':
      return (
        <svg {...common}>
          <path d="M7 3v18M17 3v18M3 7h18M3 17h18" />
        </svg>
      );
    case 'table':
      return (
        <svg {...common}>
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <path d="M4 9h16M10 9v11" />
        </svg>
      );
    case 'connector':
      return (
        <svg {...common}>
          <path d="M5 19L19 5" />
          <path d="M11 5h8v8" />
        </svg>
      );
    case 'shapes':
      return (
        <svg {...common}>
          <rect x="3.5" y="3.5" width="7" height="7" rx="1.2" />
          <circle cx="17" cy="7" r="3.5" />
          <path d="M7 13.5l3.5 6.5h-7L7 13.5z" />
          <path d="M14 20l6-6M15.5 14H20v4.5" />
        </svg>
      );
    case 'emoji':
      return (
        <svg {...common}>
          <path d="M12 21a9 9 0 1 1 9-9c0 1.4-4 9-9 9z" />
          <path d="M12 21c0-3 2.5-5 5-5 1.5 0 2.8-.6 4-4" />
          <circle cx="9" cy="10" r="0.8" fill={color} />
          <circle cx="15" cy="10" r="0.8" fill={color} />
          <path d="M9 14.5c1 1.2 2.2 1.7 3.5 1.7" />
        </svg>
      );
    case 'image':
      return (
        <svg {...common}>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <circle cx="8.5" cy="9.5" r="1.5" />
          <path d="M21 16l-5-5-8 8" />
        </svg>
      );
    case 'copystyle':
    default:
      return (
        <svg {...common}>
          <path d="M19 4h-9a2 2 0 0 0-2 2v3h13V6a2 2 0 0 0-2-2z" />
          <path d="M14 9v4l-2 2v5" />
        </svg>
      );
  }
}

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
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [emojiQuery, setEmojiQuery] = useState('');
  const [customEmoji, setCustomEmoji] = useState('');
  const [paletteCfg, setPaletteCfg] = useState<PaletteConfig>(() => loadPaletteConfig());
  const [category, setCategory] = useState<string>(() => {
    const first = loadPaletteConfig().tabs.find((t) => !t.hidden);
    return first?.id ?? LIBRARY_CATEGORIES[0];
  });
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [newTabName, setNewTabName] = useState('');
  const [packMsg, setPackMsg] = useState('');
  const [svgFormOpen, setSvgFormOpen] = useState(false);
  const [svgLabel, setSvgLabel] = useState('');
  const [svgMarkup, setSvgMarkup] = useState('');
  const [svgError, setSvgError] = useState('');
  const [svgDragOver, setSvgDragOver] = useState(false);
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

  // Sync palette changes made from outside (e.g. ContextMenu "Add to Shape Library")
  useEffect(() => {
    const onPaletteChanged = () => setPaletteCfg(loadPaletteConfig());
    window.addEventListener('wb:palette-changed', onPaletteChanged);
    return () => window.removeEventListener('wb:palette-changed', onPaletteChanged);
  }, []);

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
    const shape = addLibraryShape(ed, item.kind, undefined, undefined, paletteCfg.showNameOnBoard);
    // Keep floating shape toolbar open until toggled off by user.
    const e = ed as unknown as ToolEditor;
    if (onBeginTextEdit) onBeginTextEdit(shape.id);
    else if (typeof e.beginTextEdit === 'function') e.beginTextEdit(shape.id);
    else window.dispatchEvent(new CustomEvent('wb:begin-text-edit', { detail: { id: shape.id } }));
    window.dispatchEvent(new CustomEvent('wb:selection-changed'));
  };

  const pickCustomSvgItem = (item: CustomSvgItem) => {
    const ed = editor.current;
    if (!ed) return;
    addLibraryShape(ed, 'custom_svg', undefined, item, paletteCfg.showNameOnBoard);
    window.dispatchEvent(new CustomEvent('wb:selection-changed'));
  };

  const handleBulkSvgFiles = async (files: FileList | File[]) => {
    const svgFiles = [...files].filter((f) => f.name.toLowerCase().endsWith('.svg') || f.type === 'image/svg+xml');
    if (svgFiles.length === 0) return;
    let nextCfg = paletteCfg;
    let added = 0;
    let lastErr = '';
    for (const file of svgFiles) {
      const text = await file.text();
      const label = file.name.replace(/\.svg$/i, '');
      const res = addCustomSvgItem(nextCfg, activeTabId, label, text);
      if (res.item) {
        nextCfg = res.cfg;
        added++;
      } else if (res.error) {
        lastErr = `${file.name}: ${res.error}`;
      }
    }
    setPaletteCfg(nextCfg);
    if (lastErr) setSvgError(lastErr);
    else if (added > 0) {
      setSvgError('');
      setSvgFormOpen(false);
    }
  };

  const visibleTabs = paletteCfg.tabs.filter((t) => !t.hidden);
  const activeTabId = visibleTabs.some((t) => t.id === category)
    ? category
    : (visibleTabs[0]?.id ?? LIBRARY_CATEGORIES[0]);

  return (
    <nav
      aria-label="Tools"
      style={{
        width: 60,
        background: 'transparent',
        position: 'relative',
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        paddingTop: 10,
        zIndex: 20,
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 3,
          padding: '6px 5px',
          background: '#ffffff',
          borderRadius: 12,
          border: '1px solid #e6e8ec',
          boxShadow: '0 4px 16px rgba(9,30,66,0.10)',
        }}
      >
        {TOOLS.map((t) => {
          const isActive = activeTool === t.id;
          return (
            <button
              key={t.id}
              type="button"
              title={`${t.label} (${t.shortcut})`}
              aria-label={`${t.label} (${t.shortcut})`}
              aria-pressed={isActive}
              onClick={() => pickTool(t)}
              style={{
                position: 'relative',
                width: 40,
                height: 40,
                borderRadius: 8,
                border: '1.5px solid',
                borderColor: isActive ? '#cdd8ff' : 'transparent',
                background: isActive ? '#e8ecff' : 'transparent',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                transition: 'background 0.12s ease',
              }}
            >
              <ToolIcon id={t.id} active={isActive} />
              <span
                style={{
                  position: 'absolute',
                  right: 3,
                  bottom: 2,
                  fontSize: 8,
                  fontWeight: 600,
                  color: isActive ? '#4262ff' : '#9aa2b1',
                  lineHeight: 1,
                }}
              >
                {t.shortcut}
              </span>
            </button>
          );
        })}

        {/* Floating shape-library toolbar toggle */}
        <button
          type="button"
          title="Shape library (S)"
          aria-label="Shape library (S)"
          aria-expanded={libOpen}
          aria-pressed={libOpen}
          onClick={() => { setLibOpen((v) => !v); setEmojiOpen(false); }}
          style={{
            position: 'relative',
            width: 40,
            height: 40,
            borderRadius: 8,
            border: '1.5px solid',
            borderColor: libOpen ? '#cdd8ff' : 'transparent',
            background: libOpen ? '#e8ecff' : 'transparent',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <ToolIcon id="shapes" active={libOpen} />
          <span
            style={{
              position: 'absolute',
              right: 3,
              bottom: 2,
              fontSize: 8,
              fontWeight: 600,
              color: libOpen ? '#4262ff' : '#9aa2b1',
              lineHeight: 1,
            }}
          >
            S
          </span>
        </button>

        {/* Emoji picker toggle */}
        <button
          type="button"
          title="Add Emoji"
          aria-label="Add Emoji"
          aria-expanded={emojiOpen}
          aria-pressed={emojiOpen}
          onClick={() => { setEmojiOpen((v) => !v); setLibOpen(false); }}
          style={{
            position: 'relative',
            width: 40,
            height: 40,
            borderRadius: 8,
            border: '1.5px solid',
            borderColor: emojiOpen ? '#cdd8ff' : 'transparent',
            background: emojiOpen ? '#e8ecff' : 'transparent',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <ToolIcon id="emoji" active={emojiOpen} />
        </button>
      </div>

      {emojiOpen && (
        <div
          role="dialog"
          aria-label="Emoji picker"
          style={{
            position: 'fixed',
            left: 72,
            top: 96,
            width: 268,
            background: '#fff',
            border: '1px solid #dfe1e6',
            borderRadius: 12,
            boxShadow: '0 8px 24px rgba(9,30,66,0.18)',
            zIndex: 50,
            overflow: 'hidden',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '7px 10px', background: '#f4f5f7', borderBottom: '1px solid #ebecf0' }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#172b4d' }}>Emojis &amp; Stickers</span>
            <button
              type="button"
              aria-label="Close emoji picker"
              onClick={() => setEmojiOpen(false)}
              style={{ border: 'none', background: 'transparent', color: '#5e6c84', fontSize: 14, cursor: 'pointer', padding: '2px 4px', lineHeight: 1 }}
            >
              ×
            </button>
          </div>
          <div style={{ padding: 6, borderBottom: '1px solid #ebecf0', display: 'flex', flexDirection: 'column', gap: 5 }}>
            <input
              type="search"
              value={emojiQuery}
              onChange={(e) => setEmojiQuery(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
              placeholder="Search emojis…"
              style={{ width: '100%', boxSizing: 'border-box', fontSize: 11, padding: '4px 6px', borderRadius: 4, border: '1px solid #c1c7d0' }}
            />
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const val = customEmoji.trim();
                const ed = editor.current;
                if (!val || !ed) return;
                addEmojiShape(ed, val);
                window.dispatchEvent(new CustomEvent('wb:selection-changed'));
                setCustomEmoji('');
              }}
              style={{ display: 'flex', gap: 4 }}
            >
              <input
                type="text"
                value={customEmoji}
                onChange={(e) => setCustomEmoji(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder="Or type/paste any emoji…"
                style={{ flex: 1, minWidth: 0, fontSize: 11, padding: '4px 6px', borderRadius: 4, border: '1px solid #c1c7d0' }}
              />
              <button
                type="submit"
                style={{ fontSize: 11, padding: '4px 8px', border: '1px solid #2684ff', borderRadius: 4, background: '#deebff', color: '#0747a6', fontWeight: 600, cursor: 'pointer' }}
              >
                Add
              </button>
            </form>
          </div>
          <div style={{ maxHeight: 280, overflowY: 'auto', padding: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {EMOJI_GROUPS.map((group) => {
              const q = emojiQuery.trim().toLowerCase();
              const filtered = group.items.filter((it) => !q || it.label.includes(q) || it.char.includes(q));
              if (filtered.length === 0) return null;
              return (
                <div key={group.name}>
                  <div style={{ fontSize: 10, fontWeight: 700, color: '#5e6c84', marginBottom: 4, textTransform: 'uppercase' }}>
                    {group.name}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 4 }}>
                    {filtered.map((it) => (
                      <button
                        key={it.char}
                        type="button"
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData('application/x-wb-shape', JSON.stringify({ kind: 'emoji', emoji: it.char }));
                          e.dataTransfer.effectAllowed = 'copy';
                        }}
                        title={`${it.label} (click or drag to canvas)`}
                        onClick={() => {
                          const ed = editor.current;
                          if (!ed) return;
                          addEmojiShape(ed, it.char);
                          window.dispatchEvent(new CustomEvent('wb:selection-changed'));
                        }}
                        style={{
                          fontSize: 20,
                          lineHeight: '32px',
                          height: 34,
                          border: '1px solid #ebecf0',
                          borderRadius: 6,
                          background: '#fff',
                          cursor: 'grab',
                          padding: 0,
                        }}
                      >
                        {it.char}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {libOpen && (
        <div
          role="dialog"
          aria-label="Shape libraries"
          onDragOver={(e) => {
            if (e.dataTransfer?.types.includes('Files')) {
              e.preventDefault();
              setSvgDragOver(true);
            }
          }}
          onDragLeave={() => setSvgDragOver(false)}
          onDrop={(e) => {
            if (e.dataTransfer?.files?.length) {
              e.preventDefault();
              setSvgDragOver(false);
              void handleBulkSvgFiles(e.dataTransfer.files);
            }
          }}
          style={{
            position: 'fixed',
            left: floatPos.x,
            top: floatPos.y,
            width: 276,
            background: '#fff',
            border: svgDragOver ? '2px dashed #2684ff' : '1px solid #dfe1e6',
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
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button
                type="button"
                aria-label="Customize shape panel"
                title="Customize shape panel"
                aria-pressed={customizeOpen}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => setCustomizeOpen((v) => !v)}
                style={{
                  border: '1px solid ' + (customizeOpen ? '#2684ff' : 'transparent'),
                  borderRadius: 4,
                  background: customizeOpen ? '#deebff' : 'transparent',
                  color: customizeOpen ? '#0747a6' : '#5e6c84',
                  fontSize: 12,
                  lineHeight: 1,
                  cursor: 'pointer',
                  padding: '2px 5px',
                }}
              >
                ⚙
              </button>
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
          </div>

          {customizeOpen ? (
            <div style={{ padding: 8, maxHeight: 380, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', gap: 4 }}>
                <input
                  type="text"
                  value={newTabName}
                  onChange={(e) => setNewTabName(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                  placeholder="New tab name..."
                  style={{ flex: 1, fontSize: 11, padding: '4px 6px', border: '1px solid #c1c7d0', borderRadius: 4 }}
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newTabName.trim()) return;
                    const res = addCustomTab(paletteCfg, newTabName);
                    setPaletteCfg(res.cfg);
                    setCategory(res.tabId);
                    setNewTabName('');
                  }}
                  style={{ fontSize: 11, padding: '4px 8px', border: '1px solid #2684ff', borderRadius: 4, background: '#deebff', color: '#0747a6', fontWeight: 600, cursor: 'pointer' }}
                >
                  + Tab
                </button>
              </div>
              <div style={{ fontSize: 10, fontWeight: 700, color: '#5e6c84', textTransform: 'uppercase' }}>
                Tabs (Order, Rename, Show/Hide)
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {paletteCfg.tabs.map((tab, idx) => (
                  <div key={tab.id} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <input
                      type="text"
                      value={tab.label}
                      onChange={(e) => setPaletteCfg(renameTab(paletteCfg, tab.id, e.target.value))}
                      onKeyDown={(e) => e.stopPropagation()}
                      style={{ flex: 1, minWidth: 0, fontSize: 11, padding: '3px 5px', border: '1px solid #c1c7d0', borderRadius: 4 }}
                    />
                    <button
                      type="button"
                      disabled={idx === 0}
                      title="Move up"
                      onClick={() => setPaletteCfg(moveTab(paletteCfg, tab.id, -1))}
                      style={{ fontSize: 10, padding: '2px 5px', border: '1px solid #c1c7d0', borderRadius: 4, background: '#fff', cursor: idx === 0 ? 'not-allowed' : 'pointer' }}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={idx === paletteCfg.tabs.length - 1}
                      title="Move down"
                      onClick={() => setPaletteCfg(moveTab(paletteCfg, tab.id, 1))}
                      style={{ fontSize: 10, padding: '2px 5px', border: '1px solid #c1c7d0', borderRadius: 4, background: '#fff', cursor: idx === paletteCfg.tabs.length - 1 ? 'not-allowed' : 'pointer' }}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaletteCfg(toggleTabHidden(paletteCfg, tab.id))}
                      style={{
                        fontSize: 10,
                        padding: '2px 6px',
                        border: '1px solid #c1c7d0',
                        borderRadius: 4,
                        background: tab.hidden ? '#f4f5f7' : '#deebff',
                        color: tab.hidden ? '#5e6c84' : '#0747a6',
                        cursor: 'pointer',
                      }}
                    >
                      {tab.hidden ? 'Hidden' : 'Shown'}
                    </button>
                    {tab.custom && (
                      <button
                        type="button"
                        title="Delete custom tab"
                        onClick={() => setPaletteCfg(deleteCustomTab(paletteCfg, tab.id))}
                        style={{ fontSize: 11, padding: '2px 5px', border: '1px solid #ffbdad', borderRadius: 4, background: '#ffebe6', color: '#bf2600', cursor: 'pointer' }}
                      >
                        ×
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 6, borderTop: '1px solid #ebecf0' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: '#172b4d', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={!!paletteCfg.showNameOnBoard}
                    onChange={(e) => setPaletteCfg(setShowNameOnBoard(paletteCfg, e.target.checked))}
                  />
                  Show shape name on board
                </label>
              </div>
              {(paletteCfg.customItems[activeTabId] ?? []).length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, paddingTop: 6, borderTop: '1px solid #ebecf0' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 10, fontWeight: 700, color: '#5e6c84', textTransform: 'uppercase' }}>
                      Shapes in "{visibleTabs.find((t) => t.id === activeTabId)?.label ?? activeTabId}"
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const json = exportPackJson(paletteCfg, activeTabId);
                        const blob = new Blob([json], { type: 'application/json' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        const tabLabel = visibleTabs.find((t) => t.id === activeTabId)?.label ?? activeTabId;
                        a.href = url;
                        a.download = `${tabLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.shapes.json`;
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
                      style={{ fontSize: 10, padding: '2px 6px', border: '1px solid #c1c7d0', borderRadius: 4, background: '#fff', cursor: 'pointer' }}
                    >
                      Export Pack
                    </button>
                  </div>
                  {(paletteCfg.customItems[activeTabId] ?? []).map((item, idx, arr) => (
                    <div key={`manage-${item.id}`} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <input
                        type="text"
                        value={item.label}
                        onChange={(e) => setPaletteCfg(renameCustomSvgItem(paletteCfg, activeTabId, item.id, e.target.value))}
                        onKeyDown={(e) => e.stopPropagation()}
                        style={{ flex: 1, minWidth: 0, fontSize: 10, padding: '2px 5px', border: '1px solid #c1c7d0', borderRadius: 4 }}
                      />
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => setPaletteCfg(moveCustomSvgItem(paletteCfg, activeTabId, item.id, -1))}
                        style={{ fontSize: 10, padding: '2px 4px', border: '1px solid #c1c7d0', borderRadius: 4, background: '#fff', cursor: idx === 0 ? 'not-allowed' : 'pointer' }}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        disabled={idx === arr.length - 1}
                        onClick={() => setPaletteCfg(moveCustomSvgItem(paletteCfg, activeTabId, item.id, 1))}
                        style={{ fontSize: 10, padding: '2px 4px', border: '1px solid #c1c7d0', borderRadius: 4, background: '#fff', cursor: idx === arr.length - 1 ? 'not-allowed' : 'pointer' }}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        onClick={() => setPaletteCfg(removeCustomSvgItem(paletteCfg, activeTabId, item.id))}
                        style={{ fontSize: 10, padding: '2px 5px', border: '1px solid #ffbdad', borderRadius: 4, background: '#ffebe6', color: '#bf2600', cursor: 'pointer' }}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 6, borderTop: '1px solid #ebecf0', gap: 4 }}>
                <label style={{ fontSize: 10, padding: '4px 7px', border: '1px solid #c1c7d0', borderRadius: 4, background: '#fff', color: '#0747a6', cursor: 'pointer', fontWeight: 600 }}>
                  Import Pack
                  <input
                    type="file"
                    accept=".json,application/json"
                    style={{ display: 'none' }}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const res = importPackJson(paletteCfg, await file.text());
                      setPaletteCfg(res.cfg);
                      if (res.tabId) setCategory(res.tabId);
                      setPackMsg(res.error ?? `Imported ${res.count} shapes.`);
                      e.target.value = '';
                    }}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const def = resetPaletteConfig();
                    setPaletteCfg(def);
                    setCategory(def.tabs[0]?.id ?? LIBRARY_CATEGORIES[0]);
                    setPackMsg('');
                  }}
                  style={{ fontSize: 10, padding: '4px 8px', border: '1px solid #c1c7d0', borderRadius: 4, background: '#fff', color: '#5e6c84', cursor: 'pointer' }}
                >
                  Reset Defaults
                </button>
                <button
                  type="button"
                  onClick={() => { setCustomizeOpen(false); setPackMsg(''); }}
                  style={{ fontSize: 11, padding: '4px 10px', border: '1px solid #2684ff', borderRadius: 4, background: '#2684ff', color: '#fff', fontWeight: 600, cursor: 'pointer' }}
                >
                  Done
                </button>
              </div>
              {packMsg && <div style={{ fontSize: 10, color: '#42526e' }}>{packMsg}</div>}
            </div>
          ) : (
            <>
              {/* Search across all visible shape tabs */}
              <div style={{ padding: '6px 6px 2px', borderBottom: '1px solid #ebecf0' }}>
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                  placeholder="Search shapes…"
                  style={{ width: '100%', boxSizing: 'border-box', fontSize: 11, padding: '4px 6px', borderRadius: 4, border: '1px solid #c1c7d0' }}
                />
              </div>
              {/* Category tabs (configurable per client) */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 2, padding: 6, borderBottom: '1px solid #ebecf0' }}>
                {visibleTabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setCategory(tab.id)}
                    style={{
                      fontSize: 10,
                      padding: '3px 6px',
                      borderRadius: 4,
                      border: '1px solid #c1c7d0',
                      background: activeTabId === tab.id ? '#deebff' : '#fff',
                      cursor: 'pointer',
                    }}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Action bar for active tab: + SVG */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 8px', borderBottom: '1px solid #ebecf0', background: '#fafbfc' }}>
                <span style={{ fontSize: 10, color: '#5e6c84' }}>
                  {visibleTabs.find((t) => t.id === activeTabId)?.label ?? activeTabId}
                </span>
                <button
                  type="button"
                  onClick={() => { setSvgFormOpen((v) => !v); setSvgError(''); }}
                  style={{ fontSize: 10, padding: '2px 6px', border: '1px solid #c1c7d0', borderRadius: 4, background: '#fff', color: '#172b4d', cursor: 'pointer', fontWeight: 600 }}
                >
                  + Add SVG
                </button>
              </div>

              {svgFormOpen && (
                <div style={{ padding: 8, borderBottom: '1px solid #ebecf0', background: '#f4f5f7', display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <input
                    type="text"
                    value={svgLabel}
                    onChange={(e) => setSvgLabel(e.target.value)}
                    onKeyDown={(e) => e.stopPropagation()}
                    placeholder="Element name (e.g. Gear)"
                    style={{ fontSize: 11, padding: '4px 6px', border: '1px solid #c1c7d0', borderRadius: 4 }}
                  />
                  <textarea
                    rows={3}
                    value={svgMarkup}
                    onChange={(e) => { setSvgMarkup(e.target.value); setSvgError(''); }}
                    onKeyDown={(e) => e.stopPropagation()}
                    placeholder='<svg viewBox="0 0 24 24">...</svg>'
                    style={{ fontSize: 10, padding: 5, border: '1px solid #c1c7d0', borderRadius: 4, fontFamily: 'monospace', resize: 'vertical' }}
                  />
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                    <label style={{ fontSize: 10, color: '#0747a6', cursor: 'pointer', textDecoration: 'underline' }}>
                      Upload .svg (bulk ok)
                      <input
                        type="file"
                        accept=".svg,image/svg+xml"
                        multiple
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const files = e.target.files;
                          if (!files || files.length === 0) return;
                          if (files.length > 1) {
                            void handleBulkSvgFiles(files);
                          } else {
                            const file = files[0];
                            if (!svgLabel.trim()) setSvgLabel(file.name.replace(/\.svg$/i, ''));
                            const reader = new FileReader();
                            reader.onload = () => {
                              if (typeof reader.result === 'string') {
                                setSvgMarkup(reader.result);
                                setSvgError('');
                              }
                            };
                            reader.readAsText(file);
                          }
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        type="button"
                        onClick={() => { setSvgFormOpen(false); setSvgError(''); }}
                        style={{ fontSize: 10, padding: '3px 7px', border: '1px solid #c1c7d0', borderRadius: 4, background: '#fff', cursor: 'pointer' }}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const res = addCustomSvgItem(paletteCfg, activeTabId, svgLabel || 'Custom SVG', svgMarkup);
                          if (!res.item) {
                            setSvgError(res.error ?? 'Provide valid <svg>...</svg> markup.');
                            return;
                          }
                          setPaletteCfg(res.cfg);
                          setSvgLabel('');
                          setSvgMarkup('');
                          setSvgError('');
                          setSvgFormOpen(false);
                        }}
                        style={{ fontSize: 10, padding: '3px 8px', border: '1px solid #2684ff', borderRadius: 4, background: '#2684ff', color: '#fff', fontWeight: 600, cursor: 'pointer' }}
                      >
                        Add
                      </button>
                    </div>
                  </div>
                  {svgError && <div style={{ fontSize: 10, color: '#bf2600' }}>{svgError}</div>}
                </div>
              )}

              {/* Items in the active category or search results (built-in + custom SVG, draggable to canvas) */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, padding: 8, maxHeight: 320, overflowY: 'auto' }}>
                {(() => {
                  const q = searchQuery.trim().toLowerCase();
                  const tabIds = q ? visibleTabs.map((t) => t.id) : [activeTabId];
                  const builtinMatches = tabIds.flatMap((tid) =>
                    (SHAPE_LIBRARIES[tid] ?? [])
                      .filter((item) => !paletteCfg.hiddenBuiltins.includes(item.kind))
                      .filter((item) => !q || item.label.toLowerCase().includes(q) || item.kind.toLowerCase().includes(q))
                      .map((item) => ({ tid, item })),
                  );
                  const customMatches = tabIds.flatMap((tid) =>
                    (paletteCfg.customItems[tid] ?? [])
                      .filter((item) => !q || item.label.toLowerCase().includes(q))
                      .map((item) => ({ tid, item })),
                  );
                  return (
                    <>
                      {builtinMatches.map(({ tid, item }) => (
                        <button
                          key={`${tid}-${item.kind}`}
                          type="button"
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.setData('application/x-wb-shape', JSON.stringify({ kind: item.kind }));
                            e.dataTransfer.effectAllowed = 'copy';
                          }}
                          title={`${item.label} (click or drag to canvas)`}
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
                            cursor: 'grab',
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
                      {customMatches.map(({ tid, item }) => (
                        <div key={`${tid}-${item.id}`} style={{ position: 'relative' }}>
                          <button
                            type="button"
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData(
                                'application/x-wb-shape',
                                JSON.stringify({ kind: 'custom_svg', custom: item }),
                              );
                              e.dataTransfer.effectAllowed = 'copy';
                            }}
                            title={`${item.label} (click or drag to canvas)`}
                            onClick={() => pickCustomSvgItem(item)}
                            style={{
                              width: '100%',
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'center',
                              gap: 2,
                              padding: 4,
                              border: '1px solid #ebecf0',
                              borderRadius: 6,
                              background: '#fff',
                              cursor: 'grab',
                            }}
                          >
                            <img
                              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(item.svg)}`}
                              alt={item.label}
                              style={{ width: 44, height: 30, objectFit: 'contain', display: 'block', pointerEvents: 'none' }}
                            />
                            <span style={{ fontSize: 9, color: '#5e6c84', textAlign: 'center', lineHeight: 1.1 }}>
                              {item.label}
                            </span>
                          </button>
                          <button
                            type="button"
                            aria-label={`Remove ${item.label}`}
                            title="Remove custom SVG"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPaletteCfg(removeCustomSvgItem(paletteCfg, tid, item.id));
                            }}
                            style={{
                              position: 'absolute',
                              top: 2,
                              right: 2,
                              width: 14,
                              height: 14,
                              border: 'none',
                              borderRadius: 999,
                              background: '#f4f5f7',
                              color: '#5e6c84',
                              fontSize: 10,
                              lineHeight: '14px',
                              padding: 0,
                              cursor: 'pointer',
                            }}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </>
                  );
                })()}
              </div>
            </>
          )}
        </div>
      )}
    </nav>
  );
}
