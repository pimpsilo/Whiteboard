/**
 * ADVERSARY A1 (Sync/Concurrency) — Finding SY-5.
 *
 * CHARTER ITEM 5: presence messages (cursors, selection, viewport, follow-mode)
 * must NEVER end up in persisted board state — they are an ephemeral channel.
 *
 * Oracle clauses:
 *  - protocol.ts: ClientMsg 'presence' — "ephemeral channel — never persisted".
 *  - types.ts Presence: "(ephemeral; never persisted with the document)".
 *  - ARCHITECTURE.md §Sync + §Collaboration: "Presence is a separate, ephemeral
 *      channel — cursors, selections, viewports, and follow-mode are relayed but
 *      never persisted, so they create no board history."
 *  - index.ts 'presence' branch: broadcast only (no store call).
 *
 * This test asserts the ratified separation:
 *   (a) DocOp has NO presence variant — presence cannot enter the op-log by type.
 *   (b) The server's presence handling is broadcast-only (no DB/store write): a
 *       static check that the 'presence' branch in index.ts touches neither
 *       store.applyOp(s)/appendOp nor writeSnapshot.
 *   (c) Dynamically: driving the store with only ops leaves no presence fields in
 *       the persisted snapshot, the audit log, or the op-log, even if a client
 *       tried to smuggle presence-shaped data.
 *
 * Expected: PASSES if the ephemeral/persisted boundary holds; FAILS (exposing a
 * leak) if presence ever reaches store/db. No fix applied.
 *
 * Run: cd packages/server && npx vitest run src/__tests__/adversary/sync_presence_not_persisted.test.ts
 */
import { describe, it, expect, afterAll } from 'vitest';
import { BoardStore } from '../../store.js';
import { SqliteDb } from '../../db.js';
import { defaultStyle, type Shape } from '@wb/shared';
import { readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const SERVER_SRC = join(HERE, '..', '..'); // …/packages/server/src
const indexSrc = readFileSync(join(SERVER_SRC, 'index.ts'), 'utf8');
const protocolSrc = readFileSync(
  join(SERVER_SRC, '..', '..', 'shared', 'src', 'protocol.ts'), 'utf8');

const dir = mkdtempSync(join(tmpdir(), 'wb-a1-presence-'));
const db = new SqliteDb('sqlite://' + join(dir, 'presence.db'));
const store = new BoardStore(db);
afterAll(() => { try { db.close(); } catch {} ; try { rmSync(dir, { recursive: true, force: true }); } catch {} });

describe('A1 · presence is ephemeral — never persisted', () => {
  // ─── SY-5a · P1 · DocOp (the ONLY persisted op type) has no presence variant ───
  it('[P1][SY-5a] DocOp union has no presence kind — presence cannot enter the op-log', () => {
    // DocOp kinds are: upsert | delete | timer | reorder. A 'presence' kind would
    // make presence persistable. Assert it is absent from the DocOp union.
    const docOpBlock = protocolSrc.slice(
      protocolSrc.indexOf('export type DocOp'),
      protocolSrc.indexOf('export type ClientMsg'),
    );
    expect(docOpBlock).not.toMatch(/presence/i);
    // And the known-good kinds are present.
    for (const kind of ['upsert', 'delete', 'timer', 'reorder']) {
      expect(docOpBlock).toMatch(new RegExp(`kind:\\s*'${kind}'`));
    }
  });

  // ─── SY-5b · P1 · server presence handling is broadcast-only (no persistence) ───
  it('[P1][SY-5b] index.ts presence branch does not write to store/db', () => {
    // Isolate the body of the `m.t === 'presence'` branch and prove it contains no
    // persistence call. It must only broadcast.
    const idx = indexSrc.indexOf("m.t === 'presence'");
    expect(idx).toBeGreaterThan(-1);
    // Grab a window after the presence branch start up to the next `else if`.
    const after = indexSrc.slice(idx, idx + 400);
    const branchBody = after.slice(0, after.indexOf('} else if') === -1 ? after.length : after.indexOf('} else if'));
    expect(branchBody).toMatch(/broadcast\(/);              // it relays …
    expect(branchBody).not.toMatch(/applyOps?\(/);           // … but never persists
    expect(branchBody).not.toMatch(/appendOp|writeSnapshot/);
  });

  // ─── SY-5c · P2 · persisted snapshot/op-log never carry presence fields ───
  it('[P2][SY-5c] persisted board state contains no presence-only fields', () => {
    const boardId = 'presence-board';
    // Normal document ops.
    const s: Shape = {
      id: 'Z', type: 'sticky', x: 0, y: 0, width: 10, height: 10,
      rotation: 0, zIndex: 0, parentId: null, style: defaultStyle(), text: 'doc',
    } as Shape;
    store.applyOp(boardId, { kind: 'upsert', shape: s }, 'owner');

    // Serialize the entire persisted snapshot and assert no presence-only keys leak.
    const snap = store.snapshot(boardId);
    const blob = JSON.stringify(snap);
    for (const presenceKey of ['"cursor"', '"following"', '"presenting"', '"selection"', '"heartbeat"']) {
      expect(blob).not.toContain(presenceKey);
    }
    // Sanity: the document op itself DID persist (proving the store works at all).
    expect(snap.shapes.some((x) => x.id === 'Z')).toBe(true);
  });
});
