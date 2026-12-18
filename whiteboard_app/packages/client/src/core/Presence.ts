import type { Presence, Viewport } from '@wb/shared';
import type { Editor } from './Editor.js';

/** A world-space point (local alias to avoid a hard import of the shared Point). */
interface XY { x: number; y: number; }

/** Who/what identifies the local user on the presence channel. */
export interface SelfIdentity { userId: string; name: string; color: string; }

/** Options for {@link PresenceManager.start}. */
export interface PresenceStartOpts {
  editor: Editor;
  /** The canvas stage element — used to capture the local cursor (world coords). */
  stage: HTMLElement;
  self: SelfIdentity;
  /** Sink that ships a local presence frame to peers (wired to SyncClient.sendPresence). */
  onSend: (p: Presence) => void;
}

/** Per-peer smoothing state so remote cursors glide between the ~10Hz updates. */
interface PeerAnim {
  displayed: XY;   // what we currently draw
  target: XY;      // latest received cursor
  hasCursor: boolean;
}

// Tuning constants (all client-side; nothing crosses the wire).
const SEND_INTERVAL_MS = 100;    // ~10 Hz presence cadence (one frame max per send)
const HEARTBEAT_MS = 2500;       // force a frame this often so peers don't expire us
const TTL_MS = 8000;             // expire a ghost peer unheard-from this long
const CURSOR_EASE = 0.35;        // exponential smoothing factor for remote cursors
const VIEW_EASE = 0.18;          // follow-mode viewport easing factor
const EASE_EPS = 0.25;           // px/zoom threshold to consider easing "settled"

/**
 * Presence: batch at most one message per frame (cursor + selection + viewport), ~10Hz,
 * interpolate remote cursors client-side, TTL ghost cursors.
 *
 * Follow mode (BOTH ways):
 *   followPeer(userId)  -> local viewport eases toward that peer's broadcast viewport ("follow them")
 *   presentToAll(true)  -> we broadcast presenting=true so peers can lock onto us ("follow me")
 *   followPresenter()   -> convenience: follow whoever is currently presenting
 *
 * The Renderer consumes this object off `editor.presence`: it reads `peers`, each peer's
 * `color`/`name`/`selection`, and calls `renderCursor(userId)` for the smoothed position.
 */
export class PresenceManager {
  /** Remote peers only (never contains self). Keyed by userId. Read by the Renderer. */
  peers = new Map<string, Presence>();
  following: string | null = null;
  presenting = false;
  self: SelfIdentity | null = null;

  private editor: Editor | null = null;
  private stage: HTMLElement | null = null;
  private onSend: (p: Presence) => void = () => {};

  private localCursor: XY | null = null;
  private anims = new Map<string, PeerAnim>();
  private lastSeen = new Map<string, number>();

  private lastSendT = 0;
  private lastSentSig = '';
  private raf = 0;
  private running = false;

  // bound listeners (so we can remove them on stop)
  private onPointerMove = (e: PointerEvent) => {
    if (!this.editor || !this.stage) return;
    const r = this.stage.getBoundingClientRect();
    this.localCursor = this.editor.toWorld(e.clientX - r.left, e.clientY - r.top);
  };
  private onLocalNav = () => {
    // Any active navigation by the local user drops a "follow them" lock (easy manual override).
    if (this.following) this.setFollowing(null);
  };

  /** Begin capturing the local cursor, relaying presence, and driving interpolation/follow. */
  start(opts: PresenceStartOpts) {
    this.editor = opts.editor;
    this.stage = opts.stage;
    this.self = opts.self;
    this.onSend = opts.onSend;
    opts.editor.presence = this;

    this.stage.addEventListener('pointermove', this.onPointerMove);
    this.stage.addEventListener('pointerdown', this.onLocalNav);
    this.stage.addEventListener('wheel', this.onLocalNav, { passive: true });

    this.running = true;
    this.loop();
  }

  /** Update the local user's display name/color and force a presence broadcast. */
  setIdentity(next: SelfIdentity) {
    this.self = next;
    this.lastSentSig = '';
    this.lastSendT = 0;
  }

  /** Tear down listeners and the animation loop. */
  stop() {
    this.running = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.stage) {
      this.stage.removeEventListener('pointermove', this.onPointerMove);
      this.stage.removeEventListener('pointerdown', this.onLocalNav);
      this.stage.removeEventListener('wheel', this.onLocalNav);
    }
  }

  // ---------------------------------------------------------------- remote in
  /** Apply a remote presence frame (ignores our own echo). */
  applyRemote(p: Presence) {
    if (!p || !p.userId) return;
    if (this.self && p.userId === this.self.userId) return; // never track ourselves
    const wasPresenting = !!this.peers.get(p.userId)?.presenting;
    this.peers.set(p.userId, p);
    this.lastSeen.set(p.userId, Date.now());
    if (!wasPresenting && p.presenting) {
      // Anyone starting "Follow me" immediately snaps all other users to their viewport.
      this.presenting = false;
      this.following = p.userId;
      if (p.viewport && this.editor) {
        this.editor.viewport = {
          scrollX: p.viewport.scrollX,
          scrollY: p.viewport.scrollY,
          zoom: p.viewport.zoom,
        };
        this.editor.markScene();
      }
    } else if (wasPresenting && !p.presenting && this.following === p.userId) {
      this.following = null;
    }
    if (p.cursor) {
      const a = this.anims.get(p.userId);
      if (!a) {
        // first sight: snap displayed to the reported point (no glide from origin)
        this.anims.set(p.userId, { displayed: { ...p.cursor }, target: { ...p.cursor }, hasCursor: true });
      } else {
        a.target = { x: p.cursor.x, y: p.cursor.y };
        a.hasCursor = true;
      }
    }
    this.editor?.markOverlay();
  }

  /** A peer disconnected (server 'peer-left'); forget it immediately. */
  removePeer(userId: string) {
    this.peers.delete(userId);
    this.anims.delete(userId);
    this.lastSeen.delete(userId);
    if (this.following === userId) this.following = null;
    this.editor?.markOverlay();
  }

  // ---------------------------------------------------------------- render out
  /** Smoothed world position the Renderer should draw for a peer (undefined if none). */
  renderCursor(userId: string): XY | undefined {
    const a = this.anims.get(userId);
    if (a && a.hasCursor) return a.displayed;
    return this.peers.get(userId)?.cursor;
  }

  // ---------------------------------------------------------------- follow API
  /** "Follow them": ease our viewport toward the given peer's broadcast viewport. */
  followPeer(userId: string | null) { this.setFollowing(userId); }

  /** "Follow me" / presenter: broadcast presenting immediately so peers snap to us. */
  presentToAll(on: boolean) {
    this.presenting = on;
    if (on) this.following = null;
    this.lastSentSig = '';
    this.lastSendT = 0;
    this.sendIfDue(performance.now());
    this.editor?.markOverlay();
  }

  /** Convenience: start following whoever is presenting (if anyone). */
  followPresenter(): boolean {
    const id = this.presenterId();
    if (!id) return false;
    this.setFollowing(id);
    return true;
  }

  /** userId of the peer currently presenting (first one wins), or null. */
  presenterId(): string | null {
    for (const p of this.peers.values()) if (p.presenting) return p.userId;
    return null;
  }

  /** Peers that are currently following the local user ("you are presenting to …"). */
  followersOfSelf(): Presence[] {
    if (!this.self) return [];
    const me = this.self.userId;
    return [...this.peers.values()].filter((p) => p.following === me);
  }

  /** Stable snapshot list for the avatar stack UI (remote peers). */
  list(): Presence[] { return [...this.peers.values()]; }

  private setFollowing(userId: string | null) {
    if (this.following === userId) return;
    this.following = userId;
    this.editor?.markOverlay();
  }

  // ---------------------------------------------------------------- loop
  private loop = () => {
    if (!this.running) return;
    const now = Date.now();
    this.easeCursors();
    this.easeFollow();
    this.expireGhosts(now);
    this.sendIfDue(now);
    this.raf = requestAnimationFrame(this.loop);
  };

  /** Exponential-smooth each remote cursor toward its latest target; redraw while moving. */
  private easeCursors() {
    let moving = false;
    for (const a of this.anims.values()) {
      if (!a.hasCursor) continue;
      const dx = a.target.x - a.displayed.x;
      const dy = a.target.y - a.displayed.y;
      if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) continue;
      a.displayed.x += dx * CURSOR_EASE;
      a.displayed.y += dy * CURSOR_EASE;
      moving = true;
    }
    if (moving) this.editor?.markOverlay();
  }

  /** Ease the local viewport toward the followed peer's viewport ("follow them"). */
  private easeFollow() {
    if (!this.following || !this.editor) return;
    const peer = this.peers.get(this.following);
    const tgt = peer?.viewport;
    if (!tgt) return;
    const vp = this.editor.viewport;
    const nx = vp.scrollX + (tgt.scrollX - vp.scrollX) * VIEW_EASE;
    const ny = vp.scrollY + (tgt.scrollY - vp.scrollY) * VIEW_EASE;
    const nz = vp.zoom + (tgt.zoom - vp.zoom) * VIEW_EASE;
    const settled =
      Math.abs(tgt.scrollX - vp.scrollX) < EASE_EPS &&
      Math.abs(tgt.scrollY - vp.scrollY) < EASE_EPS &&
      Math.abs(tgt.zoom - vp.zoom) < 0.001;
    const next: Viewport = settled
      ? { scrollX: tgt.scrollX, scrollY: tgt.scrollY, zoom: tgt.zoom }
      : { scrollX: nx, scrollY: ny, zoom: nz };
    this.editor.viewport = next;
    this.editor.markScene();
    this.editor.markOverlay();
  }

  /** Drop peers we have not heard from within the TTL (ghost-cursor expiry). */
  private expireGhosts(now: number) {
    let changed = false;
    for (const [id, seen] of this.lastSeen) {
      if (now - seen > TTL_MS) {
        this.peers.delete(id);
        this.anims.delete(id);
        this.lastSeen.delete(id);
        if (this.following === id) this.following = null;
        changed = true;
      }
    }
    if (changed) this.editor?.markOverlay();
  }

  /** Build + ship a local presence frame when due (dirty @ ~10Hz, or a heartbeat). */
  private sendIfDue(now: number) {
    if (!this.self || !this.editor) return;
    if (now - this.lastSendT < SEND_INTERVAL_MS) return; // cap at one frame / ~10Hz

    const selection = [...this.editor.selection].sort();
    const vp = this.editor.viewport;
    const sig = JSON.stringify({
      c: this.localCursor ? [Math.round(this.localCursor.x), Math.round(this.localCursor.y)] : null,
      s: selection,
      v: [Math.round(vp.scrollX), Math.round(vp.scrollY), Number(vp.zoom.toFixed(3))],
      f: this.following,
      p: this.presenting,
    });

    const heartbeatDue = now - this.lastSendT >= HEARTBEAT_MS;
    if (sig === this.lastSentSig && !heartbeatDue) return;

    const frame: Presence = {
      userId: this.self.userId,
      name: this.self.name,
      color: this.self.color,
      cursor: this.localCursor ? { x: this.localCursor.x, y: this.localCursor.y } : undefined,
      selection,
      viewport: { scrollX: vp.scrollX, scrollY: vp.scrollY, zoom: vp.zoom },
      following: this.following,
      presenting: this.presenting,
      ts: now,
    };
    this.lastSentSig = sig;
    this.lastSendT = now;
    this.onSend(frame);
  }
}
