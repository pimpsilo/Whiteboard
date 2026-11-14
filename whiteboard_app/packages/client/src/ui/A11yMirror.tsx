import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Shape, Presence } from '@wb/shared';
import type { Editor } from '../core/Editor.js';
import type { PresenceManager } from '../core/Presence.js';

/**
 * A11yMirror — the mandated **semantic DOM mirror** (non-functional accessibility requirement;
 * A4 findings A11Y-1..3). The whiteboard is a `<canvas>`, which is opaque to assistive tech, so
 * this component projects the board's shape model into a parallel, screen-reader-navigable DOM
 * tree and announces live changes. It is ADDITIVE: it reads the already-built Editor / Presence
 * public surfaces and never mutates the engine beyond the user's own selection intent.
 *
 *  - A11Y-2 · a semantic shape-list: a visually-hidden `role="list"` wrapping one
 *    `role="listitem"` per shape in `editor.shapes`, each labelled with type + text/name + key
 *    geometry, kept in sync as shapes are added / removed / changed.
 *  - A11Y-3 · keyboard navigation: each item is focusable (`tabIndex`), Arrow keys move roving
 *    focus between shapes, Enter/Space selects the focused shape via the editor's selection API.
 *    The key handler is bound to the mirror CONTAINER only (not `window`), so it never conflicts
 *    with the global keydown shortcuts wired in App.tsx.
 *  - A11Y-1 · a live region: an `aria-live="polite"` element that announces presence join/leave
 *    and significant edits (shape added / deleted, selection change), derived by diffing the
 *    Editor + PresenceManager snapshots this component already polls.
 *
 * Like the other UI panels (PresenceBar / TimerBar / StylePanel) this view holds no engine state
 * of its own; it re-reads the Editor + PresenceManager on a light interval. The Editor marks the
 * canvas dirty on every change but exposes no React-facing event, so polling keeps the mirror
 * decoupled from engine internals while staying in sync.
 */

/** Poll cadence for re-reading the Editor / Presence snapshot (ms). */
const POLL_MS = 350;

/** Props mirror the other UI panels: refs resolved lazily since the Editor mounts in an effect. */
interface A11yMirrorProps {
  editor: React.MutableRefObject<Editor | null>;
  /** Optional explicit PresenceManager ref; falls back to `editor.presence` when omitted. */
  presence?: React.MutableRefObject<PresenceManager | null>;
}

/** Human-readable type label for the shape-list entries. */
function typeLabel(s: Shape): string {
  switch (s.type) {
    case 'rect': return 'Rectangle';
    case 'ellipse': return 'Ellipse';
    case 'diamond': return 'Diamond';
    case 'triangle': return 'Triangle';
    case 'line': return 'Line';
    case 'arrow': return 'Arrow';
    case 'shape': return s.kind ? `Shape (${s.kind})` : 'Shape';
    case 'sticky': return 'Sticky note';
    case 'text': return 'Text';
    case 'table': return 'Table';
    case 'image': return 'Image';
    case 'connector': return 'Connector';
    case 'frame': return 'Frame';
    case 'group': return 'Group';
    default: return String(s.type);
  }
}

/** The visible text/name a screen reader should read for a shape, if any. */
function contentLabel(s: Shape): string {
  const t = (s.name ?? s.text ?? s.label ?? '').trim();
  return t;
}

/** Build the full accessible label for one shape: type + content + key geometry. */
function shapeLabel(s: Shape, index: number, total: number): string {
  const parts: string[] = [`${typeLabel(s)} ${index + 1} of ${total}`];
  const content = contentLabel(s);
  if (content) parts.push(`“${content}”`);
  const x = Math.round(s.x);
  const y = Math.round(s.y);
  const w = Math.round(s.width);
  const h = Math.round(s.height);
  if (s.type === 'connector') {
    parts.push('connector');
  } else {
    parts.push(`at ${x}, ${y}`);
    parts.push(`${w} by ${h}`);
  }
  return parts.join(', ');
}

/** Visually-hidden style (kept available to assistive tech, removed from the visual layout). */
const SR_ONLY: React.CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
  border: 0,
};

/** Signature used to detect whether the shape list meaningfully changed (avoids churn). */
function shapesSignature(shapes: Shape[]): string {
  return shapes
    .map((s) => `${s.id}:${s.type}:${Math.round(s.x)}:${Math.round(s.y)}:${Math.round(s.width)}:${Math.round(s.height)}:${contentLabel(s)}`)
    .join('|');
}

/** Signature for the current selection set (order-independent). */
function selectionSignature(sel: Set<string>): string {
  return [...sel].sort().join(',');
}

export function A11yMirror({ editor, presence }: A11yMirrorProps) {
  const [, setTick] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const [focusIndex, setFocusIndex] = useState(0);
  const [announcement, setAnnouncement] = useState('');

  // Previous-snapshot trackers for change detection (do not trigger re-render on write).
  const prevShapesRef = useRef<Map<string, Shape>>(new Map());
  const prevSelRef = useRef<string>('');
  const prevPeersRef = useRef<Map<string, Presence>>(new Map());
  const initializedRef = useRef(false);

  const resolvePresence = useCallback((): PresenceManager | null => {
    return presence?.current ?? editor.current?.presence ?? null;
  }, [editor, presence]);

  // ───────────────────────────── poll + diff → live-region announcements (A11Y-1) ─────────────
  useEffect(() => {
    const emit = (msg: string) => {
      if (msg) setAnnouncement(msg);
    };

    const scan = () => {
      const ed = editor.current;
      if (!ed) return;

      // Build the current shape map.
      const curShapes = new Map<string, Shape>();
      for (const s of ed.shapes) curShapes.set(s.id, s);

      const pm = resolvePresence();
      const curPeers = new Map<string, Presence>();
      if (pm) for (const p of pm.list()) curPeers.set(p.userId, p);

      const curSel = selectionSignature(ed.selection);

      // On the very first scan, just capture baselines — do not announce initial state.
      if (!initializedRef.current) {
        prevShapesRef.current = curShapes;
        prevSelRef.current = curSel;
        prevPeersRef.current = curPeers;
        initializedRef.current = true;
        setTick((t) => t + 1);
        return;
      }

      const messages: string[] = [];

      // --- presence join / leave ---
      for (const [id, p] of curPeers) {
        if (!prevPeersRef.current.has(id)) messages.push(`${p.name} joined the board`);
      }
      for (const [id, p] of prevPeersRef.current) {
        if (!curPeers.has(id)) messages.push(`${p.name} left the board`);
      }

      // --- shape added / deleted (significant edits) ---
      let added = 0;
      let removed = 0;
      for (const id of curShapes.keys()) if (!prevShapesRef.current.has(id)) added++;
      for (const id of prevShapesRef.current.keys()) if (!curShapes.has(id)) removed++;
      if (added === 1) {
        const s = [...curShapes.values()].find((x) => !prevShapesRef.current.has(x.id));
        messages.push(`${s ? typeLabel(s) : 'Shape'} added`);
      } else if (added > 1) {
        messages.push(`${added} shapes added`);
      }
      if (removed === 1) messages.push('Shape deleted');
      else if (removed > 1) messages.push(`${removed} shapes deleted`);

      // --- selection change ---
      if (curSel !== prevSelRef.current) {
        const n = ed.selection.size;
        if (n === 0) messages.push('Selection cleared');
        else if (n === 1) {
          const s = ed.getShape([...ed.selection][0]);
          messages.push(`Selected ${s ? typeLabel(s) : 'shape'}`);
        } else {
          messages.push(`${n} shapes selected`);
        }
      }

      // Commit new baselines.
      prevShapesRef.current = curShapes;
      prevSelRef.current = curSel;
      prevPeersRef.current = curPeers;

      if (messages.length > 0) emit(messages.join('. '));

      // Re-render the list to reflect current shapes.
      setTick((t) => t + 1);
    };

    const intervalId = window.setInterval(scan, POLL_MS);
    scan();
    return () => window.clearInterval(intervalId);
  }, [editor, resolvePresence]);

  const ed = editor.current;
  const shapes: Shape[] = ed ? ed.shapes : [];
  const total = shapes.length;

  // Keep the roving focus index in range as the list grows / shrinks.
  const clampedFocus = useMemo(() => {
    if (total === 0) return 0;
    return Math.min(Math.max(0, focusIndex), total - 1);
  }, [focusIndex, total]);

  /** Select a shape through the editor's selection API (A11Y-3 Enter/Space action). */
  const selectShape = useCallback(
    (shape: Shape, additive: boolean) => {
      const e = editor.current;
      if (!e) return;
      if (!additive) e.selection.clear();
      e.selection.add(shape.id);
      e.markOverlay();
      setTick((t) => t + 1);
    },
    [editor],
  );

  /** Move roving focus to the item at `next`, updating tabIndex + DOM focus. */
  const moveFocus = useCallback((next: number) => {
    const list = listRef.current;
    if (!list) return;
    const items = list.querySelectorAll<HTMLLIElement>('[role="listitem"]');
    if (items.length === 0) return;
    const clamped = Math.min(Math.max(0, next), items.length - 1);
    setFocusIndex(clamped);
    items[clamped]?.focus();
  }, []);

  // ───────────────────────────── keyboard navigation (A11Y-3) ─────────────────────────────────
  // Bound to the CONTAINER (not window) so it never conflicts with App.tsx's global shortcuts.
  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLUListElement>) => {
      if (total === 0) return;
      switch (e.key) {
        case 'ArrowDown':
        case 'ArrowRight':
          e.preventDefault();
          e.stopPropagation();
          moveFocus(clampedFocus + 1);
          break;
        case 'ArrowUp':
        case 'ArrowLeft':
          e.preventDefault();
          e.stopPropagation();
          moveFocus(clampedFocus - 1);
          break;
        case 'Home':
          e.preventDefault();
          e.stopPropagation();
          moveFocus(0);
          break;
        case 'End':
          e.preventDefault();
          e.stopPropagation();
          moveFocus(total - 1);
          break;
        case 'Enter':
        case ' ':
        case 'Spacebar': {
          e.preventDefault();
          e.stopPropagation();
          const s = shapes[clampedFocus];
          if (s) selectShape(s, e.shiftKey || e.ctrlKey || e.metaKey);
          break;
        }
        default:
          break;
      }
    },
    [clampedFocus, moveFocus, selectShape, shapes, total],
  );

  const selectedIds = ed ? ed.selection : new Set<string>();

  return (
    <div style={SR_ONLY} aria-label="Accessible whiteboard mirror">
      {/* A11Y-1 · live region for presence joins/leaves and significant edits. */}
      <div role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      {/* A11Y-2 / A11Y-3 · semantic, keyboard-navigable shape list. */}
      <h2 id="a11y-mirror-heading">Board shapes ({total})</h2>
      <p id="a11y-mirror-help">
        Use the arrow keys to move between shapes. Press Enter or Space to select the focused shape.
      </p>
      <ul
        ref={listRef}
        role="list"
        aria-labelledby="a11y-mirror-heading"
        aria-describedby="a11y-mirror-help"
        onKeyDown={onKeyDown}
        style={{ listStyle: 'none', margin: 0, padding: 0 }}
      >
        {shapes.map((s, i) => {
          const selected = selectedIds.has(s.id);
          return (
            <li
              key={s.id}
              role="listitem"
              tabIndex={i === clampedFocus ? 0 : -1}
              aria-selected={selected}
              aria-label={`${shapeLabel(s, i, total)}${selected ? ', selected' : ''}`}
              onFocus={() => setFocusIndex(i)}
              onClick={(ev) => selectShape(s, ev.shiftKey || ev.ctrlKey || ev.metaKey)}
            >
              {shapeLabel(s, i, total)}
              {selected ? ', selected' : ''}
            </li>
          );
        })}
        {total === 0 && <li role="listitem" tabIndex={-1}>The board is empty.</li>}
      </ul>
    </div>
  );
}
