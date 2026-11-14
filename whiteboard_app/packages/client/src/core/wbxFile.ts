import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import {
  buildBundle, loadBundle,
  WBX_FORMAT_VERSION, WBX_SCHEMA_VERSION,
  type Board, type Shape, type WbxBundle, type WbxManifest, type WbxBoard,
} from '@wb/shared';
import { assetUrl } from './assets.js';
import { resolveScopeShapes, referencedAssetIds, type ExportScope } from './exportScope.js';

/**
 * .wbx portable board bundle — export/import. Physically a ZIP (fflate, bundled on-host):
 *   manifest.json, board.json, assets/<assetId>.<ext>, thumbnail.png (optional)
 *
 * Contract honored here (build-prompt §13 + ARCHITECTURE Decision 5):
 *  - Logical model is built by the FROZEN shared `buildBundle`/`loadBundle`; this file wires the
 *    ZIP, sha256 integrity, verification, forward-version rejection, and the schema migration hook.
 *  - Image assets are stored BY REFERENCE: `assets/<assetId>.<ext>` holds the raw bytes fetched
 *    from the on-host asset server; `board.json` carries only `props.assetId`. (No inline base64.)
 *  - Asset MIME is NOT on the shape (Decision 5) — it is carried by the asset file extension in the
 *    bundle (+ the server sidecar on re-upload), recoverable on import.
 *  - Everything is LOCAL / on-host: bytes are fetched from `assetUrl(...)` and zipped in-browser.
 *    Nothing is uploaded to any third party.
 */

export const WBX_APP_VERSION = '0.1.0';

// ---- MIME <-> extension (asset MIME lives in the bundle, per Decision 5) ----
const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/gif': 'gif',
  'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/bmp': 'bmp', 'image/avif': 'avif',
};
const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif',
};
function extForMime(mime: string): string { return MIME_TO_EXT[mime.toLowerCase()] ?? 'bin'; }
function mimeForExt(ext: string): string { return EXT_TO_MIME[ext.toLowerCase()] ?? 'application/octet-stream'; }

export interface WbxAssetBytes { bytes: Uint8Array; mime: string; }
/** Pull raw bytes + MIME for an assetId. Default implementation fetches from the on-host server. */
export type AssetFetcher = (assetId: string) => Promise<WbxAssetBytes | undefined>;
/** Push raw bytes back to storage on import so `assetUrl(...)` resolves. Returns nothing. */
export type AssetUploader = (assetId: string, bytes: Uint8Array, mime: string) => Promise<void>;

/** Default fetcher: GET the asset bytes from the on-host asset server. */
export function serverAssetFetcher(boardId: string): AssetFetcher {
  return async (assetId: string) => {
    try {
      const res = await fetch(assetUrl(boardId, assetId));
      if (!res.ok) return undefined;
      const bytes = new Uint8Array(await res.arrayBuffer());
      const mime = res.headers.get('Content-Type') || 'application/octet-stream';
      return { bytes, mime };
    } catch {
      return undefined;
    }
  };
}

// --------------------------------------------------------------- sha256 (Web Crypto, on-host)
async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle: SubtleCrypto | undefined = (globalThis as any).crypto?.subtle;
  if (!subtle) throw new Error('WebCrypto SubtleCrypto unavailable — cannot compute .wbx integrity');
  // Copy into a fresh ArrayBuffer so the typed-array view matches exactly.
  const buf = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? bytes.buffer
    : bytes.slice().buffer;
  const digest = await subtle.digest('SHA-256', buf as ArrayBuffer);
  const arr = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < arr.length; i++) hex += arr[i].toString(16).padStart(2, '0');
  return hex;
}
const sha256Tag = async (bytes: Uint8Array) => `sha256-${await sha256Hex(bytes)}`;

// --------------------------------------------------------------- EXPORT
export interface ExportWbxOptions {
  appVersion?: string;
  exportedBy?: string;
  schemaUrl?: string;
  /** Override how asset bytes are obtained (defaults to the on-host server fetcher). */
  fetcher?: AssetFetcher;
  /** Optional whole-bundle thumbnail PNG bytes (preview of the board). */
  thumbnailPng?: Uint8Array;
}

/**
 * Export a Board to a `.wbx` Blob. The `board.shapes` already define the scope (whole board,
 * selection, or frame — the caller slices before calling); only the assets those shapes
 * reference are embedded. Integrity (sha256) is computed over the exact bytes written.
 */
export async function exportWbx(board: Board, opts: ExportWbxOptions = {}): Promise<Blob> {
  const fetcher = opts.fetcher ?? serverAssetFetcher(board.id);

  // 1) Collect referenced image assets within this scope and fetch their bytes.
  const assetIds = [...new Set(
    board.shapes.filter((s) => s.type === 'image' && s.assetId).map((s) => s.assetId as string),
  )];
  const assetFiles: Record<string, Uint8Array> = {};   // zip path -> bytes
  const assetPathById: Record<string, string> = {};    // assetId -> zip path
  const assetMimeById: Record<string, string> = {};    // assetId -> MIME (Decision #5 → manifest)
  for (const id of assetIds) {
    const got = await fetcher(id);
    if (!got) continue; // asset missing/unreachable — skip (board.json still references it)
    const ext = extForMime(got.mime);
    const path = `assets/${id}.${ext}`;
    assetFiles[path] = got.bytes;
    assetPathById[id] = path;
    assetMimeById[id] = got.mime;
  }

  // 2) Logical bundle via the FROZEN shared builder (normalizes z-order, stamps manifest/schema).
  //    We pass a logical asset map (assetId -> zip path) for completeness; bytes are zipped below.
  //    The authoritative per-asset MIME (from the fetched bytes) is handed to buildBundle so
  //    manifest.assetTypes honors Decision #5 end-to-end (MIME in the manifest, never on the shape).
  const bundle: WbxBundle = buildBundle(board, assetPathById, {
    appVersion: opts.appVersion ?? WBX_APP_VERSION,
    exportedBy: opts.exportedBy,
    schemaUrl: opts.schemaUrl,
    assetTypes: assetMimeById,
  });

  // 3) Serialize board.json exactly (this is what we hash + what importWbx parses back).
  const boardJsonBytes = strToU8(JSON.stringify({ board: bundle.board, shapes: bundle.shapes }, null, 2));

  // 4) Compute integrity over the real bytes written to the zip.
  //    (This OVERRIDES the logical, sync-hashed integrity stamped by the frozen buildBundle:
  //     here the asset keys are the real `assets/<id>.<ext>` paths and the hashes cover the exact
  //     decoded binary — i.e. the byte-faithful tamper-detection the importer verifies.)
  const integrity: Record<string, string> = { 'board.json': await sha256Tag(boardJsonBytes) };
  for (const [path, bytes] of Object.entries(assetFiles)) integrity[path] = await sha256Tag(bytes);
  if (opts.thumbnailPng) integrity['thumbnail.png'] = await sha256Tag(opts.thumbnailPng);

  const manifest: WbxManifest = {
    ...bundle.manifest,
    appVersion: opts.appVersion ?? WBX_APP_VERSION,
    assetCount: Object.keys(assetFiles).length,
    integrity,
    assetTypes: { ...(bundle.manifest.assetTypes ?? {}), ...assetMimeById },
  };

  // 5) Assemble the ZIP (manifest first for streaming readers).
  const files: Record<string, Uint8Array> = {
    'manifest.json': strToU8(JSON.stringify(manifest, null, 2)),
    'board.json': boardJsonBytes,
    ...assetFiles,
  };
  if (opts.thumbnailPng) files['thumbnail.png'] = opts.thumbnailPng;

  return new Blob([zipSync(files)], { type: 'application/zip' });
}

// --------------------------------------------------------------- SCOPED EXPORT (WBX-5)
/**
 * Export a scope of a board to a `.wbx` Blob — whole board, a selection, or a frame.
 *
 * Reuses `resolveScopeShapes` (exportScope.ts) so the subset rules are identical to PNG/SVG:
 *  - board:     every shape (z-ordered).
 *  - selection: the selected shapes + their descendants + connectors FULLY between picked shapes.
 *  - frame:     the frame + everything it contains + connectors fully between contained shapes.
 *
 * Only the assets REFERENCED by the in-scope shapes are embedded (via `referencedAssetIds` →
 * the exporter's own fetch loop, which already filters to `type==='image'` shapes present in the
 * scoped board). The result is a smaller, independently importable bundle. On-host only.
 */
export async function exportWbxScoped(
  board: Board,
  scope: ExportScope,
  opts: ExportWbxOptions = {},
): Promise<Blob> {
  const shapes = resolveScopeShapes(board.shapes, scope);
  // Sanity: the referenced asset ids are exactly those the scoped exporter will fetch + embed.
  const refIds = referencedAssetIds(shapes);
  void refIds; // (documented: only these assets are embedded — see exportWbx's fetch loop)
  const scopedBoard: Board = { ...board, shapes };
  return exportWbx(scopedBoard, opts);
}

/** Convenience: build the three standard scopes without importing exportScope at the call site. */
export const wbxScope = {
  board: (): ExportScope => ({ kind: 'board' }),
  selection: (ids: string[]): ExportScope => ({ kind: 'selection', ids }),
  frame: (frameId: string): ExportScope => ({ kind: 'frame', frameId }),
};

// --------------------------------------------------------------- MIGRATION HOOK
/**
 * Migrate a parsed board.json payload from an older `schemaVersion` up to the current one.
 * Register steps in `MIGRATIONS` keyed by the version they upgrade FROM. Currently a no-op since
 * schemaVersion === 1, but the plumbing is exercised so future bumps only add a step here.
 */
type ParsedBoardJson = { board: WbxBoard; shapes: Shape[] };
const MIGRATIONS: Record<number, (p: ParsedBoardJson) => ParsedBoardJson> = {
  // 1: (p) => { /* transform p to schemaVersion 2 */ return p; },
};

export function migrateBoardJson(parsed: ParsedBoardJson): ParsedBoardJson {
  let cur = parsed;
  let v = cur.board?.schemaVersion ?? 1;
  while (v < WBX_SCHEMA_VERSION) {
    const step = MIGRATIONS[v];
    if (!step) throw new Error(`No migration registered from schemaVersion ${v}`);
    cur = step(cur);
    v = cur.board?.schemaVersion ?? v + 1;
  }
  return cur;
}

// --------------------------------------------------------------- IMPORT
export interface ImportWbxOptions {
  /** If provided, re-upload embedded asset bytes to storage so `assetUrl(...)` resolves locally. */
  uploader?: AssetUploader;
  /** Skip sha256 verification (NOT recommended; defaults to false). */
  skipIntegrity?: boolean;
}

export interface ImportWbxResult {
  board: Board;
  /** Embedded asset bytes keyed by assetId (always returned so callers can re-host them). */
  assets: Record<string, WbxAssetBytes>;
  manifest: WbxManifest;
}

/**
 * Import a `.wbx` Blob back into a Board. Steps:
 *  1) unzip; parse manifest.
 *  2) REJECT if manifest.formatVersion > supported.
 *  3) VERIFY each sha256 in manifest.integrity before trusting board.json / assets.
 *  4) run the schemaVersion MIGRATION hook.
 *  5) rehydrate the Board via the frozen shared `loadBundle`, plus return asset bytes
 *     (optionally re-uploaded to the on-host server so images display immediately).
 */
export async function importWbx(blob: Blob, opts: ImportWbxOptions = {}): Promise<ImportWbxResult> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  const files = unzipSync(buf);

  if (!files['manifest.json']) throw new Error('Invalid .wbx: manifest.json missing');
  if (!files['board.json']) throw new Error('Invalid .wbx: board.json missing');

  const manifest: WbxManifest = JSON.parse(strFromU8(files['manifest.json']));

  // (2) Forward-version guard (also enforced by loadBundle; checked early here for a clear error).
  if (typeof manifest.formatVersion === 'number' && manifest.formatVersion > WBX_FORMAT_VERSION) {
    throw new Error(
      `.wbx formatVersion ${manifest.formatVersion} is newer than supported (${WBX_FORMAT_VERSION}) — upgrade the app`,
    );
  }

  // (3) Integrity verification over the exact bytes present in the zip.
  if (!opts.skipIntegrity && manifest.integrity) {
    for (const [path, expected] of Object.entries(manifest.integrity)) {
      const bytes = files[path];
      if (!bytes) throw new Error(`.wbx integrity: file "${path}" listed in manifest is missing`);
      const actual = await sha256Tag(bytes);
      if (actual !== expected) throw new Error(`.wbx integrity check FAILED for "${path}"`);
    }
  }

  // (4) Parse + migrate board.json.
  const parsed = JSON.parse(strFromU8(files['board.json'])) as ParsedBoardJson;
  const migrated = migrateBoardJson(parsed);

  // (5) Collect embedded asset bytes keyed by assetId (strip "assets/" prefix + extension).
  //     MIME recovery prefers manifest.assetTypes (Decision #5: MIME lives in the manifest);
  //     the file extension is the fallback when an older bundle has no assetTypes map.
  const assets: Record<string, WbxAssetBytes> = {};
  const manifestTypes = manifest.assetTypes ?? {};
  for (const name of Object.keys(files)) {
    if (!name.startsWith('assets/')) continue;
    const rest = name.slice('assets/'.length);
    const dot = rest.lastIndexOf('.');
    const assetId = dot >= 0 ? rest.slice(0, dot) : rest;
    const ext = dot >= 0 ? rest.slice(dot + 1) : '';
    const mime = manifestTypes[assetId] ?? mimeForExt(ext);
    assets[assetId] = { bytes: files[name], mime };
  }

  // Rehydrate the Board via the frozen shared loader (verifies formatVersion, strips schemaVersion).
  // We pass the logical asset map (assetId -> stored) only to satisfy the signature; the Board
  // itself references images by assetId, and bytes are returned separately / re-uploaded below.
  const logicalAssets: Record<string, string> = {};
  for (const id of Object.keys(assets)) logicalAssets[id] = `assets/${id}`;
  const board: Board = loadBundle({
    manifest,
    board: migrated.board,
    shapes: migrated.shapes,
    assets: logicalAssets,
  });

  // Optionally re-host asset bytes so the on-host server can serve them for this (possibly new) board.
  if (opts.uploader) {
    for (const [id, a] of Object.entries(assets)) {
      await opts.uploader(id, a.bytes, a.mime);
    }
  }

  return { board, assets, manifest };
}
