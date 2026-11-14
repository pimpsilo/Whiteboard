/**
 * ADVERSARY A4 · SPEC-CONFORMANCE — .wbx portable bundle is NOT losslessly / spec-faithfully
 * round-trippable (feature 13 / "Portable board-bundle format" was B7's deliverable).
 *
 * Oracle clauses (BINDING):
 *  - build prompt §13 + §"Portable board-bundle format (`.wbx` — spec this exactly)":
 *      · manifest.json MUST carry `integrity: { "board.json": "sha256-…", "assets/<id>": "sha256-…" }`
 *      · "The importer MUST reject a bundle whose formatVersion is newer than it supports, and
 *         VERIFY each sha256 before loading."
 *      · assets are "binary payloads referenced by id (images, etc.)" stored as `assets/<assetId>.<ext>`
 *        — NOT the raw data-URL string, and the id "must match the asset filenames and the integrity map."
 *      · "export selection / frame / whole board" — selection/frame variants write only the
 *        selected/contained shapes + connectors fully between them + only the assets they reference.
 *  - ARCHITECTURE.md §"Portable export": ".wbx ZIP … integrity-hashed, lossless round-trip."
 *  - ARCHITECTURE.md §"Ratified contract decisions" #5 (FROZEN): "Asset MIME: tracked in the `.wbx`
 *    manifest + server sidecar, never on the shape."
 *
 * These are STATIC + PURE-LOGIC assertions (no DOM / no npm needed), mirroring the
 * packages/server/src/__tests__/adversary/*_static.test.ts convention. They currently FAIL,
 * pinning the live gaps; they pass once B7's lossless contract is actually implemented.
 *
 * Run: cd packages/client && npx vitest run tests/adversary/wbx_lossless.test.ts
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBundle, type Board } from '@wb/shared';
import { defaultStyle, defaultTimer } from '@wb/shared';

const HERE = fileURLToPath(new URL('.', import.meta.url));
// …/packages/client/tests/adversary -> repo root is up 4
const ROOT = join(HERE, '..', '..', '..', '..');
const WBX_SHARED = readFileSync(join(ROOT, 'packages', 'shared', 'src', 'wbx.ts'), 'utf8');
const WBX_FILE = readFileSync(join(ROOT, 'packages', 'client', 'src', 'core', 'wbxFile.ts'), 'utf8');

const mkBoard = (): Board => ({
  id: 'b-los', name: 'Lossless', classification: 'Company Confidential',
  viewport: { scrollX: 12, scrollY: 34, zoom: 1.75 },
  timer: { ...defaultTimer(300000), state: 'running', endsAt: 1_700_000_000_000, remainingMs: 120000 },
  shapes: [
    { id: 'img1', type: 'image', x: 0, y: 0, width: 80, height: 60, rotation: 37,
      zIndex: 0, parentId: null, style: defaultStyle(), assetId: 'asset-xyz' },
  ],
});

describe('A4 · WBX-LOSSLESS · .wbx must round-trip the full model + verify integrity', () => {
  // ─── WBX-1 · P1 · manifest.integrity is never populated ───
  it('[P1][WBX-1] buildBundle populates manifest.integrity with a hash per file', () => {
    const b = buildBundle(mkBoard(), { 'asset-xyz': 'data:image/png;base64,AAAA' });
    const keys = Object.keys(b.manifest.integrity ?? {});
    expect(
      keys.length > 0,
      'WBX-1 (P1): manifest.integrity is `{}` (see wbx.ts: "TODO: fill with sha256 …"). The .wbx ' +
        'spec REQUIRES integrity:{"board.json":"sha256-…","assets/<id>":"sha256-…"}. Without it, ' +
        'tamper-detection and the "verify each sha256 before loading" contract cannot hold.',
    ).toBe(true);
    // Must at minimum cover board.json.
    expect(keys).toContain('board.json');
  });

  // ─── WBX-2 · P1 · importer must verify integrity before trusting input ───
  it('[P1][WBX-2] the importer actually verifies sha256 before loading (not a TODO)', () => {
    const code = WBX_SHARED.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '') +
      WBX_FILE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    const verifies = /(sha256|createHash|subtle\s*\.\s*digest|verifyIntegrity|checkIntegrity)/i.test(code);
    expect(
      verifies,
      'WBX-2 (P1): neither wbx.ts loadBundle nor wbxFile.ts importWbx computes OR checks any sha256 ' +
        '(both carry "TODO: verify integrity"). The spec: "the importer MUST … verify each sha256 ' +
        'before loading." A corrupted/tampered bundle is loaded blindly.',
    ).toBe(true);
  });

  // ─── WBX-3 · P1 · assets must be stored as binary payloads, not the data-URL string ───
  it('[P1][WBX-3] assets are written as decoded binary with an extension, not the raw data-URL text', () => {
    const code = WBX_FILE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    // DEFECT: exportWbx does `files[`assets/${id}`] = strToU8(dataUrl)` — i.e. it stores the
    // literal "data:image/...;base64,…" STRING as the file bytes, under a key with NO extension.
    const storesDataUrlAsText = /assets\/\$\{id\}`?\s*\]\s*=\s*strToU8\s*\(\s*dataUrl/.test(code);
    expect(
      storesDataUrlAsText,
      'WBX-3 (P1): exportWbx stores the base64 data-URL STRING as the asset file bytes under ' +
        '`assets/<id>` (no extension, not decoded). The spec stores binary payloads at ' +
        '`assets/<assetId>.<ext>`; ids "must match the asset filenames and the integrity map." ' +
        'This bloats the bundle ~33%, breaks the documented layout, and is not byte-faithful.',
    ).toBe(false);
  });

  // ─── WBX-4 · P1 · Decision #5 (FROZEN): asset MIME must live in the manifest ───
  it('[P1][WBX-4] manifest carries an asset content-type/MIME map (ratified Decision #5)', () => {
    const b = buildBundle(mkBoard(), { 'asset-xyz': 'data:image/png;base64,AAAA' });
    const m = b.manifest as Record<string, unknown>;
    // Decision #5: "Asset MIME: tracked in the .wbx manifest + server sidecar, never on the shape."
    const hasMimeMap =
      'assetTypes' in m || 'assetMime' in m || 'mimeTypes' in m || 'contentTypes' in m || 'assets' in m;
    expect(
      hasMimeMap,
      'WBX-4 (P1): WbxManifest has no field tracking per-asset content-type/MIME, so ratified ' +
        'Decision #5 ("Asset MIME: tracked in the .wbx manifest") is NOT honored end-to-end. ' +
        'An imported image cannot recover its content-type, and asset filenames carry no extension.',
    ).toBe(true);
  });

  // ─── WBX-5 · P1 · scope variants (export selection / frame) are missing ───
  it('[P1][WBX-5] a scoped export (selection/frame) exists and writes only the subset', () => {
    const code = WBX_SHARED + WBX_FILE;
    // The spec requires three scopes. buildBundle unconditionally serializes `board.shapes`
    // (whole board) with no shapeIds/selection/frameId parameter and no connector-between filtering.
    const hasScopeParam =
      /(selection|shapeIds|frameId|scope|only|subset)\s*[:?)]/i.test(code) &&
      /buildBundle|exportWbx/.test(code);
    expect(
      hasScopeParam,
      'WBX-5 (P1): there is no "export selection"/"export frame" path — buildBundle always writes ' +
        'the entire board.shapes. The spec mandates scope variants that write only the ' +
        'selected/contained shapes + connectors fully between them + only referenced assets.',
    ).toBe(true);
  });

  // ─── WBX-6 · P2 · optional-but-specified manifest fields never set ───
  it('[P2][WBX-6] thumbnail.png and schemaUrl are produced per the documented layout', () => {
    const b = buildBundle(mkBoard(), {});
    const code = WBX_FILE;
    const writesThumbnail = /thumbnail\.png/.test(code);
    const setsSchemaUrl = typeof b.manifest.schemaUrl === 'string' && b.manifest.schemaUrl.length > 0;
    expect(
      writesThumbnail && setsSchemaUrl,
      'WBX-6 (P2): the documented bundle layout includes thumbnail.png and manifest.schemaUrl ' +
        '(on-host JSON Schema). exportWbx writes neither a thumbnail nor a schemaUrl, so the ' +
        'bundle is not fully spec-shaped.',
    ).toBe(true);
  });
});
