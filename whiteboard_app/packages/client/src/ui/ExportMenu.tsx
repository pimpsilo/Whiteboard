import React, { useRef, useState } from 'react';
import type { Editor } from '../core/Editor.js';
import {
  exportPngAndDownload, exportSvgAndDownload, exportWbxAndDownload,
  importWbxIntoEditor, scopeFromEditor, type ExportScope,
} from '../core/exportApi.js';

/**
 * Export / import menu (build-prompt feature 13). Offers PNG, SVG, and portable .wbx export of the
 * current scope — whole board, selection, or a selected frame (auto-detected from selection) — plus
 * a .wbx import file-picker. All actions are LOCAL / on-host (no third-party upload).
 */
export function ExportMenu({ editor, isOwner = false }: { editor: React.MutableRefObject<Editor | null>; isOwner?: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const mergeFileRef = useRef<HTMLInputElement>(null);

  const scope: ExportScope = editor.current ? scopeFromEditor(editor.current) : { kind: 'board' };
  const scopeLabel = scope.kind === 'board' ? 'whole board' : scope.kind === 'frame' ? 'frame' : `selection (${scope.ids.length})`;

  const run = async (label: string, fn: () => Promise<void>) => {
    setErr(null); setBusy(label);
    try { await fn(); setOpen(false); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(null); }
  };

  const onImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !editor.current) return;
    await run('Importing…', async () => { await importWbxIntoEditor(editor.current!, file); });
  };

  const onMergeFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !editor.current) return;
    await run('Inserting…', async () => { await importWbxIntoEditor(editor.current!, file, { replace: false }); });
  };

  const ed = () => editor.current!;
  const btn: React.CSSProperties = {
    display: 'block', width: '100%', textAlign: 'left', padding: '7px 12px',
    border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 13,
  };

  return (
    <div style={{ position: 'relative' }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        style={{ padding: '6px 12px', borderRadius: 6, border: '1px solid #c1c7d0', background: '#fff', cursor: 'pointer', fontSize: 13 }}
      >
        Export ▾
      </button>
      {open && (
        <div
          role="menu"
          style={{
            position: 'absolute', right: 0, top: '110%', width: 230, background: '#fff',
            border: '1px solid #dfe1e6', borderRadius: 8, boxShadow: '0 4px 16px rgba(9,30,66,0.15)',
            zIndex: 30, padding: '6px 0',
          }}
        >
          <div style={{ padding: '4px 12px', fontSize: 11, color: '#6b778c' }}>Scope: {scopeLabel}</div>
          <button type="button" style={btn} onClick={() => run('PNG…', () => exportPngAndDownload(ed(), scope))}>
            Export PNG
          </button>
          <button type="button" style={btn} onClick={() => run('SVG…', () => exportSvgAndDownload(ed(), scope))}>
            Export SVG
          </button>
          <button type="button" style={btn} onClick={() => run('WBX…', () => exportWbxAndDownload(ed(), scope))}>
            Export .wbx (portable)
          </button>
          <div style={{ borderTop: '1px solid #ebecf0', margin: '6px 0' }} />
          <button
            type="button"
            title="Insert shapes from a .wbx file onto the current board without replacing existing content"
            style={btn}
            onClick={() => mergeFileRef.current?.click()}
          >
            Insert .wbx (merge)…
          </button>
          <input
            ref={mergeFileRef}
            type="file"
            accept=".wbx,application/zip"
            onChange={onMergeFile}
            style={{ display: 'none' }}
          />
          <button
            type="button"
            disabled={!isOwner}
            title={isOwner ? 'Replace entire board with a .wbx file and sync to all users' : 'Only the Board Owner can replace the board with .wbx'}
            style={{ ...btn, color: isOwner ? '#172b4d' : '#a5adba', cursor: isOwner ? 'pointer' : 'not-allowed' }}
            onClick={() => { if (isOwner) fileRef.current?.click(); }}
          >
            {isOwner ? 'Replace board (.wbx)…' : 'Replace board (.wbx, Owner only)'}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".wbx,application/zip"
            onChange={onImportFile}
            style={{ display: 'none' }}
          />
          {busy && <div style={{ padding: '4px 12px', fontSize: 11, color: '#6b778c' }}>{busy}</div>}
          {err && <div style={{ padding: '4px 12px', fontSize: 11, color: '#de350b' }}>{err}</div>}
        </div>
      )}
    </div>
  );
}
