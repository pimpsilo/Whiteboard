import React from 'react';

interface ShortcutRow {
  keys: string;
  description: string;
}

const TOOL_SHORTCUTS: ShortcutRow[] = [
  { keys: 's', description: 'Select & move shapes' },
  { keys: 'p', description: 'Pan canvas' },
  { keys: 'n', description: 'Create sticky note' },
  { keys: 't', description: 'Create text block' },
  { keys: 'f', description: 'Create frame (group & move items inside)' },
  { keys: 'b', description: 'Create 3×3 table (holds text or sticky notes in any cell)' },
  { keys: 'c', description: 'Draw connector between shapes' },
  { keys: 'i', description: 'Insert image' },
  { keys: 'Shift + S', description: 'Toggle Shape Libraries panel' },
  { keys: 'Shift + F', description: 'Format copy (copy & apply style)' },
];

const EDIT_SHORTCUTS: ShortcutRow[] = [
  { keys: 'Enter / Double-click', description: 'Edit shape, sticky, or frame name' },
  { keys: 'Delete / Backspace', description: 'Delete selected shapes' },
  { keys: 'Cmd/Ctrl + Z', description: 'Undo last action' },
  { keys: 'Cmd/Ctrl + Shift + Z', description: 'Redo action' },
  { keys: 'Cmd/Ctrl + C / V', description: 'Copy / Paste selection' },
  { keys: 'Cmd/Ctrl + D', description: 'Duplicate selection' },
  { keys: 'Cmd/Ctrl + G', description: 'Group selected shapes' },
  { keys: 'Cmd/Ctrl + Shift + G', description: 'Ungroup selection' },
  { keys: 'Cmd/Ctrl + ] / [', description: 'Bring forward / Send backward' },
  { keys: 'Cmd/Ctrl + Shift + ] / [', description: 'Bring to front / Send to back' },
  { keys: 'Escape', description: 'Cancel tool / Clear selection' },
];

const VIEW_SHORTCUTS: ShortcutRow[] = [
  { keys: 'Mouse wheel / Trackpad', description: 'Zoom in and out' },
  { keys: '?', description: 'Toggle this keyboard shortcuts window' },
];

function Section({ title, rows }: { title: string; rows: ShortcutRow[] }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: '#5e6c84', marginBottom: 6 }}>
        {title}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        {rows.map((r) => (
          <div key={r.keys} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, fontSize: 13 }}>
            <span style={{ color: '#172b4d' }}>{r.description}</span>
            <kbd
              style={{
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: 11,
                fontWeight: 600,
                padding: '2px 7px',
                borderRadius: 5,
                border: '1px solid #dfe1e6',
                background: '#f4f5f7',
                color: '#172b4d',
                whiteSpace: 'nowrap',
              }}
            >
              {r.keys}
            </kbd>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ShortcutsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(9, 30, 66, 0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 45,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: '#fff',
          borderRadius: 12,
          padding: 20,
          width: 460,
          maxWidth: '92vw',
          maxHeight: '85vh',
          overflowY: 'auto',
          boxShadow: '0 12px 36px rgba(9, 30, 66, 0.28)',
          fontFamily: 'Inter, system-ui, sans-serif',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#172b4d' }}>Keyboard Shortcuts</h3>
          <button
            type="button"
            aria-label="Close shortcuts"
            onClick={onClose}
            style={{ border: 'none', background: 'transparent', fontSize: 18, cursor: 'pointer', color: '#5e6c84', padding: '2px 6px' }}
          >
            ✕
          </button>
        </div>
        <Section title="Tools" rows={TOOL_SHORTCUTS} />
        <Section title="Editing & Selection" rows={EDIT_SHORTCUTS} />
        <Section title="View & Help" rows={VIEW_SHORTCUTS} />
      </div>
    </div>
  );
}

