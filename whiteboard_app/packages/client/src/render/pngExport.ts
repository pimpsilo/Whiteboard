import { shapeBounds, type Shape, type Bounds } from '@wb/shared';
import { drawShapeToCtx, unionBounds, type DrawDeps } from './sceneDraw.js';
import { assetUrl } from '../core/assets.js';

/**
 * PNG export of a set of shapes to an offscreen canvas at an explicit export resolution.
 * Reuses the exact scene drawing logic (`drawShapeToCtx`) so the raster matches the screen.
 * All image bytes are fetched from the on-host asset server (assetUrl) — no third-party egress.
 */

export interface PngExportOptions {
  /** Device-pixel scale multiplier applied on top of the fitted size. Default 2 (retina-sharp). */
  scale?: number;
  /** Transparent background by default; set to a CSS color to paint a backdrop. */
  background?: string;
  /** Padding (world units) added around the content bounds. Default 16. */
  padding?: number;
  /** Hard cap on either output dimension in device px (keeps giant boards sane). Default 8192. */
  maxDimension?: number;
  /** Board id used to resolve image asset URLs from the on-host server. */
  boardId?: string;
  /**
   * Pre-decoded images keyed by assetId. If omitted, images are fetched+decoded from
   * `assetUrl(boardId, assetId)`. Supplying a cache lets callers reuse the editor's images.
   */
  images?: Map<string, CanvasImageSource>;
}

/** Decode an on-host asset into an ImageBitmap/HTMLImageElement for drawImage. */
async function decodeAsset(boardId: string, assetId: string): Promise<CanvasImageSource | undefined> {
  const url = assetUrl(boardId, assetId);
  try {
    const res = await fetch(url);
    if (!res.ok) return undefined;
    const blob = await res.blob();
    if (typeof createImageBitmap === 'function') return await createImageBitmap(blob);
    // Fallback for environments without createImageBitmap.
    return await new Promise<CanvasImageSource | undefined>((resolve) => {
      if (typeof Image === 'undefined') return resolve(undefined);
      const img = new Image();
      const obj = URL.createObjectURL(blob);
      img.onload = () => { resolve(img); };
      img.onerror = () => resolve(undefined);
      img.src = obj;
    });
  } catch {
    return undefined;
  }
}

/** Preload all image assets referenced by the shapes (unless already provided). */
async function preloadImages(
  shapes: Shape[],
  boardId: string | undefined,
  provided?: Map<string, CanvasImageSource>,
): Promise<Map<string, CanvasImageSource>> {
  const out = new Map<string, CanvasImageSource>(provided ?? []);
  if (!boardId) return out;
  const ids = new Set<string>();
  for (const s of shapes) if (s.type === 'image' && s.assetId && !out.has(s.assetId)) ids.add(s.assetId);
  await Promise.all([...ids].map(async (id) => {
    const img = await decodeAsset(boardId, id);
    if (img) out.set(id, img);
  }));
  return out;
}

/** Create a drawing surface + 2D context (OffscreenCanvas preferred, DOM canvas fallback). */
function makeSurface(wDev: number, hDev: number): { canvas: any; ctx: CanvasRenderingContext2D } {
  if (typeof OffscreenCanvas !== 'undefined') {
    const c = new OffscreenCanvas(wDev, hDev);
    const ctx = c.getContext('2d') as unknown as CanvasRenderingContext2D;
    return { canvas: c, ctx };
  }
  const c = document.createElement('canvas');
  c.width = wDev; c.height = hDev;
  const ctx = c.getContext('2d')!;
  return { canvas: c, ctx };
}

/** Convert a surface to a PNG Blob (handles both OffscreenCanvas and DOM canvas). */
async function surfaceToPng(canvas: any): Promise<Blob> {
  if (typeof canvas.convertToBlob === 'function') {
    return await canvas.convertToBlob({ type: 'image/png' });
  }
  return await new Promise<Blob>((resolve, reject) => {
    (canvas as HTMLCanvasElement).toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png');
  });
}

/**
 * Render the given shapes to a PNG Blob at export resolution.
 * `connectorContext` lets connectors resolve endpoints against shapes NOT in the export set
 * (e.g. a whole-board export always passes all shapes; a selection passes just the subset).
 */
export async function renderShapesToPng(
  shapes: Shape[],
  opts: PngExportOptions = {},
  connectorContext?: Shape[],
): Promise<Blob> {
  const scale = opts.scale ?? 2;
  const padding = opts.padding ?? 16;
  const maxDim = opts.maxDimension ?? 8192;

  const bounds: Bounds = unionBounds(shapes) ?? { x0: 0, y0: 0, x1: 1, y1: 1 };
  const worldW = Math.max(1, bounds.x1 - bounds.x0 + padding * 2);
  const worldH = Math.max(1, bounds.y1 - bounds.y0 + padding * 2);

  // Fit the device-pixel scale under the max-dimension cap.
  let effScale = scale;
  const biggest = Math.max(worldW, worldH) * effScale;
  if (biggest > maxDim) effScale = maxDim / Math.max(worldW, worldH);

  const wDev = Math.max(1, Math.round(worldW * effScale));
  const hDev = Math.max(1, Math.round(worldH * effScale));

  const images = await preloadImages(
    connectorContext ?? shapes, opts.boardId, opts.images,
  );
  const ctxShapes = connectorContext ?? shapes;
  const byId = new Map(ctxShapes.map((s) => [s.id, s]));
  const deps: DrawDeps = {
    getImage: (assetId) => images.get(assetId),
    getShape: (id) => byId.get(id),
  };

  const { canvas, ctx } = makeSurface(wDev, hDev);

  if (opts.background) { ctx.fillStyle = opts.background; ctx.fillRect(0, 0, wDev, hDev); }

  // World -> device transform: translate content origin to padding, then scale.
  // deviceX = (wx - (bounds.x0 - padding)) * effScale
  const ox = bounds.x0 - padding;
  const oy = bounds.y0 - padding;
  ctx.setTransform(effScale, 0, 0, effScale, -ox * effScale, -oy * effScale);

  // Draw in z-order (array order). For a subset export we only draw the subset,
  // but connectors still resolve endpoints against the full context via deps.getShape.
  for (const s of shapes) drawShapeToCtx(ctx, s, deps);

  return await surfaceToPng(canvas);
}

/** Convenience: AABB (world) of a shape list — handy for callers computing thumbnails. */
export function shapesBounds(shapes: Shape[]): Bounds | null {
  return unionBounds(shapes);
}
export { shapeBounds };
