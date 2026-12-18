import React, { useEffect, useState } from 'react';
import { COLOR_PRESETS, type Shape } from '@wb/shared';
import type { Editor } from '../core/Editor.js';
import { applyStyleToSelection } from '../core/StyleOps.js';
import { addCustomSvgItem, addCustomTab, loadPaletteConfig } from '../core/customPalette.js';
import { serializeShapesToSvg } from '../render/svgExport.js';
import { AlignIconButton, type AlignOp } from './AlignIcons.js';
import { pushRecent } from './StylePanel.js';

export interface ContextMenuState {
  x: number;
  y: number;
}

export function ContextMenu({
  editor,
  menu,
  onClose,
}: {
  editor: React.MutableRefObject<Editor | null>;
  menu: ContextMenuState | null;
  onClose: () => void;
}) {
  const [tagDraft, setTagDraft] = useState('');
  const [alignTarget, setAlignTarget] = useState<'selection' | 'frame'>('selection');
  const [addLibOpen, setAddLibOpen] = useState(false);
  const [libName, setLibName] = useState('');
  const [libTabId, setLibTabId] = useState('');
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!menu) return;
    setTagDraft('');
    setAddLibOpen(false);
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('[data-wb-context-menu="true"]')) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu, onClose]);

  if (!menu) return null;
  const ed = editor.current;
  if (!ed || ed.selection.size === 0) return null;

  const selected: Shape[] = [];
  for (const id of ed.selection) {
    const s = ed.getShape(id);
    if (s) selected.push(s);
  }
  if (selected.length === 0) return null;

  const single = selected.length === 1 ? selected[0] : null;
  const canGroup = ed.canGroup();
  const canUngroup = ed.canUngroup();

  // Tags present on at least one selected shape, and other board tags for quick-add.
  const selTagSet = new Set<string>();
  for (const s of selected) {
    for (const t of s.tags ?? []) selTagSet.add(t);
  }
  const selTags = [...selTagSet].sort((a, b) => a.localeCompare(b));
  const otherBoardTags = ed.allBoardTags().filter((t) => !selected.every((s) => (s.tags ?? []).includes(t)));

  const left = Math.min(menu.x, Math.max(8, window.innerWidth - 252));
  const top = Math.min(menu.y, Math.max(8, window.innerHeight - 520));

  const itemBtn = (label: string, onClick: () => void, disabled = false, title?: string) => (
    <button
      key={label}
      type="button"
      disabled={disabled}
      title={title}
      onClick={() => { onClick(); onClose(); }}
      style={{
        display: 'block',
        width: '100%',
        textAlign: 'left',
        padding: '6px 10px',
        fontSize: 12,
        border: 'none',
        borderRadius: 4,
        background: 'transparent',
        color: disabled ? '#a5adba' : '#172b4d',
        cursor: disabled ? 'not-allowed' : 'pointer',
      }}
    >
      {label}
    </button>
  );

  const recolorFill = (c: string) => {
    if (c !== 'transparent') pushRecent(c);
    applyStyleToSelection(ed, { fill: c });
    window.dispatchEvent(new CustomEvent('wb:selection-changed'));
    onClose();
  };

  const recolorLine = (c: string) => {
    if (c === 'none') {
      applyStyleToSelection(ed, { stroke: 'none', strokeWidth: 0 });
    } else {
      pushRecent(c);
      applyStyleToSelection(ed, { stroke: c, strokeWidth: 2 });
    }
    window.dispatchEvent(new CustomEvent('wb:selection-changed'));
    onClose();
  };

  const addTag = (raw: string) => {
    const t = raw.trim();
    if (!t) return;
    ed.addTagToSelection(t);
    setTagDraft('');
    setTick((n) => n + 1);
  };

  const removeTag = (t: string) => {
    ed.removeTagFromSelection(t);
    setTick((n) => n + 1);
  };

  const updatedTime = single?.updatedAt
    ? new Date(single.updatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : null;

  return (
    <div
      role="menu"
      aria-label="Shape context menu"
      data-wb-context-menu="true"
      style={{
        position: 'fixed',
        left,
        top,
        width: 242,
        maxHeight: 'calc(100vh - 16px)',
        overflowY: 'auto',
        background: '#ffffff',
        border: '1px solid #dfe1e6',
        borderRadius: 8,
        boxShadow: '0 8px 24px rgba(9, 30, 66, 0.22)',
        padding: 6,
        zIndex: 50,
        fontFamily: 'Inter, system-ui, sans-serif',
      }}
    >
      {single && (
        <div
          style={{
            padding: '4px 10px 6px',
            marginBottom: 4,
            borderBottom: '1px solid #ebecf0',
            fontSize: 11,
            color: '#5e6c84',
          }}
        >
          Last updated by <strong style={{ color: '#172b4d' }}>{single.updatedBy || 'Unknown'}</strong>
          {updatedTime ? ` · ${updatedTime}` : ''}
        </div>
      )}

      <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: '#5e6c84', padding: '4px 10px 2px' }}>
        Arrange
      </div>
      {itemBtn('Bring to Front', () => ed.bringToFront())}
      {itemBtn('Bring Forward', () => ed.bringForward())}
      {itemBtn('Send Backward', () => ed.sendBackward())}
      {itemBtn('Send to Back', () => ed.sendToBack())}

      <div style={{ height: 1, background: '#ebecf0', margin: '4px 0' }} />

      {itemBtn('Group', () => { ed.group(); }, !canGroup, canGroup ? undefined : 'Select 2+ shapes outside tables to group')}
      {itemBtn('Ungroup', () => { ed.ungroup(); }, !canUngroup)}

      {(() => {
        const frame = ed.containingFrame(selected);
        if (selected.length < 2 && !frame) return null;
        const effectiveTarget: 'selection' | 'frame' =
          alignTarget === 'frame' && frame ? 'frame' : 'selection';
        const canAlign = selected.length >= 2 || (effectiveTarget === 'frame' && selected.length >= 1 && !!frame);
        const canDist = selected.length >= 3;
        const abtn = (op: AlignOp, label: string, enabled: boolean) => (
          <AlignIconButton
            key={op}
            op={op}
            label={label}
            disabled={!enabled}
            onClick={() => { ed.alignSelection(op, effectiveTarget); onClose(); }}
          />
        );
        return (
          <>
            <div style={{ height: 1, background: '#ebecf0', margin: '4px 0' }} />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 10px 4px' }}>
              <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: '#5e6c84' }}>Align</span>
              {frame && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, color: '#172b4d', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={effectiveTarget === 'frame'}
                    onChange={(e) => setAlignTarget(e.target.checked ? 'frame' : 'selection')}
                  />
                  To Frame
                </label>
              )}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4, padding: '0 10px 6px' }}>
              {abtn('left', 'Align Left', canAlign)}
              {abtn('center', 'Align Center', canAlign)}
              {abtn('right', 'Align Right', canAlign)}
              {abtn('dist-h', 'Distribute Horizontally', canDist)}
              {abtn('top', 'Align Top', canAlign)}
              {abtn('middle', 'Align Middle', canAlign)}
              {abtn('bottom', 'Align Bottom', canAlign)}
              {abtn('dist-v', 'Distribute Vertically', canDist)}
            </div>
          </>
        );
      })()}

      <div style={{ height: 1, background: '#ebecf0', margin: '4px 0' }} />

      <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: '#5e6c84', padding: '4px 10px 4px' }}>
        Fill Color
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, padding: '0 10px 6px' }}>
        {COLOR_PRESETS.slice(0, 9).map((c) => (
          <button
            key={`fill-${c}`}
            type="button"
            title={`Fill ${c}`}
            onClick={() => recolorFill(c)}
            style={{ width: 18, height: 18, borderRadius: 4, background: c, border: '1px solid #c1c7d0', cursor: 'pointer', padding: 0 }}
          />
        ))}
        <button
          type="button"
          title="No fill"
          onClick={() => recolorFill('transparent')}
          style={{ width: 18, height: 18, borderRadius: 4, background: '#fff', border: '1px solid #c1c7d0', cursor: 'pointer', padding: 0, fontSize: 10, lineHeight: '16px', color: '#5e6c84' }}
        >
          ∅
        </button>
      </div>

      <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: '#5e6c84', padding: '2px 10px 4px' }}>
        Line Color
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, padding: '0 10px 6px' }}>
        {COLOR_PRESETS.slice(0, 9).map((c) => (
          <button
            key={`line-${c}`}
            type="button"
            title={`Line ${c}`}
            onClick={() => recolorLine(c)}
            style={{ width: 18, height: 18, borderRadius: 4, background: '#fff', border: `3px solid ${c}`, cursor: 'pointer', padding: 0 }}
          />
        ))}
        <button
          type="button"
          title="No line"
          onClick={() => recolorLine('none')}
          style={{ width: 18, height: 18, borderRadius: 4, background: '#fff', border: '1px solid #c1c7d0', cursor: 'pointer', padding: 0, fontSize: 10, lineHeight: '16px', color: '#5e6c84' }}
        >
          ∅
        </button>
      </div>

      <div style={{ height: 1, background: '#ebecf0', margin: '4px 0' }} />

      <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: '#5e6c84', padding: '4px 10px 4px' }}>
        Tags ({selected.length} item{selected.length === 1 ? '' : 's'})
      </div>
      <div style={{ padding: '0 10px 6px' }}>
        {selTags.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 6 }}>
            {selTags.map((t) => (
              <span
                key={`sel-tag-${t}`}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  fontSize: 11,
                  padding: '2px 6px',
                  borderRadius: 999,
                  background: '#deebff',
                  color: '#0747a6',
                }}
              >
                <button
                  type="button"
                  title={`Select all items tagged "${t}"`}
                  onClick={() => { ed.selectByTag(t); onClose(); }}
                  style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', color: 'inherit', fontSize: 11, fontWeight: 600 }}
                >
                  #{t}
                </button>
                <button
                  type="button"
                  aria-label={`Remove tag ${t}`}
                  title={`Remove "${t}" from selection`}
                  onClick={() => removeTag(t)}
                  style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', color: '#0747a6', fontSize: 12, lineHeight: 1 }}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        <form
          onSubmit={(e) => { e.preventDefault(); addTag(tagDraft); }}
          style={{ display: 'flex', gap: 4 }}
        >
          <input
            type="text"
            aria-label="Add tag"
            placeholder="Add tag…"
            value={tagDraft}
            onChange={(e) => setTagDraft(e.target.value)}
            style={{ flex: 1, minWidth: 0, fontSize: 12, padding: '4px 6px', borderRadius: 4, border: '1px solid #c1c7d0' }}
          />
          <button
            type="submit"
            style={{ fontSize: 11, fontWeight: 600, padding: '4px 8px', borderRadius: 4, border: '1px solid #c1c7d0', background: '#f4f5f7', cursor: 'pointer' }}
          >
            Add
          </button>
        </form>
        {otherBoardTags.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
            {otherBoardTags.map((t) => (
              <button
                key={`add-tag-${t}`}
                type="button"
                title={`Add "${t}" to selection`}
                onClick={() => addTag(t)}
                style={{
                  fontSize: 11,
                  padding: '2px 6px',
                  borderRadius: 999,
                  border: '1px dashed #c1c7d0',
                  background: '#fff',
                  color: '#42526e',
                  cursor: 'pointer',
                }}
              >
                + #{t}
              </button>
            ))}
          </div>
        )}
      </div>

      <div style={{ height: 1, background: '#ebecf0', margin: '4px 0' }} />

      {!addLibOpen ? (
        <button
          type="button"
          onClick={() => {
            const cfg = loadPaletteConfig();
            const firstCustom = cfg.tabs.find((t) => t.custom && !t.hidden);
            const firstVisible = cfg.tabs.find((t) => !t.hidden);
            const defaultName =
              selected[0]?.name?.trim() ||
              selected[0]?.text?.trim() ||
              (selected[0]?.kind === 'custom_svg' ? 'Custom SVG' : 'Custom Shape');
            setLibName(defaultName);
            setLibTabId(firstCustom?.id ?? firstVisible?.id ?? '__new__');
            setAddLibOpen(true);
          }}
          style={{
            display: 'block',
            width: '100%',
            textAlign: 'left',
            padding: '6px 10px',
            border: 'none',
            background: 'transparent',
            color: '#172b4d',
            fontSize: 12,
            cursor: 'pointer',
          }}
        >
          Add to Shape Library…
        </button>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            let cfg = loadPaletteConfig();
            let targetTab = libTabId;
            if (!targetTab || targetTab === '__new__') {
              const res = addCustomTab(cfg, 'Custom');
              cfg = res.cfg;
              targetTab = res.tabId;
            }
            const first = selected[0];
            const svg =
              selected.length === 1 &&
              first?.type === 'shape' &&
              first.kind === 'custom_svg' &&
              typeof first.meta?.svg === 'string'
                ? first.meta.svg
                : await serializeShapesToSvg(selected, { padding: 4 });
            addCustomSvgItem(cfg, targetTab, libName.trim() || 'Custom Shape', svg);
            setAddLibOpen(false);
            onClose();
          }}
          style={{ padding: '6px 10px', display: 'flex', flexDirection: 'column', gap: 5 }}
        >
          <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: '#5e6c84' }}>
            Add to Shape Library
          </div>
          <input
            type="text"
            value={libName}
            onChange={(e) => setLibName(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
            placeholder="Shape name…"
            style={{ fontSize: 11, padding: '4px 6px', borderRadius: 4, border: '1px solid #c1c7d0' }}
          />
          <select
            value={libTabId}
            onChange={(e) => setLibTabId(e.target.value)}
            style={{ fontSize: 11, padding: '4px 6px', borderRadius: 4, border: '1px solid #c1c7d0', background: '#fff' }}
          >
            {loadPaletteConfig().tabs.filter((t) => !t.hidden).map((t) => (
              <option key={t.id} value={t.id}>{t.label}</option>
            ))}
            <option value="__new__">+ New "Custom" tab</option>
          </select>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 4 }}>
            <button
              type="button"
              onClick={() => setAddLibOpen(false)}
              style={{ fontSize: 11, padding: '3px 8px', borderRadius: 4, border: '1px solid #c1c7d0', background: '#fff', cursor: 'pointer' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              style={{ fontSize: 11, fontWeight: 600, padding: '3px 8px', borderRadius: 4, border: '1px solid #2684ff', background: '#2684ff', color: '#fff', cursor: 'pointer' }}
            >
              Save
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
