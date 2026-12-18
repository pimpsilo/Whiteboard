/** Data-driven shape libraries. Add categories here; the client renders whatever is present. */
export interface LibraryItem { kind: string; label: string; }
export const SHAPE_LIBRARIES: Record<string, LibraryItem[]> = {
  'Standard': [
    { kind: 'rect', label: 'Rectangle' },
    { kind: 'roundrect', label: 'Rounded' },
    { kind: 'circle', label: 'Circle' },
    { kind: 'triangle', label: 'Triangle' },
    { kind: 'diamond', label: 'Diamond' },
    { kind: 'callout', label: 'Callout' },
    { kind: 'parallelogram', label: 'Parallelogram' },
    { kind: 'star', label: 'Star' },
    { kind: 'arrow_right', label: 'Right Arrow' },
    { kind: 'arrow_left', label: 'Left Arrow' },
    { kind: 'arrow_double', label: 'Double Arrow' },
    { kind: 'pentagon', label: 'Pentagon' },
    { kind: 'octagon', label: 'Octagon' },
    { kind: 'hexagon', label: 'Hexagon' },
    { kind: 'predefined_process', label: 'Subprocess' },
    { kind: 'trapezoid', label: 'Trapezoid' },
    { kind: 'net_cloud', label: 'Cloud' },
    { kind: 'cross', label: 'Plus' },
    { kind: 'db_cylinder', label: 'Cylinder' },
    { kind: 'brace_left', label: 'Left Brace' },
    { kind: 'brace_right', label: 'Right Brace' },
  ],
  'Value Stream Mapping': [
    { kind: 'vsm_process', label: 'Process' },
    { kind: 'vsm_shared_process', label: 'Shared Process' },
    { kind: 'vsm_workcell', label: 'Workcell' },
    { kind: 'vsm_supplier', label: 'Supplier / Customer' },
    { kind: 'vsm_databox', label: 'Data Box' },
    { kind: 'vsm_inventory', label: 'Inventory' },
    { kind: 'vsm_supermarket', label: 'Supermarket' },
    { kind: 'vsm_fifo', label: 'FIFO Lane' },
    { kind: 'vsm_buffer', label: 'Buffer Stock' },
    { kind: 'vsm_operator', label: 'Operator' },
    { kind: 'vsm_push', label: 'Push Arrow' },
    { kind: 'vsm_pull', label: 'Pull Arrow' },
    { kind: 'vsm_truck', label: 'Truck' },
    { kind: 'vsm_air', label: 'Air Freight' },
    { kind: 'vsm_ship', label: 'Sea Freight' },
    { kind: 'vsm_prod_control', label: 'Prod. Control' },
    { kind: 'vsm_info_manual', label: 'Manual Info' },
    { kind: 'vsm_info_electronic', label: 'Electronic Info' },
    { kind: 'vsm_kanban_prod', label: 'Prod. Kanban' },
    { kind: 'vsm_kanban_withdraw', label: 'Withdraw Kanban' },
    { kind: 'vsm_kanban_signal', label: 'Signal Kanban' },
    { kind: 'vsm_kanban_post', label: 'Kanban Post' },
    { kind: 'vsm_go_see', label: 'Go See' },
    { kind: 'vsm_load_leveling', label: 'Load Leveling' },
    { kind: 'vsm_kaizen', label: 'Kaizen Burst' },
    { kind: 'vsm_timeline', label: 'Timeline Ladder' },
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
