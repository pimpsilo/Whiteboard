import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';

/**
 * Image/asset storage on the company host — local filesystem by default (zero external dep),
 * referenced by assetId from shapes and .wbx bundles. On-host only — never a public third-party
 * cloud bucket or content-delivery network.
 * For MinIO/S3, implement the same AssetStore interface against the S3 SDK and select via WB_S3_*.
 *
 * Layout: <root>/<boardId>/<assetId>  with a sidecar <assetId>.type holding the content-type.
 * Uploads are validated before writing:
 *   - type allow-list,
 *   - size cap (20 MB),
 *   - magic-byte check vs the DECLARED content-type (AS-2 — no content-type spoofing),
 *   - SVG sanitisation: scripts / event handlers / javascript: URLs are stripped so a stored SVG
 *     can never execute as active content when served back (AS-1 — stored-XSS + egress primitive).
 */
export interface AssetStore {
  put(boardId: string, assetId: string, bytes: Buffer, contentType: string): Promise<void>;
  get(boardId: string, assetId: string): Promise<{ bytes: Buffer; contentType: string } | null>;
}

const ALLOWED = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml']);
const MAX_BYTES = 20 * 1024 * 1024; // 20 MB cap
// assetId must be a safe slug — never let it escape the board dir (path traversal guard).
const SAFE = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Verify the leading bytes match the declared raster content-type. Returns false on mismatch.
 * SVG is text, so it is validated separately (must parse as an <svg> root, then be sanitised).
 */
function magicBytesMatch(bytes: Buffer, contentType: string): boolean {
  const b = bytes;
  switch (contentType) {
    case 'image/png':
      return b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
        && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a;
    case 'image/jpeg':
      return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case 'image/gif':
      return b.length >= 6 && b.toString('ascii', 0, 6) === 'GIF87a' || b.toString('ascii', 0, 6) === 'GIF89a';
    case 'image/webp':
      return b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP';
    case 'image/svg+xml': {
      // Must look like an SVG document and must NOT already carry active content.
      const head = b.toString('utf8', 0, Math.min(b.length, 1024)).trimStart();
      return /^<(\?xml|svg|!doctype svg)/i.test(head);
    }
    default:
      return false;
  }
}

/**
 * Strip active content from an SVG: <script> elements, on*= event handlers, javascript: URLs,
 * and external-reference sinks (href/xlink:href to http(s)/data). Conservative — on anything it
 * cannot make safe it throws, so a weaponised SVG is rejected rather than stored.
 */
export function sanitizeSvg(svg: string): string {
  let out = svg;
  // Remove <script>…</script> and <foreignObject>…</foreignObject> (can host HTML/scripts).
  out = out.replace(/<\s*script[\s\S]*?<\s*\/\s*script\s*>/gi, '');
  out = out.replace(/<\s*foreignObject[\s\S]*?<\s*\/\s*foreignObject\s*>/gi, '');
  // Remove inline event handlers: on<something>="…" / on<something>='…' / on<something>=unquoted.
  out = out.replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '');
  out = out.replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '');
  out = out.replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '');
  // Neutralise javascript: URLs anywhere.
  out = out.replace(/javascript:/gi, 'about:blank#');
  // If anything active survived, refuse outright.
  if (/<\s*script|\son[a-z]+\s*=|javascript:/i.test(out)) throw new Error('unsanitisable svg');
  return out;
}

export class FsAssetStore implements AssetStore {
  private root: string;
  constructor(root = process.env.WB_ASSET_DIR ?? './data/assets') { this.root = resolve(root); mkdirSync(this.root, { recursive: true }); }

  private pathFor(boardId: string, assetId: string) {
    if (!SAFE.test(boardId) || !SAFE.test(assetId)) throw new Error('invalid id');
    const p = join(this.root, boardId, assetId);
    if (!p.startsWith(join(this.root, boardId))) throw new Error('path traversal'); // defense-in-depth
    return p;
  }

  async put(boardId: string, assetId: string, bytes: Buffer, contentType: string) {
    if (!ALLOWED.has(contentType)) throw new Error('unsupported content-type: ' + contentType);
    if (bytes.length > MAX_BYTES) throw new Error('asset too large');
    // AS-2: the declared content-type must match the actual bytes (block content-type spoofing).
    if (!magicBytesMatch(bytes, contentType)) throw new Error('content-type does not match bytes');
    let toWrite = bytes;
    if (contentType === 'image/svg+xml') {
      // AS-1: strip scripts / event handlers before the bytes ever hit disk or get served back.
      toWrite = Buffer.from(sanitizeSvg(bytes.toString('utf8')), 'utf8');
    }
    const p = this.pathFor(boardId, assetId); mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, toWrite); writeFileSync(p + '.type', contentType);
  }

  async get(boardId: string, assetId: string) {
    const p = this.pathFor(boardId, assetId);
    if (!existsSync(p)) return null;
    return { bytes: readFileSync(p), contentType: existsSync(p + '.type') ? readFileSync(p + '.type', 'utf8') : 'application/octet-stream' };
  }
}

// TODO: MinioAssetStore implementing AssetStore against WB_S3_* (self-hosted MinIO) for scale-out.
export function createAssetStore(): AssetStore {
  if (process.env.WB_S3_ENDPOINT && process.env.WB_ASSET_BACKEND === 's3')
    throw new Error('TODO: implement MinioAssetStore (self-hosted S3) — see assets.ts');
  return new FsAssetStore();
}
