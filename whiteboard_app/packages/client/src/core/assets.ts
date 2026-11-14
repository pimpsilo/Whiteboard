/**
 * Client asset helper. Uploads an image to the on-host server and returns an assetId + URL.
 * Images are referenced by assetId on the shape (never inlined), matching the .wbx model.
 * The server base is derived from the WS URL so we only ever talk to the on-host server.
 */
function httpBase(): string {
  const ws = import.meta.env.VITE_WB_WS_URL as string | undefined;
  if (ws) return ws.replace(/^ws/, 'http');
  if (typeof window !== 'undefined' && window.location) return '';
  return 'http://localhost:8080';
}
const genAssetId = () => 'asset_' + (crypto.randomUUID?.() ?? Math.random().toString(36).slice(2));

/** Upload a File/Blob; returns { assetId, url } to store on the image shape and render via <img src=url>. */
export async function uploadAsset(boardId: string, file: Blob): Promise<{ assetId: string; url: string }> {
  const assetId = genAssetId();
  const url = `${httpBase()}/assets/${boardId}/${assetId}`;
  const res = await fetch(url, { method: 'PUT', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
  if (!res.ok) throw new Error('asset upload failed: ' + res.status);
  return { assetId, url };
}

/** Resolve an assetId to a displayable URL (server serves bytes with the right content-type). */
export const assetUrl = (boardId: string, assetId: string) => `${httpBase()}/assets/${boardId}/${assetId}`;

/**
 * Upload bytes to a SPECIFIC assetId (preserves the id). Used by .wbx import to re-host embedded
 * assets so `assetUrl(boardId, assetId)` resolves for the imported board. On-host only — the PUT
 * target is derived from the on-host server base, never a third party.
 */
export async function putAsset(boardId: string, assetId: string, bytes: Uint8Array | Blob, mime: string): Promise<string> {
  const url = assetUrl(boardId, assetId);
  const body: BlobPart = bytes instanceof Blob ? bytes : new Blob([new Uint8Array(bytes)], { type: mime || 'application/octet-stream' });
  const res = await fetch(url, { method: 'PUT', headers: { 'Content-Type': mime || 'application/octet-stream' }, body });
  if (!res.ok) throw new Error('asset re-host failed: ' + res.status);
  return url;
}

/**
 * Wire-up (client TODO): image upload via file-picker / clipboard paste / drag-drop ->
 *   const { assetId } = await uploadAsset(boardId, file);
 *   editor.addShape({ type: 'image', assetId, ... });  // render <img src={assetUrl(boardId, assetId)}>
 * On .wbx export, fetch each asset's bytes from the server and embed them in assets/.
 */
