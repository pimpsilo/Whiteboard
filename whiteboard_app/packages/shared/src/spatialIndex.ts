export interface Bounds { x0: number; y0: number; x1: number; y1: number; }
export const intersects = (a: Bounds, b: Bounds) =>
  a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0;

/** True if `inner` is fully contained in `outer` (marquee full-containment selection). */
export const contains = (outer: Bounds, inner: Bounds) =>
  inner.x0 >= outer.x0 && inner.x1 <= outer.x1 && inner.y0 >= outer.y0 && inner.y1 <= outer.y1;

/**
 * Uniform-grid spatial index shared by culling, hit-testing, and marquee selection.
 * Keeps frame cost O(visible). TODO: upgrade to quadtree/R-tree for heavy clustering.
 */
export class SpatialIndex {
  private cells = new Map<string, Set<string>>();
  private bounds = new Map<string, Bounds>();
  private cellKeys = new Map<string, string[]>(); // precise removal
  constructor(private cellSize = 500) {}

  private keysFor(b: Bounds): string[] {
    const ks: string[] = [];
    for (let cx = Math.floor(b.x0/this.cellSize); cx <= Math.floor(b.x1/this.cellSize); cx++)
      for (let cy = Math.floor(b.y0/this.cellSize); cy <= Math.floor(b.y1/this.cellSize); cy++)
        ks.push(cx + ':' + cy);
    return ks;
  }
  insert(id: string, b: Bounds) {
    this.bounds.set(id, b); const ks = this.keysFor(b); this.cellKeys.set(id, ks);
    for (const k of ks) { let s = this.cells.get(k); if (!s) this.cells.set(k, s = new Set()); s.add(id); }
  }
  remove(id: string) {
    const ks = this.cellKeys.get(id); if (ks) for (const k of ks) this.cells.get(k)?.delete(id);
    this.bounds.delete(id); this.cellKeys.delete(id);
  }
  move(id: string, b: Bounds) { this.remove(id); this.insert(id, b); }
  /** Ids whose bounds intersect the query area (viewport culling, broad-phase hit-test). */
  query(area: Bounds): string[] {
    const seen = new Set<string>();
    for (const k of this.keysFor(area))
      for (const id of this.cells.get(k) ?? [])
        if (!seen.has(id) && intersects(this.bounds.get(id)!, area)) seen.add(id);
    return [...seen];
  }
  /** Ids fully contained in the area — marquee full-containment selection. */
  queryContained(area: Bounds): string[] {
    return this.query(area).filter((id) => contains(area, this.bounds.get(id)!));
  }
  has(id: string) { return this.bounds.has(id); }
  get size() { return this.bounds.size; }
  clear() { this.cells.clear(); this.bounds.clear(); this.cellKeys.clear(); }
}
