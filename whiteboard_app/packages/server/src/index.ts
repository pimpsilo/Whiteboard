import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import type { ClientMsg, ServerMsg } from '@wb/shared';
import { BoardStore, AuthzError } from './store.js';
import { seedBoard } from './seed.js';
import { createAssetStore } from './assets.js';
import { installEgressGuard } from './egress.js';
import { resolvePrincipal } from './auth.js';

// B8: enforce the zero-third-party-egress invariant at RUNTIME (not only in CI/e2e). Fails closed
// on any outbound dial to a host outside WB_ALLOWED_EGRESS. Install before any connection is made.
const egressAllow = installEgressGuard();

const PORT = Number(process.env.WB_PORT ?? 8080);
const store = new BoardStore();
const assets = createAssetStore();

/** Streaming upload cap — enforced WHILE reading so a large/slow body can't exhaust memory first. */
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB (mirrors assets.ts store-layer cap)

// B8b: principal resolution lives in the pluggable auth module (`auth.ts`). It reads the trusted
// on-host SSO reverse-proxy header (x-wb-principal) with a documented dev fallback, and is the
// single seam for swapping in SAML/OIDC. `resolvePrincipal` is behaviour-identical to the former
// inline `principalFromHeaders` for the default (SSO-not-enforced) case; sync/ACL logic is unchanged.

/* ---------------- HTTP: asset upload/download (on-host) ----------------
 * POST /assets/:boardId/:assetId   (body = raw image bytes, Content-Type set) -> store
 * GET  /assets/:boardId/:assetId                                               -> serve
 * All local; CORS limited to same-origin / on-host client.
 */
const http = createServer(async (req: IncomingMessage, res: ServerResponse) => {
  const origin = req.headers.origin;
  if (origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
  const m = /^\/assets\/([^/]+)\/([^/]+)$/.exec(req.url ?? '');
  if (!m) { res.writeHead(404).end('not found'); return; }
  const [, boardId, assetId] = m;
  try {
    if (req.method === 'PUT' || req.method === 'POST') {
      // ── AZ-3: authorize the upload against the board ACL BEFORE accepting bytes. ──
      const principal = resolvePrincipal(req);
      if (!store.canWrite(boardId, principal)) { res.writeHead(403).end('forbidden'); return; }

      // ── AS-4: enforce the size cap WHILE streaming (Content-Length pre-check + running total). ──
      const declaredLen = Number(req.headers['content-length'] ?? 0);
      if (declaredLen && declaredLen > MAX_UPLOAD_BYTES) { res.writeHead(413).end('payload too large'); return; }
      const chunks: Buffer[] = [];
      let received = 0;
      for await (const c of req) {
        received += (c as Buffer).length;
        if (received > MAX_UPLOAD_BYTES) { res.writeHead(413).end('payload too large'); req.destroy(); return; }
        chunks.push(c as Buffer);
      }
      await assets.put(boardId, assetId, Buffer.concat(chunks), req.headers['content-type'] ?? 'application/octet-stream');
      store.audit(boardId, principal, `asset.put:${assetId}`); // AU-3: principal + assetId provenance
      res.writeHead(201).end('ok');
    } else if (req.method === 'GET') {
      const a = await assets.get(boardId, assetId);
      if (!a) { res.writeHead(404).end('not found'); return; }
      // ── AS-1b / AS-3: serve assets as inert, non-sniffable downloads. SVG especially must never
      // execute top-level, so force attachment disposition + nosniff + a locked-down CSP. ──
      res.writeHead(200, {
        'Content-Type': a.contentType,
        'Cache-Control': 'private, max-age=31536000',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `attachment; filename="${assetId}"`,
        'Content-Security-Policy': "default-src 'none'; sandbox",
      });
      res.end(a.bytes);
    } else res.writeHead(405).end('method not allowed');
  } catch (e) {
    if (e instanceof AuthzError) { res.writeHead(403).end('forbidden'); return; }
    res.writeHead(400).end(String((e as Error).message));
  }
});

/* ---------------- WebSocket: realtime sync on the same port ---------------- */
const wss = new WebSocketServer({ server: http });
const rooms = new Map<string, Set<WebSocket>>();
const metaByWs = new WeakMap<WebSocket, { boardId: string; userId: string; principal: string }>();

function broadcast(boardId: string, msg: ServerMsg, except?: WebSocket) {
  const data = JSON.stringify(msg);
  for (const ws of rooms.get(boardId) ?? []) if (ws !== except && ws.readyState === ws.OPEN) ws.send(data);
}

wss.on('connection', (ws, req) => {
  // Resolve the authenticated principal once per connection (SSO proxy header on the upgrade req).
  const principal = resolvePrincipal(req);
  ws.on('message', (buf) => {
    let m: ClientMsg;
    try { m = JSON.parse(String(buf)); } catch { return; }
    if (m.t === 'join') {
      const userId = m.user.userId || crypto.randomUUID();
      metaByWs.set(ws, { boardId: m.boardId, userId, principal });
      (rooms.get(m.boardId) ?? rooms.set(m.boardId, new Set()).get(m.boardId)!).add(ws);
      // B8a: per-board ACL roles. An UNCLAIMED board (0 ACL rows) has no owner yet — the first
      // joiner becomes its 'owner' (MVP room-membership backstop, Checkpoint 1 D2). A board that
      // already has ACL rows is left as-is on join: joining alone no longer grants a role: an
      // owner must explicitly grant() a role to a new principal.
      const seed = m.boardId === 'demo' ? seedBoard() : undefined;
      store.setOwnerIfUnset(m.boardId, userId, m.user.name);
      const snap = store.snapshot(m.boardId, seed);
      if (store.isUnclaimed(m.boardId)) store.grant(m.boardId, principal, 'owner');
      ws.send(JSON.stringify({ t: 'snapshot', ...snap } satisfies ServerMsg));
      return;
    }
    const info = metaByWs.get(ws); if (!info) return;
    if (m.t === 'op') {
      if (m.op.kind === 'replace') {
        const ownerId = store.getOwnerId(info.boardId);
        if (ownerId && info.userId !== ownerId) return; // Only Board Owner may import/replace board
      }
      // Authorize the mutation (room membership + per-board ACL) before applying. applyOps persists
      // every op (primary + any server-side cascade deletes — Decision #1) BEFORE we broadcast. We
      // relay each applied op with its server-assigned rev so live peers converge on the cascade too;
      // reconnecting peers pick the same ops up via pull(sinceRev). An ack lets the sender prune its
      // outbox only after durable apply (loss-free, dup-free reconnect).
      try {
        const applied = store.applyOps(info.boardId, m.op, info.principal);
        if (m.op.opId != null) {
          const rev = applied.length ? applied[0].rev : store.snapshot(info.boardId).rev;
          ws.send(JSON.stringify({ t: 'ack', opId: m.op.opId, rev } satisfies ServerMsg));
        }
        for (const { op, rev } of applied) broadcast(info.boardId, { t: 'op', op, rev });
      } catch (e) {
        if (!(e instanceof AuthzError)) throw e;
        // Silently refuse unauthorized mutation (do not leak board existence); drop the op.
      }
    } else if (m.t === 'presence') {
      broadcast(info.boardId, { t: 'presence', presence: { ...m.presence, userId: info.userId } }, ws);
    } else if (m.t === 'pull') {
      // Reconnect/late-join: if the client's baseline predates compaction, pullSince returns a full
      // re-snapshot (synthetic upserts of head); otherwise just the delta. Either way the client
      // converges with no gap (PULL-AFTER-COMPACTION).
      const { ops } = store.pullSince(info.boardId, m.sinceRev);
      for (const { op, rev } of ops)
        ws.send(JSON.stringify({ t: 'op', op, rev } satisfies ServerMsg));
    }
  });
  ws.on('close', () => {
    const info = metaByWs.get(ws); if (!info) return;
    rooms.get(info.boardId)?.delete(ws);
    broadcast(info.boardId, { t: 'peer-left', userId: info.userId });
  });
});

http.listen(PORT, () =>
  console.log(
    `[whiteboard] sync+assets on http://localhost:${PORT} (on-host, no external egress). ` +
      `egress allow-list: ${[...egressAllow].join(',')}`,
  ),
);
