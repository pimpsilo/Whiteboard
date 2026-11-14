import { describe, it, expect } from 'vitest';
import {
  zoomAround, screenToWorld, worldToScreen, clampZoom, MIN_ZOOM, MAX_ZOOM,
  shapeBounds, portPoint,
} from '../transform.js';
import { SpatialIndex, intersects, contains } from '../spatialIndex.js';
import { buildBundle, loadBundle, WBX_FORMAT_VERSION } from '../wbx.js';
import {
  defaultStyle, defaultTimer, timerRemainingMs, isValidColor, newId,
  type Board, type Shape,
} from '../index.js';
import { findLibraryItem, allLibraryKinds } from '../library.js';

const mkShape = (over: Partial<Shape> = {}): Shape => ({
  id: 's1', type: 'rect', x: 0, y: 0, width: 100, height: 60, rotation: 0,
  zIndex: 0, parentId: null, style: defaultStyle(), ...over,
});

describe('zoom-to-cursor', () => {
  it('keeps the world point under the cursor pinned', () => {
    const vp = { scrollX: 0, scrollY: 0, zoom: 1 };
    const before = screenToWorld(vp, 300, 200);
    const next = zoomAround(vp, 300, 200, 2);
    const after = screenToWorld(next, 300, 200);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });

  it('pins the anchor even from a scrolled/zoomed start (no drift)', () => {
    const vp = { scrollX: 137.5, scrollY: -42.25, zoom: 0.8 };
    const before = screenToWorld(vp, 512, 361);
    const next = zoomAround(vp, 512, 361, 3.7);
    const after = screenToWorld(next, 512, 361);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
    expect(next.zoom).toBeCloseTo(3.7, 6);
  });

  it('clamps zoom to [MIN_ZOOM, MAX_ZOOM]', () => {
    const vp = { scrollX: 0, scrollY: 0, zoom: 1 };
    expect(zoomAround(vp, 10, 10, 1000).zoom).toBe(MAX_ZOOM);
    expect(zoomAround(vp, 10, 10, 0.0001).zoom).toBe(MIN_ZOOM);
    expect(clampZoom(50)).toBe(MAX_ZOOM);
    expect(clampZoom(0)).toBe(MIN_ZOOM);
  });

  it('worldToScreen and screenToWorld are inverses', () => {
    const vp = { scrollX: 20, scrollY: 30, zoom: 1.5 };
    const s = worldToScreen(vp, 200, 150);
    const w = screenToWorld(vp, s.x, s.y);
    expect(w.x).toBeCloseTo(200, 6);
    expect(w.y).toBeCloseTo(150, 6);
  });
});

describe('shape geometry', () => {
  it('shapeBounds is the plain box when unrotated', () => {
    expect(shapeBounds(mkShape())).toEqual({ x0: 0, y0: 0, x1: 100, y1: 60 });
  });
  it('shapeBounds grows the AABB under rotation', () => {
    const b = shapeBounds(mkShape({ rotation: 90 })); // Decision #3: rotation in DEGREES
    // 90° rotation about center swaps extents: width 60, height 100 around center (50,30)
    expect(b.x0).toBeCloseTo(20, 6);
    expect(b.x1).toBeCloseTo(80, 6);
    expect(b.y0).toBeCloseTo(-20, 6);
    expect(b.y1).toBeCloseTo(80, 6);
  });
  it('portPoint returns cardinal + center points', () => {
    const s = mkShape();
    expect(portPoint(s, 'N')).toEqual({ x: 50, y: 0 });
    expect(portPoint(s, 'S')).toEqual({ x: 50, y: 60 });
    expect(portPoint(s, 'E')).toEqual({ x: 100, y: 30 });
    expect(portPoint(s, 'W')).toEqual({ x: 0, y: 30 });
    expect(portPoint(s, 'C')).toEqual({ x: 50, y: 30 });
  });
});

describe('spatial index', () => {
  it('returns only shapes intersecting the query area', () => {
    const idx = new SpatialIndex(100);
    idx.insert('a', { x0: 0, y0: 0, x1: 50, y1: 50 });
    idx.insert('b', { x0: 1000, y0: 1000, x1: 1050, y1: 1050 });
    expect(idx.query({ x0: -10, y0: -10, x1: 60, y1: 60 })).toEqual(['a']);
  });

  it('spans shapes that cross many cells and dedupes results', () => {
    const idx = new SpatialIndex(100);
    idx.insert('big', { x0: 0, y0: 0, x1: 950, y1: 950 }); // spans 10x10 cells
    const hits = idx.query({ x0: 400, y0: 400, x1: 420, y1: 420 });
    expect(hits).toEqual(['big']);
  });

  it('move updates cell membership (no stale ghosts)', () => {
    const idx = new SpatialIndex(100);
    idx.insert('a', { x0: 0, y0: 0, x1: 10, y1: 10 });
    idx.move('a', { x0: 5000, y0: 5000, x1: 5010, y1: 5010 });
    expect(idx.query({ x0: -10, y0: -10, x1: 100, y1: 100 })).toEqual([]);
    expect(idx.query({ x0: 4990, y0: 4990, x1: 5020, y1: 5020 })).toEqual(['a']);
  });

  it('queryContained enforces full containment (marquee select)', () => {
    const idx = new SpatialIndex(100);
    idx.insert('inside', { x0: 10, y0: 10, x1: 40, y1: 40 });
    idx.insert('straddle', { x0: 90, y0: 90, x1: 200, y1: 200 });
    const area = { x0: 0, y0: 0, x1: 100, y1: 100 };
    expect(idx.query(area).sort()).toEqual(['inside', 'straddle']);
    expect(idx.queryContained(area)).toEqual(['inside']);
  });

  it('remove / has / size / clear behave', () => {
    const idx = new SpatialIndex(100);
    idx.insert('a', { x0: 0, y0: 0, x1: 10, y1: 10 });
    expect(idx.has('a')).toBe(true);
    expect(idx.size).toBe(1);
    idx.remove('a');
    expect(idx.has('a')).toBe(false);
    expect(idx.size).toBe(0);
    idx.insert('b', { x0: 0, y0: 0, x1: 1, y1: 1 });
    idx.clear();
    expect(idx.size).toBe(0);
  });

  it('intersects and contains helpers', () => {
    expect(intersects({ x0: 0, y0: 0, x1: 10, y1: 10 }, { x0: 5, y0: 5, x1: 15, y1: 15 })).toBe(true);
    expect(intersects({ x0: 0, y0: 0, x1: 10, y1: 10 }, { x0: 20, y0: 20, x1: 30, y1: 30 })).toBe(false);
    expect(contains({ x0: 0, y0: 0, x1: 100, y1: 100 }, { x0: 10, y0: 10, x1: 20, y1: 20 })).toBe(true);
    expect(contains({ x0: 0, y0: 0, x1: 100, y1: 100 }, { x0: 10, y0: 10, x1: 200, y1: 20 })).toBe(false);
  });
});

describe('.wbx round-trip', () => {
  it('reproduces the board model losslessly', () => {
    const board: Board = {
      id: 'b1', name: 'Test', classification: null,
      shapes: [mkShape({ id: 's1', type: 'sticky', text: 'hi', width: 150, height: 120 })],
      timer: defaultTimer(),
    };
    const bundle = buildBundle(board, {});
    const back = loadBundle(bundle);
    expect(back.shapes[0].text).toBe('hi');
    expect(back.shapes.length).toBe(1);
  });

  it('normalizes zIndex to array order and strips schemaVersion on load', () => {
    const board: Board = {
      id: 'b2', name: 'Z', classification: null,
      shapes: [
        mkShape({ id: 'a', zIndex: 99 }),
        mkShape({ id: 'b', zIndex: 5 }),
        mkShape({ id: 'c', zIndex: 50 }),
      ],
      timer: defaultTimer(),
    };
    const bundle = buildBundle(board, {});
    expect(bundle.shapes.map((s) => s.zIndex)).toEqual([0, 1, 2]);
    expect(bundle.board.schemaVersion).toBe(1);
    const back = loadBundle(bundle);
    // round-tripped Board has no leaked schemaVersion field
    expect((back as any).schemaVersion).toBeUndefined();
    expect(back.shapes.map((s) => s.id)).toEqual(['a', 'b', 'c']);
  });

  it('carries image assets by reference and preserves connectors/frames', () => {
    const board: Board = {
      id: 'b3', name: 'Assets', classification: 'Company Confidential',
      shapes: [
        mkShape({ id: 'frame1', type: 'frame', name: 'Section A' }),
        mkShape({ id: 'img1', type: 'image', assetId: 'asset-xyz', parentId: 'frame1' }),
        mkShape({ id: 'c1', type: 'connector', from: { shapeId: 'img1', port: 'E' },
          to: { shapeId: 'frame1', port: 'W' }, routing: 'elbow', label: 'flows' }),
      ],
      timer: defaultTimer(),
    };
    const assets = { 'asset-xyz': 'data:image/png;base64,AAAA' };
    const bundle = buildBundle(board, assets, { exportedBy: 'Alice', appVersion: '1.2.3' });
    expect(bundle.manifest.assetCount).toBe(1);
    expect(bundle.manifest.exportedBy).toBe('Alice');
    expect(bundle.manifest.appVersion).toBe('1.2.3');
    const back = loadBundle(bundle);
    expect(back.classification).toBe('Company Confidential');
    expect(back.shapes.find((s) => s.id === 'img1')!.assetId).toBe('asset-xyz');
    const conn = back.shapes.find((s) => s.id === 'c1')!;
    expect(conn.from!.port).toBe('E');
    expect(conn.routing).toBe('elbow');
    // assets survive the logical round-trip
    expect(bundle.assets['asset-xyz']).toBe(assets['asset-xyz']);
  });

  it('rejects a bundle whose formatVersion is newer than supported', () => {
    const board: Board = { id: 'b4', name: 'Future', classification: null,
      shapes: [], timer: defaultTimer() };
    const bundle = buildBundle(board, {});
    bundle.manifest.formatVersion = WBX_FORMAT_VERSION + 1;
    expect(() => loadBundle(bundle)).toThrow(/newer than supported/);
  });

  it('accepts legacy string appVersion arg (back-compat)', () => {
    const board: Board = { id: 'b5', name: 'Legacy', classification: null,
      shapes: [], timer: defaultTimer() };
    const bundle = buildBundle(board, {}, '9.9.9');
    expect(bundle.manifest.appVersion).toBe('9.9.9');
  });
});

describe('timer sync', () => {
  it('derives remaining from endsAt while running', () => {
    const now = 1_000_000;
    const t = { durationMs: 60000, endsAt: now + 25000, state: 'running' as const, remainingMs: 60000 };
    expect(timerRemainingMs(t, now)).toBe(25000);
  });
  it('never goes negative once expired', () => {
    const now = 1_000_000;
    const t = { durationMs: 60000, endsAt: now - 5000, state: 'running' as const, remainingMs: 60000 };
    expect(timerRemainingMs(t, now)).toBe(0);
  });
  it('uses stored remainingMs when paused/idle', () => {
    const t = { durationMs: 60000, endsAt: null, state: 'paused' as const, remainingMs: 42000 };
    expect(timerRemainingMs(t, 1_000_000)).toBe(42000);
  });
  it('defaultTimer is idle with full remaining', () => {
    const t = defaultTimer(120000);
    expect(t.state).toBe('idle');
    expect(t.remainingMs).toBe(120000);
    expect(t.endsAt).toBeNull();
  });
});

describe('style helpers', () => {
  it('isValidColor accepts #hex and rgb()/rgba(), rejects junk', () => {
    expect(isValidColor('#fff')).toBe(true);
    expect(isValidColor('#ffffff')).toBe(true);
    expect(isValidColor('#ff000080')).toBe(true);
    expect(isValidColor('rgb(255, 0, 0)')).toBe(true);
    expect(isValidColor('rgba(0,0,0,0.5)')).toBe(true);
    expect(isValidColor('red')).toBe(false);
    expect(isValidColor('#12')).toBe(false);
    expect(isValidColor('')).toBe(false);
  });
  it('defaultStyle applies overrides', () => {
    expect(defaultStyle({ fill: '#000' }).fill).toBe('#000');
    expect(defaultStyle().strokeStyle).toBe('solid');
  });
  it('newId produces unique prefixed ids', () => {
    const a = newId('s'), b = newId('s');
    expect(a).not.toBe(b);
    expect(a.startsWith('s_')).toBe(true);
  });
});

describe('shape libraries', () => {
  it('findLibraryItem resolves a known kind', () => {
    expect(findLibraryItem('vsm_process')?.label).toBe('Process');
    expect(findLibraryItem('nope')).toBeUndefined();
  });
  it('allLibraryKinds is deduplicated and non-empty', () => {
    const kinds = allLibraryKinds();
    expect(kinds.length).toBeGreaterThan(0);
    expect(new Set(kinds).size).toBe(kinds.length);
  });
});
