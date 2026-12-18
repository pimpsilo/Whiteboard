import { LIBRARY_CATEGORIES } from '@wb/shared';

export const MAX_SVG_BYTES = 50 * 1024; // 50 KB per SVG
export const MAX_ITEMS_PER_TAB = 100;

export interface CustomSvgItem {
  id: string;
  label: string;
  svg: string;
  width: number;
  height: number;
}

export interface PaletteTabConfig {
  /** Built-in category name (e.g. 'Standard') or custom tab id ('custom_...'). */
  id: string;
  label: string;
  hidden?: boolean;
  custom?: boolean;
}

export interface PaletteConfig {
  tabs: PaletteTabConfig[];
  /** Custom SVG items keyed by tab id (works on both built-in and custom tabs). */
  customItems: Record<string, CustomSvgItem[]>;
  /** Built-in shape `kind`s hidden by this client. */
  hiddenBuiltins: string[];
  /** When true, newly placed shapes show their name as text on the board. */
  showNameOnBoard?: boolean;
}

const STORAGE_KEY = 'wb_custom_palette_v1';

export function defaultPaletteConfig(): PaletteConfig {
  return {
    tabs: LIBRARY_CATEGORIES.map((cat) => ({ id: cat, label: cat, hidden: false, custom: false })),
    customItems: {},
    hiddenBuiltins: [],
    showNameOnBoard: false,
  };
}

export function loadPaletteConfig(): PaletteConfig {
  const def = defaultPaletteConfig();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw) as Partial<PaletteConfig>;
    const savedTabs = Array.isArray(parsed.tabs) ? parsed.tabs : [];
    const seen = new Set<string>();
    const tabs: PaletteTabConfig[] = [];
    for (const t of savedTabs) {
      if (!t || typeof t.id !== 'string' || seen.has(t.id)) continue;
      seen.add(t.id);
      tabs.push({
        id: t.id,
        label: typeof t.label === 'string' && t.label.trim() ? t.label.trim() : t.id,
        hidden: !!t.hidden,
        custom: !!t.custom,
      });
    }
    for (const cat of LIBRARY_CATEGORIES) {
      if (!seen.has(cat)) {
        tabs.push({ id: cat, label: cat, hidden: false, custom: false });
      }
    }
    const customItems: Record<string, CustomSvgItem[]> = {};
    if (parsed.customItems && typeof parsed.customItems === 'object') {
      for (const [k, arr] of Object.entries(parsed.customItems)) {
        if (!Array.isArray(arr)) continue;
        customItems[k] = arr
          .filter((x) => x && typeof x.id === 'string' && typeof x.svg === 'string')
          .map((x) => ({
            id: x.id,
            label: typeof x.label === 'string' && x.label.trim() ? x.label.trim() : 'Custom SVG',
            svg: sanitizeSvg(x.svg),
            width: typeof x.width === 'number' && x.width > 0 ? x.width : 80,
            height: typeof x.height === 'number' && x.height > 0 ? x.height : 80,
          }))
          .filter((x) => x.svg.length > 0)
          .slice(0, MAX_ITEMS_PER_TAB);
      }
    }
    const hiddenBuiltins = Array.isArray(parsed.hiddenBuiltins)
      ? parsed.hiddenBuiltins.filter((k): k is string => typeof k === 'string')
      : [];
    return {
      tabs,
      customItems,
      hiddenBuiltins,
      showNameOnBoard: !!parsed.showNameOnBoard,
    };
  } catch {
    return def;
  }
}

export function savePaletteConfig(cfg: PaletteConfig): PaletteConfig {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    window.dispatchEvent(new CustomEvent('wb:palette-changed'));
  } catch {
    // ignore storage quota errors
  }
  return cfg;
}

export function resetPaletteConfig(): PaletteConfig {
  const def = defaultPaletteConfig();
  savePaletteConfig(def);
  return def;
}

/**
 * Strip scripts, inline event handlers, and javascript: URIs from user SVG markup.
 * Returns empty string if no `<svg ...>...</svg>` root element is found.
 */
export function sanitizeSvg(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const cleaned = trimmed
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<script[^>]*\/>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, 'blocked:');
  const match = cleaned.match(/<svg[\s\S]*<\/svg>/i);
  if (!match) return '';
  let svg = match[0];
  if (!/\bxmlns\s*=/.test(svg)) {
    svg = svg.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  return svg;
}

function parseLengthAttr(openTag: string, attr: 'width' | 'height'): number | null {
  const m = openTag.match(new RegExp(`\\b${attr}\\s*=\\s*["']\\s*([0-9.]+)(?:px)?\\s*["']`, 'i'));
  if (!m) return null;
  const val = parseFloat(m[1]);
  return Number.isFinite(val) && val > 0 ? val : null;
}

/**
 * Resolve explicit `<svg width height>` first (Miro best practice), falling back to
 * `viewBox` scaled to a sensible 80-120px canvas footprint.
 */
function parseSvgSize(svg: string): { width: number; height: number } {
  const openTagMatch = svg.match(/<svg[^>]*>/i);
  const openTag = openTagMatch ? openTagMatch[0] : '';
  const attrW = parseLengthAttr(openTag, 'width');
  const attrH = parseLengthAttr(openTag, 'height');
  if (attrW && attrH) {
    const minDim = Math.min(attrW, attrH);
    const maxDim = Math.max(attrW, attrH);
    if (minDim < 40) {
      const scale = 80 / maxDim;
      return { width: Math.max(32, Math.round(attrW * scale)), height: Math.max(32, Math.round(attrH * scale)) };
    }
    if (maxDim > 320) {
      const scale = 240 / maxDim;
      return { width: Math.round(attrW * scale), height: Math.round(attrH * scale) };
    }
    return { width: Math.round(attrW), height: Math.round(attrH) };
  }

  const vb = openTag.match(/viewBox\s*=\s*["']\s*[-0-9.]+\s+[-0-9.]+\s+([0-9.]+)\s+([0-9.]+)/i);
  if (vb) {
    const vw = parseFloat(vb[1]);
    const vh = parseFloat(vb[2]);
    if (vw > 0 && vh > 0) {
      const scale = 100 / Math.max(vw, vh);
      return {
        width: Math.max(32, Math.round(vw * scale)),
        height: Math.max(32, Math.round(vh * scale)),
      };
    }
  }
  return { width: 80, height: 80 };
}

export function addCustomTab(cfg: PaletteConfig, label: string): { cfg: PaletteConfig; tabId: string } {
  const clean = label.trim() || 'Custom';
  const tabId = `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const next: PaletteConfig = {
    ...cfg,
    tabs: [...cfg.tabs, { id: tabId, label: clean, hidden: false, custom: true }],
  };
  return { cfg: savePaletteConfig(next), tabId };
}

export function renameTab(cfg: PaletteConfig, id: string, label: string): PaletteConfig {
  const clean = label.trim();
  if (!clean) return cfg;
  const next: PaletteConfig = {
    ...cfg,
    tabs: cfg.tabs.map((t) => (t.id === id ? { ...t, label: clean } : t)),
  };
  return savePaletteConfig(next);
}

export function toggleTabHidden(cfg: PaletteConfig, id: string): PaletteConfig {
  const next: PaletteConfig = {
    ...cfg,
    tabs: cfg.tabs.map((t) => (t.id === id ? { ...t, hidden: !t.hidden } : t)),
  };
  return savePaletteConfig(next);
}

export function moveTab(cfg: PaletteConfig, id: string, dir: -1 | 1): PaletteConfig {
  const idx = cfg.tabs.findIndex((t) => t.id === id);
  if (idx < 0) return cfg;
  const target = idx + dir;
  if (target < 0 || target >= cfg.tabs.length) return cfg;
  const tabs = [...cfg.tabs];
  const [item] = tabs.splice(idx, 1);
  tabs.splice(target, 0, item);
  return savePaletteConfig({ ...cfg, tabs });
}

export function deleteCustomTab(cfg: PaletteConfig, id: string): PaletteConfig {
  const { [id]: _removed, ...restItems } = cfg.customItems;
  const next: PaletteConfig = {
    ...cfg,
    tabs: cfg.tabs.filter((t) => !(t.id === id && t.custom)),
    customItems: restItems,
  };
  return savePaletteConfig(next);
}

export function addCustomSvgItem(
  cfg: PaletteConfig,
  tabId: string,
  label: string,
  rawSvg: string,
): { cfg: PaletteConfig; item: CustomSvgItem | null; error?: string } {
  if (new Blob([rawSvg]).size > MAX_SVG_BYTES) {
    return { cfg, item: null, error: 'SVG exceeds 50 KB limit.' };
  }
  const existing = cfg.customItems[tabId] ?? [];
  if (existing.length >= MAX_ITEMS_PER_TAB) {
    return { cfg, item: null, error: `Max ${MAX_ITEMS_PER_TAB} custom shapes per tab.` };
  }
  const svg = sanitizeSvg(rawSvg);
  if (!svg) return { cfg, item: null, error: 'Provide valid <svg>...</svg> markup.' };
  const { width, height } = parseSvgSize(svg);
  const item: CustomSvgItem = {
    id: `svg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    label: label.trim() || 'Custom SVG',
    svg,
    width,
    height,
  };
  const next: PaletteConfig = {
    ...cfg,
    customItems: {
      ...cfg.customItems,
      [tabId]: [...existing, item],
    },
  };
  return { cfg: savePaletteConfig(next), item };
}

export function renameCustomSvgItem(cfg: PaletteConfig, tabId: string, itemId: string, label: string): PaletteConfig {
  const clean = label.trim();
  if (!clean) return cfg;
  const existing = cfg.customItems[tabId] ?? [];
  const next: PaletteConfig = {
    ...cfg,
    customItems: {
      ...cfg.customItems,
      [tabId]: existing.map((x) => (x.id === itemId ? { ...x, label: clean } : x)),
    },
  };
  return savePaletteConfig(next);
}

export function moveCustomSvgItem(cfg: PaletteConfig, tabId: string, itemId: string, dir: -1 | 1): PaletteConfig {
  const existing = [...(cfg.customItems[tabId] ?? [])];
  const idx = existing.findIndex((x) => x.id === itemId);
  if (idx < 0) return cfg;
  const target = idx + dir;
  if (target < 0 || target >= existing.length) return cfg;
  const [item] = existing.splice(idx, 1);
  existing.splice(target, 0, item);
  return savePaletteConfig({
    ...cfg,
    customItems: { ...cfg.customItems, [tabId]: existing },
  });
}

export function removeCustomSvgItem(cfg: PaletteConfig, tabId: string, itemId: string): PaletteConfig {
  const existing = cfg.customItems[tabId] ?? [];
  const next: PaletteConfig = {
    ...cfg,
    customItems: {
      ...cfg.customItems,
      [tabId]: existing.filter((x) => x.id !== itemId),
    },
  };
  return savePaletteConfig(next);
}

export function toggleBuiltinHidden(cfg: PaletteConfig, kind: string): PaletteConfig {
  const set = new Set(cfg.hiddenBuiltins);
  if (set.has(kind)) set.delete(kind);
  else set.add(kind);
  return savePaletteConfig({ ...cfg, hiddenBuiltins: [...set] });
}

export function setShowNameOnBoard(cfg: PaletteConfig, show: boolean): PaletteConfig {
  return savePaletteConfig({ ...cfg, showNameOnBoard: show });
}

export function exportPackJson(cfg: PaletteConfig, tabId: string): string {
  const tab = cfg.tabs.find((t) => t.id === tabId);
  const items = cfg.customItems[tabId] ?? [];
  return JSON.stringify(
    {
      format: 'wb-shape-pack-v1',
      name: tab?.label || 'Custom Shapes',
      items: items.map((x) => ({ label: x.label, svg: x.svg })),
    },
    null,
    2,
  );
}

export function importPackJson(
  cfg: PaletteConfig,
  rawJson: string,
): { cfg: PaletteConfig; tabId?: string; count: number; error?: string } {
  try {
    const parsed = JSON.parse(rawJson) as { name?: string; items?: Array<{ label?: string; svg?: string }> };
    if (!parsed || !Array.isArray(parsed.items)) {
      return { cfg, count: 0, error: 'Invalid shape pack JSON.' };
    }
    const { cfg: withTab, tabId } = addCustomTab(cfg, parsed.name || 'Imported Pack');
    let nextCfg = withTab;
    let count = 0;
    for (const entry of parsed.items.slice(0, MAX_ITEMS_PER_TAB)) {
      if (!entry || typeof entry.svg !== 'string') continue;
      const res = addCustomSvgItem(nextCfg, tabId, entry.label || 'Custom SVG', entry.svg);
      if (res.item) {
        nextCfg = res.cfg;
        count++;
      }
    }
    if (count === 0) {
      return { cfg, count: 0, error: 'No valid <svg> items found in pack.' };
    }
    return { cfg: nextCfg, tabId, count };
  } catch {
    return { cfg, count: 0, error: 'Could not parse shape pack JSON.' };
  }
}
