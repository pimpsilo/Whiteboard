import type { Board, Shape } from './types.js';

/**
 * .wbx portable board bundle (spec). Physically a ZIP:
 *   manifest.json, board.json, assets/<assetId>.<ext>, thumbnail.png (optional)
 * Here we model the logical structure; zipping/unzipping is wired in the client/server
 * using a bundled, on-host zip lib (e.g. fflate) — NOT an external service.
 */
export const WBX_FORMAT = 'whiteboard-bundle';
export const WBX_FORMAT_VERSION = 1;
export const WBX_SCHEMA_VERSION = 1;

/**
 * On-host JSON Schema path for board.json (served by the company host; NO external fetch).
 * Referenced by manifest.schemaUrl so importers can validate without reaching a third party.
 */
export const WBX_DEFAULT_SCHEMA_URL = '/schemas/wbx/board.v1.schema.json';

export interface WbxManifest {
  format: typeof WBX_FORMAT;
  formatVersion: number;
  app: string;
  appVersion: string;
  boardId: string;
  exportedAt: string;       // ISO-8601 UTC
  exportedBy?: string;
  schemaUrl?: string;       // on-host JSON Schema path (no external fetch)
  assetCount: number;
  integrity: Record<string, string>;  // "board.json" -> "sha256-...", "assets/<id>.<ext>" -> "sha256-..."
  // ─── ADDITIVE (B7 / Checkpoint contract touch — see B7_WBX_REPORT.md) ────────────────────
  // Decision #5 (FROZEN): "Asset MIME: tracked in the .wbx manifest + server sidecar, never on
  // the shape." Per-asset content-type map keyed by assetId, e.g. { "asset-xyz": "image/png" }.
  // Optional + purely additive: existing readers ignore it; importers recover an asset's MIME
  // here (preferred) or from the asset file extension. Populated best-effort by buildBundle
  // (from data-URL assets) and authoritatively by the client exporter (from fetched bytes).
  assetTypes?: Record<string, string>;
}

/** The serialized board document inside board.json (model + schema version tag). */
export type WbxBoard = Omit<Board, 'shapes'> & { schemaVersion: number };

export interface WbxBundle {
  manifest: WbxManifest;
  board: WbxBoard;
  shapes: Shape[];                      // images carry assetId, no inline data
  assets: Record<string, string>;       // assetId -> data URL or storage ref (logical)
}

/** Options for bundle construction (all optional; sensible defaults). */
export interface BuildBundleOptions {
  appVersion?: string;
  exportedBy?: string;
  schemaUrl?: string;
  /**
   * ADDITIVE (B7): explicit per-asset MIME map (assetId -> content-type). When provided it is
   * used verbatim for manifest.assetTypes (the client exporter passes real MIME from fetched
   * bytes). When omitted, buildBundle derives MIME best-effort from any data-URL asset values.
   */
  assetTypes?: Record<string, string>;
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// ADDITIVE (B7 contract touch): self-contained, dependency-free, SYNCHRONOUS SHA-256 so the
// FROZEN shared builder can stamp a real `integrity` map (WBX-1) without pulling in Web Crypto
// (which is async) or Node's crypto (not available in every consumer). The browser/export path
// recomputes integrity over the EXACT zip bytes with Web Crypto subtle.digest; this sync hash
// guarantees the logical bundle is never integrity-less. On-host / pure-compute, zero egress.
// ─────────────────────────────────────────────────────────────────────────────────────────────
function sha256HexSync(input: string): string {
  // UTF-8 encode.
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i++) {
    let c = input.charCodeAt(i);
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) { bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f)); }
    else if (c >= 0xd800 && c <= 0xdbff) {
      const c2 = input.charCodeAt(++i);
      const cp = 0x10000 + ((c & 0x3ff) << 10) + (c2 & 0x3ff);
      bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else { bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f)); }
  }

  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;

  const l = bytes.length;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const bitLen = l * 8;
  // 64-bit big-endian length (high 32 bits are 0 for our sizes, but write them anyway).
  bytes.push(0, 0, 0, 0);
  bytes.push((bitLen >>> 24) & 0xff, (bitLen >>> 16) & 0xff, (bitLen >>> 8) & 0xff, bitLen & 0xff);

  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  const w = new Array<number>(64);
  for (let i = 0; i < bytes.length; i += 64) {
    for (let t = 0; t < 16; t++) {
      w[t] = (bytes[i + t * 4] << 24) | (bytes[i + t * 4 + 1] << 16) | (bytes[i + t * 4 + 2] << 8) | (bytes[i + t * 4 + 3]);
    }
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
      const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, hh = h7;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[t] + w[t]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + hh) | 0;
  }
  const toHex = (x: number) => (x >>> 0).toString(16).padStart(8, '0');
  return toHex(h0) + toHex(h1) + toHex(h2) + toHex(h3) + toHex(h4) + toHex(h5) + toHex(h6) + toHex(h7);
}

/** Canonical board.json text used for the logical integrity stamp (matches the client exporter). */
function canonicalBoardJson(board: WbxBoard, shapes: Shape[]): string {
  return JSON.stringify({ board, shapes }, null, 2);
}

/** Best-effort MIME extraction from a `data:<mime>;base64,...` URL. */
function mimeFromDataUrl(value: string): string | undefined {
  const m = /^data:([^;,]+)[;,]/.exec(value);
  return m ? m[1].toLowerCase() : undefined;
}

/** Build the logical bundle from in-memory board state. Caller zips + (re)hashes real bytes. */
export function buildBundle(
  board: Board,
  assets: Record<string, string>,
  opts: BuildBundleOptions | string = {},
): WbxBundle {
  // Back-compat: a bare string arg is treated as appVersion.
  const o: BuildBundleOptions = typeof opts === 'string' ? { appVersion: opts } : opts;
  const appVersion = o.appVersion ?? '0.1.0';
  // Normalize z-order to array order so export is canonical.
  const shapes = board.shapes.map((s, i) => ({ ...s, zIndex: i }));
  const { shapes: _omit, ...rest } = board;
  const wbxBoard: WbxBoard = { ...rest, schemaVersion: WBX_SCHEMA_VERSION };

  // ─── ADDITIVE (B7): per-asset MIME map (Decision #5). Explicit opts.assetTypes wins; otherwise
  // derive from any data-URL asset values. Keyed by assetId. ───────────────────────────────────
  const assetTypes: Record<string, string> = { ...(o.assetTypes ?? {}) };
  for (const [id, val] of Object.entries(assets)) {
    if (assetTypes[id]) continue;
    const mime = typeof val === 'string' ? mimeFromDataUrl(val) : undefined;
    if (mime) assetTypes[id] = mime;
  }

  // ─── ADDITIVE (B7 / WBX-1): stamp a real integrity map so the logical bundle is never hash-less.
  // At minimum board.json; plus any data-URL assets we can hash directly. The client exporter
  // OVERRIDES this with hashes over the exact zip bytes (incl. correct assets/<id>.<ext> keys). ──
  const integrity: Record<string, string> = {
    'board.json': `sha256-${sha256HexSync(canonicalBoardJson(wbxBoard, shapes))}`,
  };
  for (const [id, val] of Object.entries(assets)) {
    if (typeof val === 'string' && val.startsWith('data:')) {
      integrity[`assets/${id}`] = `sha256-${sha256HexSync(val)}`;
    }
  }

  const manifest: WbxManifest = {
    format: WBX_FORMAT, formatVersion: WBX_FORMAT_VERSION, app: 'Whiteboard', appVersion,
    boardId: board.id, exportedAt: new Date().toISOString(),
    exportedBy: o.exportedBy,
    schemaUrl: o.schemaUrl ?? WBX_DEFAULT_SCHEMA_URL,
    assetCount: Object.keys(assets).length,
    integrity,
    assetTypes,
  };
  return { manifest, board: wbxBoard, shapes, assets };
}

/** Load a logical bundle back into a Board. Verify integrity + migrate before calling. */
export function loadBundle(b: WbxBundle): Board {
  if (b.manifest.formatVersion > WBX_FORMAT_VERSION)
    throw new Error('Bundle formatVersion newer than supported — upgrade the app');
  // NOTE (B7): byte-level sha256 verification of the ZIP happens in the client importer
  // (wbxFile.ts importWbx, Web Crypto over the exact files) BEFORE this logical loader is called.
  // A defensive logical check over board.json is available for in-memory bundles below.
  if (b.manifest.integrity && b.manifest.integrity['board.json']) {
    const expected = b.manifest.integrity['board.json'];
    const actual = `sha256-${sha256HexSync(canonicalBoardJson(b.board, b.shapes))}`;
    if (expected !== actual) {
      throw new Error('.wbx integrity check FAILED for "board.json" (logical bundle tampered)');
    }
  }
  // TODO: if b.board.schemaVersion < WBX_SCHEMA_VERSION, run migrations.
  const { schemaVersion: _sv, ...boardRest } = b.board;
  return { ...boardRest, shapes: b.shapes };
}
