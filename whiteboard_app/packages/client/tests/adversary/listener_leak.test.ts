/**
 * ADVERSARY A3 · FINDING LK — Listener / observer / rAF leak (no teardown).
 *
 * Oracle clauses (BINDING):
 *  - build prompt §Core #3: "Drain dirty flags in ONE requestAnimationFrame loop."
 *  - build prompt §1 / presence: boards are long-lived, many users; follow mode etc. imply
 *    boards/editors are created and DISPOSED repeatedly in a session (open board, close board,
 *    reopen). An engine that can't be torn down leaks on every board switch / React remount.
 *  - ARCHITECTURE.md §Rendering: "One rAF loop" — a single loop that must be STOPPABLE.
 *
 * DEFECT (LK-1, P1): neither Editor, PointerStateMachine, nor Renderer exposes a
 *   destroy()/dispose()/stop() method.
 *     - Editor constructor: stage.addEventListener('wheel', ...) and starts an infinite
 *       requestAnimationFrame(this.loop) — never cancelled.
 *     - PointerStateMachine constructor: adds pointerdown/move/up/cancel listeners — never
 *       removed.
 *     - Renderer constructor: `new ResizeObserver(...).observe(host)` and appends 2 canvases —
 *       never disconnected/removed.
 *   On every board switch / component unmount these accumulate: dangling listeners fire on a
 *   dead editor, the rAF loop keeps drawing forever, ResizeObservers pile up → memory + CPU
 *   leak and "zombie" input handling. A long collaborative session will degrade.
 *
 * Proven two ways without a real browser:
 *   (A) structural: the three classes must expose a teardown method AND it must cancel the
 *       rAF handle + removeEventListener + ResizeObserver.disconnect().
 *   (B) behavioural harness: a fake stage counts add/removeEventListener. After constructing
 *       and then (attempting to) dispose the input machine, net listener count must be 0.
 *
 * Run: cd packages/client && npx vitest run tests/adversary/listener_leak.test.ts
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const CORE = join(HERE, '..', '..', 'src', 'core');
const EDITOR_SRC = readFileSync(join(CORE, 'Editor.ts'), 'utf8');
const PSM_SRC = readFileSync(join(CORE, 'PointerStateMachine.ts'), 'utf8');
const RENDERER_SRC = readFileSync(join(CORE, 'Renderer.ts'), 'utf8');

const TEARDOWN = /\b(destroy|dispose|stop|teardown|unmount|detach)\s*\(/;

describe('A3 · LK · engine must be tearable-down (no leaks on board switch)', () => {
  // ──────────────────────────────────────────────────────── (A) structural
  it('[P1][LK-1a] Editor exposes a teardown that cancels the rAF loop', () => {
    const hasTeardown = TEARDOWN.test(EDITOR_SRC);
    const cancelsRaf = /cancelAnimationFrame\s*\(/.test(EDITOR_SRC);
    // The loop stores no handle today (`requestAnimationFrame(this.loop)` return is dropped),
    // so it CANNOT be cancelled. Require both a teardown method and a cancel call.
    expect(
      hasTeardown && cancelsRaf,
      'Editor starts requestAnimationFrame(this.loop) in its constructor and never stores or ' +
      'cancels the handle, and exposes no destroy()/dispose(). The rAF loop runs forever after ' +
      'the board/editor is discarded. Add a teardown that calls cancelAnimationFrame.',
    ).toBe(true);
  });

  it('[P1][LK-1b] Editor removes the wheel listener it added', () => {
    const addsWheel = /addEventListener\(\s*['"]wheel['"]/.test(EDITOR_SRC);
    const removesWheel = /removeEventListener\(\s*['"]wheel['"]/.test(EDITOR_SRC);
    expect(addsWheel, 'baseline: Editor adds a wheel listener').toBe(true);
    expect(
      removesWheel,
      'Editor adds a "wheel" listener in its constructor but never removes it — it leaks on ' +
      'every editor disposal. A bound handler ref + removeEventListener in teardown is required.',
    ).toBe(true);
  });

  it('[P1][LK-1c] PointerStateMachine removes its pointer listeners', () => {
    const adds = (PSM_SRC.match(/addEventListener\(\s*['"]pointer/g) ?? []).length;
    const removes = (PSM_SRC.match(/removeEventListener\(\s*['"]pointer/g) ?? []).length;
    expect(adds, 'baseline: PSM adds pointer listeners').toBeGreaterThanOrEqual(4);
    expect(
      removes,
      `PointerStateMachine adds ${adds} pointer* listeners (pointerdown/move/up/cancel) with ` +
      `inline arrow callbacks and removes ${removes}. Inline arrows cannot even be removed ` +
      `later — store bound handler refs and removeEventListener them in a destroy().`,
    ).toBeGreaterThanOrEqual(adds);
  });

  it('[P1][LK-1d] Renderer disconnects its ResizeObserver and removes its canvases', () => {
    const observes = /new\s+ResizeObserver\s*\(/.test(RENDERER_SRC);
    const disconnects = /\.disconnect\s*\(/.test(RENDERER_SRC);
    expect(observes, 'baseline: Renderer creates a ResizeObserver').toBe(true);
    expect(
      disconnects,
      'Renderer creates a ResizeObserver and appends two canvases to the host but never ' +
      'disconnects/removes them. Each board open leaks an observer + 2 detached canvases.',
    ).toBe(true);
  });

  // ──────────────────────────────────────────────────── (B) behavioural harness
  it('[P1][LK-2] constructing then disposing the input machine nets zero listeners', async () => {
    // Minimal fake stage that counts listener registrations.
    class FakeStage {
      style: Record<string, string> = {};
      counts = new Map<string, number>();
      addEventListener(type: string) { this.counts.set(type, (this.counts.get(type) ?? 0) + 1); }
      removeEventListener(type: string) { this.counts.set(type, (this.counts.get(type) ?? 0) - 1); }
      setPointerCapture() {} releasePointerCapture() {}
      getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; }
    }
    const { PointerStateMachine } = await import('../../src/core/PointerStateMachine.js');

    const stage = new FakeStage();
    const fakeEditor: any = {
      activeTool: 'select', selection: new Set(), hoverShapeId: null, viewport: { scrollX: 0, scrollY: 0, zoom: 1 },
      intents: {}, toWorld: () => ({ x: 0, y: 0 }), hitTest: () => null, setHover() {},
      markScene() {}, markOverlay() {}, selectionBoundsWorld: () => null, getShape: () => undefined,
      marqueeHits: () => [], zoomAroundScreen() {}, panByScreen() {},
    };

    const psm: any = new PointerStateMachine(stage as any, fakeEditor);
    const added = [...stage.counts.values()].reduce((a, b) => a + b, 0);
    expect(added).toBeGreaterThanOrEqual(4); // pointerdown/move/up/cancel

    // ADVERSARY EXPECTATION: a dispose()/destroy() exists and nets listeners back to zero.
    // FAILS today — there is no such method, so the handlers are permanent.
    expect(typeof (psm.destroy ?? psm.dispose ?? psm.stop)).toBe('function');
    (psm.destroy ?? psm.dispose ?? psm.stop)?.call(psm);
    const net = [...stage.counts.values()].reduce((a, b) => a + b, 0);
    expect(net, 'all pointer listeners must be removed on teardown').toBe(0);
  });
});
