import type { Shape, Presence, TimerState, Viewport } from './types.js';

/**
 * Persisted document ops — per-shape last-writer-wins, server-sequenced by `rev`.
 *
 * `baseRev` (optional): the revision the client's edit was computed against. The server
 * drops a write whose `baseRev` is older than the shape's current rev (stale-rev drop, LWW).
 * `opId` (optional): a client-minted idempotency key. The server records the rev it assigned
 * to each `opId`; a redelivery of the same `opId` is a no-op that returns the original rev,
 * so outbox replay after a reconnect never double-applies.
 */
export type DocOp =
  | { kind: 'upsert'; shape: Shape; rev?: number; baseRev?: number; opId?: string }
  | { kind: 'delete'; id: string; rev?: number; baseRev?: number; opId?: string }
  | { kind: 'timer'; timer: TimerState; rev?: number; baseRev?: number; opId?: string }
  | { kind: 'reorder'; order: string[]; rev?: number; baseRev?: number; opId?: string } // z-order
  | { kind: 'rename'; name: string; rev?: number; baseRev?: number; opId?: string }
  | { kind: 'background'; background: string; rev?: number; baseRev?: number; opId?: string }
  | { kind: 'replace'; name?: string; background?: string; shapes: Shape[]; rev?: number; baseRev?: number; opId?: string };

/** Client -> server */
export type ClientMsg =
  | { t: 'join'; boardId: string; user: { name: string; color: string; userId?: string } }
  | { t: 'op'; op: DocOp }
  | { t: 'presence'; presence: Presence }   // ephemeral channel — never persisted
  | { t: 'pull'; sinceRev: number };

/** Server -> client */
export type ServerMsg =
  | { t: 'snapshot'; name?: string; background?: string; ownerId?: string | null; ownerName?: string | null; shapes: Shape[]; timer: TimerState; rev: number; viewport?: Viewport }
  | { t: 'op'; op: DocOp; rev: number }     // apply idempotently; drop stale revs
  | { t: 'ack'; opId: string; rev: number } // outbox-prune handshake: op durably applied at rev
  | { t: 'presence'; presence: Presence }
  | { t: 'peer-left'; userId: string };

/** Either direction — useful for a single WebSocket message handler / validator. */
export type WireMsg = ClientMsg | ServerMsg;
