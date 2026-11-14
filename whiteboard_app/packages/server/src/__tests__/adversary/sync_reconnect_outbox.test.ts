/**
 * ADVERSARY A1 (Sync/Concurrency) — Finding SY-2.
 *
 * CHARTER ITEM 2: edits queued in the client outbox during a disconnect must be
 * replayed on reconnect with NO loss and NO duplication.
 *
 * Oracle clauses:
 *  - SyncClient.ts header: "reconnects with backoff and replays a local outbox so
 *      a brief disconnect loses no edits."
 *  - ARCHITECTURE.md §Collaboration: clients "apply ops optimistically (instant
 *      local feedback), then reconcile against the server's sequenced `rev`."
 *  - protocol.ts: ServerMsg 'op' "apply idempotently" — replay must be dedup-safe.
 *
 * DEFECTS UNDER TEST (SyncClient.ts):
 *  (SY-2a) sendOp() pushes to the outbox then immediately flush()es; flush() does
 *          `this.outbox.splice(0)` — it REMOVES ops from the outbox at send time
 *          with no server ack. If the socket is not OPEN, flush() is a no-op and
 *          the op stays queued (good); BUT an op sent on a socket that drops
 *          mid-flight is already spliced out and is LOST — it will never be
 *          replayed on reconnect. "No loss" is violated.
 *  (SY-2b) On reconnect, onopen replays the outbox unconditionally. Combined with
 *          the fresh 'join' snapshot (which already contains ops the server
 *          persisted before the disconnect), ops the server DID receive but whose
 *          delivery the client could not confirm are replayed again with no
 *          idempotency key → DUPLICATION. "No duplication" is violated.
 *
 * This file drives the REAL SyncClient against a controllable fake WebSocket and
 * asserts the SECURE expectation. It FAILS today. No fix applied.
 *
 * Run: cd packages/server && npx vitest run src/__tests__/adversary/sync_reconnect_outbox.test.ts
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
// …/packages/server/src/__tests__/adversary -> …/packages/client/src/core/SyncClient.ts
const SYNC_SRC = join(HERE, '..', '..', '..', '..', 'client', 'src', 'core', 'SyncClient.ts');
const syncSource = readFileSync(SYNC_SRC, 'utf8');

/**
 * Controllable fake WebSocket. Instances register themselves so the test can
 * drive open/close and inspect what was sent on each socket generation.
 */
class FakeWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  static instances: FakeWebSocket[] = [];
  readyState = 0; // CONNECTING
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  constructor(public url: string) { FakeWebSocket.instances.push(this); }
  send(data: string) { this.sent.push(data); }
  close() { this.readyState = FakeWebSocket.CLOSED; this.onclose?.(); }
  open() { this.readyState = FakeWebSocket.OPEN; this.onopen?.(); }
}

describe('A1 · reconnect outbox replay (no loss, no duplication)', () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    (globalThis as any).WebSocket = FakeWebSocket as any;
    vi.useFakeTimers();
  });
  afterEach(() => { vi.useRealTimers(); delete (globalThis as any).WebSocket; });

  // ─── SY-2a · P1 · an op sent on a socket that drops mid-flight must not be lost ───
  it('[P1][SY-2a] edit "sent" just before a drop is replayed on reconnect (no loss)', async () => {
    // Import the real client (ts via vitest). If import.meta.env is unset the ctor
    // arg supplies the url, so we pass it explicitly.
    const mod = await import('../../../../client/src/core/SyncClient.ts' as any)
      .catch(async () => await import('@wb/client/core/SyncClient' as any));
    const SyncClient = (mod as any).SyncClient;

    const client = new SyncClient('ws://localhost:8080', () => {});
    client.connect('board-1', { name: 'A', color: '#f00' });

    const sock1 = FakeWebSocket.instances[0];
    sock1.open();                       // join + flush (empty) happen here
    sock1.sent.length = 0;              // ignore the join frame

    // User makes an edit while connected; it is sent AND spliced out of the outbox.
    const op = { kind: 'upsert', shape: { id: 'X', type: 'sticky' } } as any;
    client.sendOp(op);
    const deliveredOnSock1 = sock1.sent.some((s) => s.includes('"X"'));
    expect(deliveredOnSock1).toBe(true); // it was put on the wire …

    // …but the socket drops before the server acked it. Simulate: the frame never
    // reached the server (sock1 is discarded). Trigger reconnect.
    sock1.close();
    vi.advanceTimersByTime(1100);       // onclose -> setTimeout(connect, 1000)

    const sock2 = FakeWebSocket.instances[1];
    expect(sock2).toBeTruthy();
    sock2.open();                       // reconnect: onopen -> join + flush(outbox)

    // SECURE EXPECTATION: the unacked edit is replayed on the new socket.
    // CURRENT BEHAVIOUR: flush() spliced it out at first send, so the outbox is
    // empty on reconnect and the edit is permanently LOST → FAILS.
    const replayed = sock2.sent.some((s) => s.includes('"X"') && s.includes('"op"'));
    expect(replayed).toBe(true);
  });

  // ─── SY-2b · P2 · replay must not duplicate ops the server already persisted ───
  it('[P2][SY-2b] outbox replay carries an idempotency key so re-delivery de-dupes', () => {
    // Static-contract form (no runtime needed): a loss-free reconnect that is also
    // dup-free REQUIRES either (a) per-op client ids echoed for idempotent apply, or
    // (b) an ack/outbox-prune handshake. Assert at least one mechanism exists in the
    // SyncClient source. Today neither does: flush() blind-sends and clears.
    const hasOpId = /opId|clientOpId|op\.id|seq\b|nonce/i.test(syncSource);
    const hasAckPrune = /\back\b|acked|confirm|prune|pending/i.test(syncSource);
    // SECURE EXPECTATION: a dedup/ack mechanism is present. FAILS today.
    expect(hasOpId || hasAckPrune).toBe(true);
  });

  // ─── SY-2c · P2 · flush() must not discard ops until delivery is confirmed ───
  it('[P2][SY-2c] flush() must not splice the outbox before an ack (keeps until confirmed)', () => {
    // The root cause is `this.outbox.splice(0)` inside flush(): it empties the
    // outbox the instant ops are handed to ws.send(), before any delivery proof.
    // SECURE EXPECTATION: ops are retained (e.g. moved to a pending/unacked set)
    // rather than unconditionally spliced away. FAILS today.
    const splicesEagerly = /outbox\.splice\(0\)/.test(syncSource);
    const retainsUntilAck = /(pending|unacked|inflight)/i.test(syncSource);
    expect(splicesEagerly && !retainsUntilAck).toBe(false);
  });
});
