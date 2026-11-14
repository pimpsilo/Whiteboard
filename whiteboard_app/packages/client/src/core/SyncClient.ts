import type { ClientMsg, ServerMsg, DocOp, Presence } from '@wb/shared';

/** Mint a short, collision-resistant client op id (idempotency key for loss-free/dup-free replay). */
function newOpId(): string {
  const g: any = (globalThis as any).crypto;
  if (g && typeof g.randomUUID === 'function') return 'op_' + g.randomUUID();
  return 'op_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

/**
 * WebSocket client. Connects to the on-host server (VITE_WB_WS_URL only — no other host).
 *
 * Reliability contract (SYNC-RECONNECT / SYNC-IDEMPOTENCY / OUTBOX-DURABILITY):
 *  - Every op carries a client-minted `opId` (idempotency key) and the client's current `baseRev`.
 *  - Ops are held in a `pending` (unacked) map until the server sends `{t:'ack', opId, rev}`. They
 *    are NOT discarded at send time — a socket that drops mid-flight leaves the op in `pending`, so
 *    it is re-sent on reconnect (NO LOSS).
 *  - The server keys idempotency off `opId`: a replayed op that already landed is a no-op that acks
 *    the original rev (NO DUPLICATION).
 *  - On reconnect the client re-`join`s, `pull`s everything since its last applied `rev`, then
 *    re-sends every still-pending op. Reconnect uses exponential backoff.
 *  - Server ops are applied idempotently; stale revs are ignored.
 */
function defaultWsUrl(): string {
  const env = (import.meta as any).env?.VITE_WB_WS_URL as string | undefined;
  if (env) return env;
  if (typeof window !== 'undefined' && window.location) {
    if (window.location.port === '5173') return `ws://${window.location.hostname}:8080`;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }
  return 'ws://localhost:8080';
}

export class SyncClient {
  private ws?: WebSocket;
  /** Unacked ops, keyed by opId. Retained until an ack proves durable apply (no eager discard). */
  private pending = new Map<string, DocOp>();
  private rev = 0;
  private boardId?: string;
  private user?: { name: string; color: string; userId?: string };
  private backoffMs = 500;
  private readonly maxBackoffMs = 15000;
  private closed = false;

  constructor(private url = defaultWsUrl(),
              private onServer: (m: ServerMsg) => void = () => {}) {}

  connect(boardId: string, user: { name: string; color: string; userId?: string }) {
    this.boardId = boardId; this.user = user; this.closed = false;
    this.ws = new WebSocket(this.url);
    this.ws.onopen = () => {
      this.backoffMs = 500;                       // reset backoff on a healthy connection
      this.send({ t: 'join', boardId, user });
      this.send({ t: 'pull', sinceRev: this.rev }); // catch up on anything missed while away
      this.resendPending();                        // replay unacked ops (no loss)
    };
    this.ws.onmessage = (ev) => {
      let m: ServerMsg;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.t === 'ack') { this.pending.delete(m.opId); if (m.rev > this.rev) this.rev = m.rev; return; }
      if ('rev' in m && typeof (m as any).rev === 'number') {
        // Apply idempotently; never rewind our high-water rev on a stale/out-of-order frame.
        if ((m as any).rev > this.rev) this.rev = (m as any).rev;
      }
      this.onServer(m);
    };
    this.ws.onclose = () => {
      if (this.closed) return;
      const delay = this.backoffMs;
      this.backoffMs = Math.min(this.backoffMs * 2, this.maxBackoffMs); // exponential backoff
      setTimeout(() => { if (!this.closed && this.boardId && this.user) this.connect(this.boardId, this.user); }, delay);
    };
  }

  /** Stop reconnecting and close the socket. */
  disconnect() { this.closed = true; try { this.ws?.close(); } catch { /* ignore */ } }

  /**
   * Queue an op for durable delivery. The op is stamped with an idempotency key and the client's
   * base revision, held in `pending` until acked, and sent if the socket is open. It is retained
   * (NOT spliced away) so a mid-flight drop replays it on reconnect.
   */
  sendOp(op: DocOp) {
    const opId = op.opId ?? newOpId();
    const stamped: DocOp = { ...op, opId, baseRev: op.baseRev ?? this.rev };
    this.pending.set(opId, stamped);
    if (this.ws?.readyState === WebSocket.OPEN) this.send({ t: 'op', op: stamped });
  }

  sendPresence(p: Presence) { this.send({ t: 'presence', presence: p }); }

  /** Re-send every still-unacked op (called on reconnect). Dedup is guaranteed by the opId. */
  private resendPending() {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    for (const op of this.pending.values()) this.send({ t: 'op', op });
  }

  private send(m: ClientMsg) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }
}
