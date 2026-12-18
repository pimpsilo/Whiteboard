import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { Board, DocOp, ServerMsg, TimerState } from '@wb/shared';
import { newId } from '@wb/shared';
import { Editor } from './core/Editor.js';
import { SyncClient } from './core/SyncClient.js';
import { PresenceManager } from './core/Presence.js';
import { uploadAsset, assetUrl } from './core/assets.js';
import { addEmojiShape, addLibraryShape } from './core/StyleOps.js';
import { loadPaletteConfig } from './core/customPalette.js';
import { Toolbar } from './ui/Toolbar.js';
import { StylePanel } from './ui/StylePanel.js';
import { InlineTextEditor } from './ui/InlineTextEditor.js';
import { TimerBar } from './ui/TimerBar.js';
import { PresenceBar } from './ui/PresenceBar.js';
import { ExportMenu } from './ui/ExportMenu.js';
import { A11yMirror } from './ui/A11yMirror.js';
import { ShortcutsModal } from './ui/ShortcutsModal.js';
import { ContextMenu, type ContextMenuState } from './ui/ContextMenu.js';

/**
 * Top-level shell (FW-1). Mounts the canvas layers and performs the INTEGRATION wiring that makes
 * the verified engine + server actually run multi-user:
 *
 *  1. Construct the Editor (its own ctor wires the Renderer, PointerStateMachine, and intents).
 *  2. Resolve the board id from the URL (`#board=<id>` or `?board=<id>`, default "demo") so
 *     "open the same URL → join the same live session" (feature 1) holds.
 *  3. Construct a {@link SyncClient}, route every {@link ServerMsg} into the Editor / TimerStore /
 *     PresenceManager, set `editor.sync` so local edits emit DocOps (FW-3), and `connect()`.
 *  4. Start the {@link PresenceManager} (live cursors, follow-mode, avatar stack — feature 1).
 *  5. Bind keyboard shortcuts (undo/redo, copy/paste/duplicate, delete, z-order — features 5 & 9).
 *  6. Wire image input (file-picker + clipboard paste + drag-drop) to the on-host asset store.
 *
 * All transport is on-host (VITE_WB_WS_URL only); nothing is sent to a third party.
 */

/** Resolve the board id from the URL. Supports `#board=<id>` and `?board=<id>`; defaults to "demo". */
function resolveBoardId(): string {
  try {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const q = new URLSearchParams(window.location.search);
    return hash.get('board') || q.get('board') || 'demo';
  } catch {
    return 'demo';
  }
}

const SELF_SESSION_KEY = 'wb_self_v1';
const LAST_NAME_KEY = 'wb_last_name_v1';
const USER_PALETTE = ['#5b9bf7', '#36b37e', '#ffab00', '#ff5630', '#6554c0', '#ff8ed4', '#00b8d9'];

function hasJoinedIdentity(): boolean {
  try { return sessionStorage.getItem(SELF_SESSION_KEY) != null; } catch { return false; }
}

function saveSelf(self: { userId: string; name: string; color: string }) {
  try {
    sessionStorage.setItem(SELF_SESSION_KEY, JSON.stringify(self));
    localStorage.setItem(LAST_NAME_KEY, self.name);
  } catch { /* ignore */ }
}

/** A stable-ish per-tab identity (persisted in sessionStorage so a reload keeps the same avatar). */
function resolveSelf(): { userId: string; name: string; color: string } {
  try {
    const cached = sessionStorage.getItem(SELF_SESSION_KEY);
    if (cached) return JSON.parse(cached);
  } catch { /* ignore */ }
  let savedName = '';
  try { savedName = localStorage.getItem(LAST_NAME_KEY) || ''; } catch { /* ignore */ }
  const color = USER_PALETTE[Math.floor(Math.random() * USER_PALETTE.length)];
  return { userId: newId('u'), name: savedName || `Guest ${Math.floor(Math.random() * 900 + 100)}`, color };
}

export function App() {
  const stageRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Editor | null>(null);
  const syncRef = useRef<SyncClient | null>(null);
  const presenceRef = useRef<PresenceManager | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingCell, setEditingCell] = useState<{ row: number; col: number } | null>(null);
  const [boardId] = useState(resolveBoardId);
  const [boardName, setBoardName] = useState(boardId);
  const [draftBoardName, setDraftBoardName] = useState(boardId);
  const [selfState, setSelfState] = useState(resolveSelf);
  const [showJoinModal, setShowJoinModal] = useState(() => !hasJoinedIdentity());
  const [nameInput, setNameInput] = useState(() => {
    try { return localStorage.getItem(LAST_NAME_KEY) || ''; } catch { return ''; }
  });
  const [colorInput, setColorInput] = useState(selfState.color);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [background, setBackground] = useState('plain');
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [ownerName, setOwnerName] = useState<string | null>(null);

  useEffect(() => {
    document.title = `${boardName} — Value Stream Colab`;
  }, [boardName]);

  useEffect(() => {
    const onRenamed = (ev: Event) => {
      const next = (ev as CustomEvent<{ name?: string }>).detail?.name;
      if (next) {
        setBoardName(next);
        setDraftBoardName(next);
      }
    };
    const onBg = (ev: Event) => {
      const next = (ev as CustomEvent<{ background?: string }>).detail?.background;
      if (next) setBackground(next);
    };
    const onOwner = (ev: Event) => {
      const detail = (ev as CustomEvent<{ ownerId?: string | null; ownerName?: string | null }>).detail;
      setOwnerId(detail?.ownerId ?? null);
      setOwnerName(detail?.ownerName ?? null);
    };
    window.addEventListener('wb:board-renamed', onRenamed);
    window.addEventListener('wb:board-background', onBg);
    window.addEventListener('wb:board-owner', onOwner);
    return () => {
      window.removeEventListener('wb:board-renamed', onRenamed);
      window.removeEventListener('wb:board-background', onBg);
      window.removeEventListener('wb:board-owner', onOwner);
    };
  }, []);

  // ─────────────────────────── FW-1: construct + connect sync + load board ───────────────────────────
  useEffect(() => {
    if (!stageRef.current || editorRef.current) return;
    const editor = new Editor(stageRef.current);
    editorRef.current = editor;
    const self = selfState;
    editor.self = self;

    // Forward authoritative timer frames to whatever TimerStore the TimerBar has attached.
    const applyTimer = (timer: TimerState) => {
      const ts = (editor as unknown as { timerStore?: { applyServer(t: TimerState): void } }).timerStore;
      if (ts) ts.applyServer(timer);
      // Also fire the conventional event the TimerBar listens for (covers mount ordering).
      try {
        window.dispatchEvent(new CustomEvent('wb:timer-apply', { detail: timer }));
      } catch {
        /* non-DOM */
      }
    };

    // Route every server message into the right subsystem.
    const onServer = (m: ServerMsg) => {
      switch (m.t) {
        case 'snapshot': {
          const board: Board = {
            id: boardId,
            name: m.name || boardId,
            background: m.background || 'plain',
            ownerId: m.ownerId ?? null,
            ownerName: m.ownerName ?? null,
            shapes: m.shapes,
            viewport: m.viewport,
            timer: m.timer,
          };
          editor.loadBoard(board);
          applyTimer(m.timer);
          break;
        }
        case 'op': {
          editor.applyServerOp(m.op);
          if (m.op.kind === 'timer') applyTimer(m.op.timer);
          break;
        }
        case 'presence':
          presenceRef.current?.applyRemote(m.presence);
          break;
        case 'peer-left':
          presenceRef.current?.removePeer(m.userId);
          break;
        case 'ack':
          /* outbox prune is handled inside SyncClient */
          break;
      }
    };

    const sync = new SyncClient(undefined, onServer);
    syncRef.current = sync;
    // FW-3: local edits now emit DocOps through this seam.
    editor.sync = { sendOp: (op: DocOp) => sync.sendOp(op) };

    // Load an empty board immediately so the canvas is live before the first snapshot arrives.
    editor.loadBoard({ id: boardId, name: boardId, shapes: [] });

    // Start presence (live cursors / follow / avatars).
    const presence = new PresenceManager();
    presenceRef.current = presence;
    presence.start({
      editor,
      stage: stageRef.current,
      self,
      onSend: (p) => sync.sendPresence(p),
    });

    // Fallback sink: TimerBar dispatches a 'wb:docop' event when no sync seam was present at
    // creation time. Forward those onto the wire now that sync exists.
    const onDocOp = (e: Event) => {
      const op = (e as CustomEvent<DocOp>).detail;
      if (op) sync.sendOp(op);
    };
    window.addEventListener('wb:docop', onDocOp as EventListener);

    sync.connect(boardId, { name: self.name, color: self.color, userId: self.userId });

    return () => {
      window.removeEventListener('wb:docop', onDocOp as EventListener);
      presence.stop();
      sync.disconnect();
    };
  }, [boardId]);

  const beginTextEdit = useCallback((id: string) => {
    setEditingCell(null);
    setEditingId(id);
  }, []);

  // Double-click → edit gesture (dispatched by the Editor/PSM as a conventional event).
  useEffect(() => {
    const onBegin = (e: Event) => {
      const detail = (e as CustomEvent<{ id: string; cell?: { row: number; col: number } }>).detail;
      if (detail?.id) {
        setEditingCell(detail.cell ?? null);
        setEditingId(detail.id);
      }
    };
    window.addEventListener('wb:begin-text-edit', onBegin as EventListener);
    return () => window.removeEventListener('wb:begin-text-edit', onBegin as EventListener);
  }, []);

  // ─────────────────────────── FW-7: keyboard shortcuts (undo/redo, clipboard, z-order, delete) ───────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ed = editorRef.current;
      if (!ed) return;
      // Don't hijack typing in inputs / the inline text editor.
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;

      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();

      if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); ed.undo.undo(); return; }
      if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); ed.undo.redo(); return; }
      if (mod && k === 'c') { e.preventDefault(); ed.copy(); return; }
      if (mod && k === 'x') { e.preventDefault(); ed.cut(); return; }
      if (mod && k === 'v') { e.preventDefault(); ed.paste(); return; }
      if (mod && k === 'd') { e.preventDefault(); ed.duplicate(); return; }
      if (mod && k === 'g') { e.preventDefault(); if (e.shiftKey) ed.ungroup(); else ed.group(); return; }
      if (mod && k === ']') { e.preventDefault(); if (e.shiftKey) ed.bringToFront(); else ed.bringForward(); return; }
      if (mod && k === '[') { e.preventDefault(); if (e.shiftKey) ed.sendToBack(); else ed.sendBackward(); return; }

      if (k === 'delete' || k === 'backspace') {
        e.preventDefault();
        for (const id of [...ed.selection]) ed.deleteShape(id);
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        setShowShortcuts((v) => !v);
        return;
      }
      if (e.key === 'Escape') {
        setShowShortcuts(false);
        if (ed.selection.size > 0) {
          ed.intents.clearSelection?.();
        }
        return;
      }
      // Arrow-key nudge (feature 2). Shift = 10px, else 1px, in world units.
      if (k === 'enter' && !mod && ed.selection.size === 1) {
        const id = [...ed.selection][0];
        const s = ed.getShape(id);
        if (s && s.type !== 'image' && s.type !== 'group') {
          e.preventDefault();
          setEditingCell(s.type === 'table' ? { row: 0, col: 0 } : null);
          setEditingId(id);
          return;
        }
      }
      const step = e.shiftKey ? 10 : 1;
      const nudge: Record<string, [number, number]> = {
        arrowup: [0, -step], arrowdown: [0, step], arrowleft: [-step, 0], arrowright: [step, 0],
      };
      if (nudge[k] && ed.selection.size > 0) {
        e.preventDefault();
        const [dx, dy] = nudge[k];
        for (const id of ed.selection) {
          const s = ed.getShape(id);
          if (s) { s.x += dx; s.y += dy; ed.updateShape({ ...s }); }
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ─────────────────────────── FW-6: image input — file picker + clipboard paste + drag-drop ───────────────────────────
  useEffect(() => {
    const addImageShape = async (file: Blob) => {
      const ed = editorRef.current;
      if (!ed) return;
      const { assetId } = await uploadAsset(ed.boardId, file);
      // Size the image box from its natural dimensions where possible.
      const dims = await new Promise<{ w: number; h: number }>((resolve) => {
        try {
          const img = new Image();
          img.onload = () => resolve({ w: img.naturalWidth || 240, h: img.naturalHeight || 160 });
          img.onerror = () => resolve({ w: 240, h: 160 });
          img.src = assetUrl(ed.boardId, assetId);
        } catch {
          resolve({ w: 240, h: 160 });
        }
      });
      const vp = ed.viewport;
      const max = 360;
      const scale = Math.min(1, max / Math.max(dims.w, dims.h));
      ed.addShape({
        id: newId('img'),
        type: 'image',
        x: vp.scrollX + 120 / vp.zoom,
        y: vp.scrollY + 120 / vp.zoom,
        width: dims.w * scale,
        height: dims.h * scale,
        rotation: 0,
        zIndex: ed.shapes.length,
        parentId: null,
        style: { fill: 'none', stroke: 'none', strokeWidth: 0, strokeStyle: 'solid', opacity: 1, bold: false, italic: false, fontSize: 14, fontFamily: 'Inter, sans-serif', textColor: '#172b4d', align: 'center' },
        assetId,
      });
    };

    const pickFile = () => {
      imageInputRef.current?.click();
    };
    const onImageInput = (e: Event) => {
      const input = e.target as HTMLInputElement;
      const f = input.files?.[0];
      input.value = '';
      if (f) void addImageShape(f).catch((err) => console.error('Image import failed:', err));
    };
    const onPaste = (e: ClipboardEvent) => {
      const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'));
      const f = item?.getAsFile();
      if (f) { e.preventDefault(); void addImageShape(f); }
    };
    const onDragOver = (e: DragEvent) => { e.preventDefault(); };
    const onDrop = (e: DragEvent) => {
      const shapeJson = e.dataTransfer?.getData('application/x-wb-shape');
      if (shapeJson) {
        e.preventDefault();
        const ed = editorRef.current;
        const st = stageRef.current;
        if (ed && st) {
          try {
            const payload = JSON.parse(shapeJson) as {
              kind: string;
              emoji?: string;
              custom?: { label: string; svg: string; width: number; height: number };
            };
            const rect = st.getBoundingClientRect();
            const vp = ed.viewport;
            const wx = vp.scrollX + (e.clientX - rect.left) / vp.zoom;
            const wy = vp.scrollY + (e.clientY - rect.top) / vp.zoom;
            if (payload.emoji) {
              addEmojiShape(ed, payload.emoji, { x: Math.round(wx - 36), y: Math.round(wy - 36) });
            } else {
              const w = payload.custom?.width ?? 140;
              const h = payload.custom?.height ?? 80;
              addLibraryShape(
                ed,
                payload.kind,
                { x: Math.round(wx - w / 2), y: Math.round(wy - h / 2) },
                payload.custom,
                loadPaletteConfig().showNameOnBoard,
              );
            }
            window.dispatchEvent(new CustomEvent('wb:selection-changed'));
          } catch {
            // ignore malformed drop payload
          }
        }
        return;
      }
      const f = [...(e.dataTransfer?.files ?? [])].find((x) => x.type.startsWith('image/'));
      if (f) { e.preventDefault(); void addImageShape(f); }
    };

    const imgInput = imageInputRef.current;
    imgInput?.addEventListener('change', onImageInput);
    window.addEventListener('wb:pick-image', pickFile as EventListener);
    window.addEventListener('paste', onPaste as EventListener);
    const stage = stageRef.current;
    stage?.addEventListener('dragover', onDragOver);
    stage?.addEventListener('drop', onDrop);
    return () => {
      imgInput?.removeEventListener('change', onImageInput);
      window.removeEventListener('wb:pick-image', pickFile as EventListener);
      window.removeEventListener('paste', onPaste as EventListener);
      stage?.removeEventListener('dragover', onDragOver);
      stage?.removeEventListener('drop', onDrop);
    };
  }, []);

  const shareUrl = `${location.origin}${location.pathname}#board=${encodeURIComponent(boardId)}`;

  const commitBoardName = () => {
    const clean = draftBoardName.trim() || 'Untitled board';
    setDraftBoardName(clean);
    setBoardName(clean);
    editorRef.current?.renameBoard(clean);
  };

  const commitIdentity = (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleanName = nameInput.trim() || selfState.name;
    const nextSelf = { ...selfState, name: cleanName, color: colorInput };
    saveSelf(nextSelf);
    setSelfState(nextSelf);
    if (editorRef.current) editorRef.current.self = nextSelf;
    presenceRef.current?.setIdentity(nextSelf);
    setShowJoinModal(false);
  };

  return (
    <div style={{ position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column' }}>
      <header style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 12px', borderBottom: '1px solid #dfe1e6', background: '#fff' }}>
        <strong style={{ fontFamily: 'Inter, system-ui, sans-serif', fontWeight: 700 }}>Value Stream Colab</strong>
        <input
          type="text"
          aria-label="Document name"
          title="Rename this board"
          value={draftBoardName}
          onChange={(e) => setDraftBoardName(e.target.value)}
          onBlur={commitBoardName}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { commitBoardName(); (e.target as HTMLInputElement).blur(); }
            if (e.key === 'Escape') { setDraftBoardName(boardName); (e.target as HTMLInputElement).blur(); }
          }}
          style={{
            fontSize: 13,
            fontWeight: 600,
            color: '#172b4d',
            border: '1px solid transparent',
            borderRadius: 6,
            padding: '4px 8px',
            minWidth: 140,
            maxWidth: 240,
            background: '#f4f5f7',
          }}
        />
        <button
          type="button"
          title="Copy the share link for this board"
          onClick={() => { try { void navigator.clipboard?.writeText(shareUrl); } catch { /* ignore */ } }}
          style={{ fontSize: 11, padding: '4px 8px', borderRadius: 6, border: '1px solid #c1c7d0', background: '#fff', cursor: 'pointer', color: '#5e6c84' }}
        >
          {boardId} · copy link
        </button>
        <TimerBar editor={editorRef} />
        <select
          aria-label="Notebook background"
          title="Select Moleskine notebook background"
          value={background === 'ruled' || background === 'dotted' || background === 'graph' ? background : 'plain'}
          onChange={(e) => {
            const next = e.target.value;
            setBackground(next);
            editorRef.current?.setBackground(next);
          }}
          style={{
            fontSize: 12,
            padding: '4px 8px',
            borderRadius: 6,
            border: '1px solid #c1c7d0',
            background: '#fff',
            color: '#42526e',
            cursor: 'pointer',
          }}
        >
          <option value="plain">Plain</option>
          <option value="ruled">Ruled</option>
          <option value="dotted">Dotted</option>
          <option value="graph">Graph</option>
        </select>
        <button
          type="button"
          aria-pressed={snapEnabled}
          title="Toggle snap-to-align (left, center, right, top, middle, bottom)"
          onClick={() => {
            const next = !snapEnabled;
            setSnapEnabled(next);
            editorRef.current?.setSnapEnabled(next);
          }}
          style={{
            fontSize: 12,
            padding: '4px 10px',
            borderRadius: 6,
            border: '1px solid ' + (snapEnabled ? '#2b7fff' : '#c1c7d0'),
            background: snapEnabled ? '#e9f2ff' : '#fff',
            color: snapEnabled ? '#0052cc' : '#5e6c84',
            cursor: 'pointer',
            fontWeight: 500,
          }}
        >
          {snapEnabled ? 'Snap: On' : 'Snap: Off'}
        </button>
        <button
          type="button"
          title="Keyboard shortcuts (?)"
          aria-label="Keyboard shortcuts"
          onClick={() => setShowShortcuts((v) => !v)}
          style={{
            fontSize: 12,
            padding: '4px 10px',
            borderRadius: 6,
            border: '1px solid #c1c7d0',
            background: '#fff',
            color: '#42526e',
            cursor: 'pointer',
            fontWeight: 500,
          }}
        >
          ? Shortcuts
        </button>
        <div style={{ flex: 1 }} />
        {ownerId && (
          <span
            title={
              ownerId === selfState.userId
                ? 'You are the Board Owner (you can import .wbx files)'
                : `Board Owner: ${ownerName || ownerId}`
            }
            style={{
              fontSize: 11,
              fontWeight: 600,
              padding: '3px 8px',
              borderRadius: 999,
              background: ownerId === selfState.userId ? '#e3fcef' : '#f4f5f7',
              color: ownerId === selfState.userId ? '#006644' : '#42526e',
              border: '1px solid ' + (ownerId === selfState.userId ? '#abf5d1' : '#dfe1e6'),
            }}
          >
            {ownerId === selfState.userId ? 'Board Owner (You)' : `Owner: ${ownerName || 'First joiner'}`}
          </span>
        )}
        <button
          type="button"
          title="Change your display name"
          onClick={() => { setNameInput(selfState.name); setColorInput(selfState.color); setShowJoinModal(true); }}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 11,
            padding: '4px 9px',
            borderRadius: 6,
            border: '1px solid #c1c7d0',
            background: '#fff',
            cursor: 'pointer',
            color: '#172b4d',
          }}
        >
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: selfState.color }} />
          {selfState.name}
        </button>
        <ExportMenu editor={editorRef} isOwner={ownerId === selfState.userId} />
        <PresenceBar editor={editorRef} />
      </header>
      <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        <Toolbar editor={editorRef} onBeginTextEdit={beginTextEdit} />
        <div
          ref={stageRef}
          onContextMenu={(e) => {
            const ed = editorRef.current;
            const stage = stageRef.current;
            if (!ed || !stage) return;
            const target = e.target as Node | null;
            if (target !== stage && target !== ed.renderer.scene && target !== ed.renderer.overlay) return;
            e.preventDefault();
            const r = stage.getBoundingClientRect();
            const world = ed.toWorld(e.clientX - r.left, e.clientY - r.top);
            const hit = ed.hitTest(world);
            if (hit && !ed.selection.has(hit.id)) {
              ed.intents.selectAt?.(world, false, hit);
            }
            if (ed.selection.size > 0) {
              setContextMenu({ x: e.clientX, y: e.clientY });
            } else {
              setContextMenu(null);
            }
          }}
          style={{ position: 'relative', flex: 1, overflow: 'hidden' }}
        >
          {/* Editor injects <canvas> scene + overlay layers here */}
          <StylePanel editor={editorRef} />
          <InlineTextEditor
            editor={editorRef}
            editingId={editingId}
            editingCell={editingCell}
            onClose={() => { setEditingId(null); setEditingCell(null); }}
          />
          {/* Accessibility semantic DOM mirror (A11Y-1..3): visually hidden, SR-navigable. */}
          <A11yMirror editor={editorRef} presence={presenceRef} />
        </div>
      </div>

      {showJoinModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Join board"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(9, 30, 66, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
          }}
        >
          <form
            onSubmit={commitIdentity}
            style={{
              background: '#fff',
              borderRadius: 10,
              padding: 20,
              width: 340,
              boxShadow: '0 12px 32px rgba(9, 30, 66, 0.25)',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ fontSize: 16, fontWeight: 700, color: '#172b4d' }}>Join "{boardName}"</div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: '#5e6c84' }}>
              Your display name
              <input
                type="text"
                autoFocus
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder={selfState.name}
                maxLength={40}
                style={{
                  fontSize: 14,
                  padding: '8px 10px',
                  borderRadius: 6,
                  border: '1px solid #c1c7d0',
                  color: '#172b4d',
                }}
              />
            </label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 12, color: '#5e6c84', marginRight: 4 }}>Color:</span>
              {USER_PALETTE.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Color ${c}`}
                  onClick={() => setColorInput(c)}
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: '50%',
                    background: c,
                    border: colorInput === c ? '2px solid #172b4d' : '2px solid transparent',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                />
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
              <button
                type="button"
                onClick={() => { saveSelf(selfState); setShowJoinModal(false); }}
                style={{ fontSize: 13, padding: '7px 12px', borderRadius: 6, border: '1px solid #c1c7d0', background: '#fff', cursor: 'pointer', color: '#42526e' }}
              >
                Use {selfState.name}
              </button>
              <button
                type="submit"
                style={{ fontSize: 13, fontWeight: 600, padding: '7px 14px', borderRadius: 6, border: 'none', background: '#0052cc', color: '#fff', cursor: 'pointer' }}
              >
                Join Board
              </button>
            </div>
          </form>
        </div>
      )}
      <ShortcutsModal open={showShortcuts} onClose={() => setShowShortcuts(false)} />
      <ContextMenu editor={editorRef} menu={contextMenu} onClose={() => setContextMenu(null)} />
      <input
        ref={imageInputRef}
        type="file"
        aria-label="Import image file"
        accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml,image/bmp"
        style={{ display: 'none' }}
      />
    </div>
  );
}
