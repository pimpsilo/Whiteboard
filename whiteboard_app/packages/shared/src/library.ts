/** Data-driven shape libraries. Add categories here; the client renders whatever is present. */
export interface LibraryItem { kind: string; label: string; }
export const SHAPE_LIBRARIES: Record<string, LibraryItem[]> = {
  'Standard': [
    { kind: 'rect', label: 'Rectangle' }, { kind: 'roundrect', label: 'Rounded' },
    { kind: 'ellipse', label: 'Ellipse' }, { kind: 'diamond', label: 'Diamond' },
    { kind: 'triangle', label: 'Triangle' }, { kind: 'parallelogram', label: 'Parallelogram' },
  ],
  'Value Stream Mapping': [
    { kind: 'vsm_process', label: 'Process' }, { kind: 'vsm_inventory', label: 'Inventory' },
    { kind: 'vsm_truck', label: 'Shipment' }, { kind: 'vsm_supplier', label: 'Supplier/Customer' },
    { kind: 'vsm_kaizen', label: 'Kaizen burst' }, { kind: 'vsm_databox', label: 'Data box' },
  ],
  'Process / Flowchart': [
    { kind: 'roundrect', label: 'Start/End' }, { kind: 'rect', label: 'Process' },
    { kind: 'diamond', label: 'Decision' }, { kind: 'parallelogram', label: 'Data' },
    { kind: 'doc', label: 'Document' }, { kind: 'circle', label: 'Connector' },
  ],
  'Network': [
    { kind: 'net_server', label: 'Server' }, { kind: 'net_cloud', label: 'Cloud' },
    { kind: 'net_pc', label: 'Workstation' }, { kind: 'net_router', label: 'Router' },
    { kind: 'net_firewall', label: 'Firewall' }, { kind: 'net_mobile', label: 'Device' },
  ],
  'Database': [
    { kind: 'db_cylinder', label: 'Database' }, { kind: 'db_table', label: 'Table' },
    { kind: 'db_store', label: 'Data store' }, { kind: 'doc', label: 'File' },
  ],
};

/** Category names in display order (data-driven; add libraries above and they appear). */
export const LIBRARY_CATEGORIES: string[] = Object.keys(SHAPE_LIBRARIES);

/** Look up the first library item matching a `kind` (for label/validation). */
export function findLibraryItem(kind: string): LibraryItem | undefined {
  for (const items of Object.values(SHAPE_LIBRARIES))
    for (const it of items) if (it.kind === kind) return it;
  return undefined;
}

/** Every distinct `kind` across all libraries (deduplicated). Used to validate shape.kind. */
export function allLibraryKinds(): string[] {
  const set = new Set<string>();
  for (const items of Object.values(SHAPE_LIBRARIES)) for (const it of items) set.add(it.kind);
  return [...set];
}

// TODO: port shapeSVG(kind, fill, stroke, strokeWidth, strokeStyle) from the prototype into
// client/src/render/shapeSvg.ts — one SVG template per kind above.
