import type { Board, Shape } from '@wb/shared';
import type { Editor } from './Editor.js';
import { resolveScopeShapes, type ExportScope } from './exportScope.js';
import { renderShapesToPng, type PngExportOptions } from '../render/pngExport.js';
import { serializeShapesToSvg, type SvgExportOptions } from '../render/svgExport.js';
import {
  exportWbx as exportWbxBlob, importWbx as importWbxBlob,
  serverAssetFetcher, type ImportWbxResult,
} from './wbxFile.js';
import { putAsset } from './assets.js';

/**
 * High-level export/import facade wired to a live {@link Editor}. The UI (Toolbar / menu) should
 * call these; they handle scope resolution, asset fetching, and triggering the browser download.
 * Everything is LOCAL / on-host.
 */

/** Trigger a browser "save as" for a Blob (object URL, revoked after click). */
export function downloadBlob(blob: Blob, filename: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function safeName(board: Board, suffix: string, ext: string): string {
  const base = (board.name || 'board').replace(/[^\w.-]+/g, '_').slice(0, 60) || 'board';
  return `${base}${suffix}.${ext}`;
}
function scopeSuffix(scope: ExportScope): string {
  if (scope.kind === 'selection') return '-selection';
  if (scope.kind === 'frame') return '-frame';
  return '';
}

/** Derive the current export scope from the editor's selection (board if nothing selected). */
export function scopeFromEditor(editor: Editor): ExportScope {
  const ids = [...editor.selection];
  if (ids.length === 0) return { kind: 'board' };
  // A single selected frame exports as a frame (includes contents).
  if (ids.length === 1) {
    const s = editor.getShape(ids[0]);
    if (s && s.type === 'frame') return { kind: 'frame', frameId: s.id };
  }
  return { kind: 'selection', ids };
}

function boardSnapshot(editor: Editor): Board {
  return {
    id: editor.boardId,
    name: (editor as any).boardName ?? 'board',
    background: editor.background,
    classification: (editor as any).classification ?? null,
    shapes: editor.shapes,
    viewport: editor.viewport,
    timer: (editor as any).timer,
  };
}

// ----------------------------------------------------------------- PNG
export async function exportPng(editor: Editor, scope: ExportScope, opts: PngExportOptions = {}): Promise<Blob> {
  const shapes = resolveScopeShapes(editor.shapes, scope);
  return renderShapesToPng(shapes, { boardId: editor.boardId, ...opts }, editor.shapes);
}
export async function exportPngAndDownload(editor: Editor, scope: ExportScope, opts: PngExportOptions = {}): Promise<void> {
  const blob = await exportPng(editor, scope, opts);
  downloadBlob(blob, safeName(boardSnapshot(editor), scopeSuffix(scope), 'png'));
}

// ----------------------------------------------------------------- SVG
export async function exportSvg(editor: Editor, scope: ExportScope, opts: SvgExportOptions = {}): Promise<string> {
  const shapes = resolveScopeShapes(editor.shapes, scope);
  return serializeShapesToSvg(shapes, { boardId: editor.boardId, ...opts }, editor.shapes);
}
export async function exportSvgAndDownload(editor: Editor, scope: ExportScope, opts: SvgExportOptions = {}): Promise<void> {
  const svg = await exportSvg(editor, scope, opts);
  downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), safeName(boardSnapshot(editor), scopeSuffix(scope), 'svg'));
}

// ----------------------------------------------------------------- .wbx
export interface WbxExportOptions {
  exportedBy?: string;
  schemaUrl?: string;
  /** Include a whole-board thumbnail.png (rendered via PNG export). Default true for board scope. */
  includeThumbnail?: boolean;
}

export async function exportWbx(editor: Editor, scope: ExportScope, opts: WbxExportOptions = {}): Promise<Blob> {
  const shapes = resolveScopeShapes(editor.shapes, scope);
  const full = boardSnapshot(editor);
  const scopedBoard: Board = { ...full, shapes };

  // Optional thumbnail for the bundle (preview of the exported scope).
  let thumbnailPng: Uint8Array | undefined;
  const wantThumb = opts.includeThumbnail ?? (scope.kind === 'board');
  if (wantThumb && shapes.length) {
    try {
      const blob = await renderShapesToPng(shapes, { boardId: editor.boardId, scale: 1, maxDimension: 1024, background: editor.background }, editor.shapes);
      thumbnailPng = new Uint8Array(await blob.arrayBuffer());
    } catch { /* thumbnail is optional */ }
  }

  return exportWbxBlob(scopedBoard, {
    exportedBy: opts.exportedBy,
    schemaUrl: opts.schemaUrl,
    fetcher: serverAssetFetcher(editor.boardId),
    thumbnailPng,
  });
}

export async function exportWbxAndDownload(editor: Editor, scope: ExportScope, opts: WbxExportOptions = {}): Promise<void> {
  const blob = await exportWbx(editor, scope, opts);
  downloadBlob(blob, safeName(boardSnapshot(editor), scopeSuffix(scope), 'wbx'));
}

/**
 * Import a .wbx into the editor. By default re-hosts embedded assets to the CURRENT board id so
 * images display immediately; pass `rehost:false` to keep asset bytes only in the returned result.
 * Replaces the editor's shapes with the imported board (caller decides merge vs. replace policy).
 */
export async function importWbxIntoEditor(
  editor: Editor,
  blob: Blob,
  options: { rehost?: boolean; replace?: boolean } = {},
): Promise<ImportWbxResult> {
  const rehost = options.rehost ?? true;
  const targetBoardId = editor.boardId;
  const result = await importWbxBlob(blob, {
    uploader: rehost
      ? async (assetId, bytes, mime) => { await putAsset(targetBoardId, assetId, bytes, mime); }
      : undefined,
  });

  if (options.replace ?? true) {
    // Point imported board's assets at the current board id and broadcast replacement to all peers.
    editor.replaceBoard({ ...result.board, id: targetBoardId });
  } else {
    editor.insertShapes(result.board.shapes, 24);
  }
  return result;
}

export type { ExportScope };
export { resolveScopeShapes };
