// Core data model. Everything is plain serializable data so sync + .wbx export fall out naturally.

export type ShapeType =
  | 'rect' | 'ellipse' | 'diamond' | 'triangle' | 'line' | 'arrow'
  | 'shape'       // library shape (see library.ts), discriminated by `kind`
  | 'sticky' | 'text' | 'table' | 'image'
  | 'connector' | 'frame' | 'group';

export type StrokeStyle = 'solid' | 'dashed' | 'dotted';
export type Port = 'N' | 'E' | 'S' | 'W' | 'C';
export type Align = 'left' | 'center' | 'right';

/** Style block shared by all text-bearing shapes. */
export interface Style {
  fill: string;          // #hex or rgb()
  stroke: string;        // border color
  strokeWidth: number;   // px; 0 = no border
  strokeStyle: StrokeStyle;
  opacity: number;       // 0..1
  radius?: number;       // corner radius for rects
  bold: boolean;
  italic: boolean;
  fontSize: number;
  fontFamily: string;
  textColor: string;
  align: Align;
}

export interface ConnectorEnd {
  shapeId?: string;      // bound end
  port?: Port;
  x?: number; y?: number; // free-floating end (world coords)
}

export interface Shape {
  id: string;
  type: ShapeType;
  kind?: string;         // for type==='shape' library items, e.g. 'vsm_process'
  x: number; y: number; width: number; height: number; rotation: number; // degrees (convert to radians at draw)
  zIndex: number;        // z-order (also implied by array order)
  parentId: string | null; // frame/group containment
  style: Style;
  text?: string;
  name?: string;         // display name for frames/groups (distinct from editable text)
  // type-specific:
  assetId?: string;                         // image -> asset in bundle/storage (content-type tracked in .wbx manifest + server sidecar, NOT here)
  cells?: string[][];                       // table
  colWidths?: number[];                     // normalized column fractions (sum ~ 1)
  rowHeights?: number[];                    // normalized row fractions (sum ~ 1)
  from?: ConnectorEnd; to?: ConnectorEnd;   // connector (DANGLING POLICY: deleting a bound shape deletes its connectors)
  routing?: 'straight' | 'elbow' | 'curved';
  label?: string;                           // connector label
  meta?: Record<string, unknown>;
  tags?: string[];
  updatedBy?: string;
  updatedAt?: number;
}

export interface Viewport { scrollX: number; scrollY: number; zoom: number; }

export type TimerMusic = 'none' | 'jazz' | 'gospel' | 'easy' | 'quirky';

export interface TimerState {
  durationMs: number;
  endsAt: number | null;   // authoritative wall-clock; clients compute remaining from this
  state: 'idle' | 'running' | 'paused';  // 'expired' is DERIVED via timerRemainingMs()<=0, not stored
  remainingMs: number;
  music?: TimerMusic;      // optional instrumental countdown music ('none' = silent)
}

export type BoardBackground = 'plain' | 'ruled' | 'dotted' | 'graph';

export interface Board {
  id: string;
  name: string;
  background?: string;
  ownerId?: string | null;
  ownerName?: string | null;
  classification?: string | null;  // e.g. "Company Confidential"
  shapes: Shape[];
  viewport?: Viewport;
  timer?: TimerState;
}

// ---- Presence (ephemeral; never persisted with the document) ----
export interface Presence {
  userId: string;
  name: string;
  color: string;
  cursor?: { x: number; y: number };      // world coords
  selection?: string[];
  viewport?: Viewport;                     // enables follow mode
  following?: string | null;               // userId this peer is following
  presenting?: boolean;                     // "follow me" broadcaster
  ts: number;                               // heartbeat
}

export function defaultStyle(overrides: Partial<Style> = {}): Style {
  return {
    fill: '#cfe3ff', stroke: '#5b9bf7', strokeWidth: 1.5, strokeStyle: 'solid',
    opacity: 1, radius: 6, bold: false, italic: false, fontSize: 14,
    fontFamily: 'Inter, sans-serif', textColor: '#172b4d', align: 'center',
    ...overrides,
  };
}

/**
 * ~10 standard fill/border/text presets (feature 10). A single shared palette so
 * every style control (fill, border, text) offers the same swatches. The client
 * maintains the separate persisted "recent colors" list on top of these.
 */
export const COLOR_PRESETS: readonly string[] = [
  '#172b4d', '#ffffff', '#f5f6f8', '#cfe3ff', '#5b9bf7',
  '#36b37e', '#ffab00', '#ff5630', '#6554c0', '#ff8ed4',
];

/** Validate a user-entered color: #hex (3/4/6/8 digits) or rgb()/rgba(). */
export function isValidColor(c: string): boolean {
  const s = c.trim();
  if (/^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(s)) return true;
  return /^rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*(,\s*[\d.]+\s*)?\)$/.test(s);
}

/**
 * Remaining time for a shared timer. Single source of truth for the formula so
 * server and every client agree: while running, derive from the authoritative
 * `endsAt`; otherwise use the stored `remainingMs`. Never count down locally.
 */
export function timerRemainingMs(timer: TimerState, now: number = Date.now()): number {
  if (timer.state === 'running' && timer.endsAt != null) {
    return Math.max(0, timer.endsAt - now);
  }
  return Math.max(0, timer.remainingMs);
}

/** Derived expiry check (Decision 4): timer is expired when it was running and hit zero. */
export function isTimerExpired(timer: TimerState, now: number = Date.now()): boolean {
  return timer.state === 'running' && timerRemainingMs(timer, now) <= 0;
}

/** A fresh idle timer with the given duration (default 5 min). */
export function defaultTimer(durationMs = 300000): TimerState {
  return { durationMs, endsAt: null, state: 'idle', remainingMs: durationMs };
}

/** Short, URL-safe id for shapes/boards/assets. Collision-resistant enough for client-side use. */
export function newId(prefix = 's'): string {
  const g: any = (globalThis as any).crypto;
  if (g && typeof g.randomUUID === 'function') return `${prefix}_${g.randomUUID()}`;
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}
