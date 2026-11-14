import type { Shape } from '@wb/shared';

/** What subset of the board an export covers. */
export type ExportScope =
  | { kind: 'board' }
  | { kind: 'selection'; ids: string[] }
  | { kind: 'frame'; frameId: string };

/**
 * Resolve an {@link ExportScope} to the exact, z-ordered shape list to export.
 *
 * Rules (per build-prompt feature 13 "Scope variants"):
 *  - board:     every shape, in array (z) order.
 *  - selection: the selected shapes, PLUS connectors whose BOTH endpoints are bound to
 *               shapes in the selection (a connector "fully between" selected shapes), PLUS
 *               any descendants (children via parentId) of selected frames/groups.
 *  - frame:     the frame itself plus everything contained (recursively), plus connectors
 *               fully between contained shapes.
 *
 * Output preserves the original array order so z-order round-trips. De-duplicated.
 */
export function resolveScopeShapes(all: Shape[], scope: ExportScope): Shape[] {
  if (scope.kind === 'board') return all.slice();

  const byId = new Map(all.map((s) => [s.id, s]));
  const childrenOf = new Map<string, Shape[]>();
  for (const s of all) {
    if (s.parentId) {
      const arr = childrenOf.get(s.parentId) ?? [];
      arr.push(s);
      childrenOf.set(s.parentId, arr);
    }
  }

  const picked = new Set<string>();
  const addWithDescendants = (id: string) => {
    if (picked.has(id)) return;
    picked.add(id);
    for (const c of childrenOf.get(id) ?? []) addWithDescendants(c.id);
  };

  if (scope.kind === 'selection') {
    for (const id of scope.ids) if (byId.has(id)) addWithDescendants(id);
  } else {
    // frame scope: the frame + all it (recursively) contains
    addWithDescendants(scope.frameId);
  }

  // Include connectors fully between picked shapes (both ends bound to picked shapes).
  for (const s of all) {
    if (s.type !== 'connector' || picked.has(s.id)) continue;
    const fromId = s.from?.shapeId;
    const toId = s.to?.shapeId;
    if (fromId && toId && picked.has(fromId) && picked.has(toId)) picked.add(s.id);
  }

  // Preserve original z-order.
  return all.filter((s) => picked.has(s.id));
}

/** Distinct assetIds referenced by the given shapes (image shapes only). */
export function referencedAssetIds(shapes: Shape[]): string[] {
  const set = new Set<string>();
  for (const s of shapes) if (s.type === 'image' && s.assetId) set.add(s.assetId);
  return [...set];
}
