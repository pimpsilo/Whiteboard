/**
 * ADVERSARY A3 · FINDING ND — "Never draw inside a pointermove handler."
 *
 * Oracle clauses (BINDING):
 *  - build prompt §Core #3: "Drain dirty flags in ONE requestAnimationFrame loop. Never draw
 *    inside a `pointermove` handler — coalesce input into the rAF pass (input rate ≠ frame
 *    rate)."
 *  - ARCHITECTURE.md §Rendering: "One rAF loop drains dirty flags; never draw in pointer
 *    events."
 *
 * This is a STRUCTURAL / static assertion (the intent cannot be proven by one unit call; it
 * is a code-shape invariant). We scan the pointer-input and editor sources and require:
 *   (ND-1) pointermove/pointer handlers mutate state and flip dirty flags only — they must NOT
 *          call Renderer.drawScene/drawOverlay (directly or via editor.renderer.*).
 *   (ND-2) the ONLY call sites of drawScene()/drawOverlay() live in the rAF loop (Editor.loop).
 *   (ND-3) the wheel handler likewise marks dirty, never draws.
 *
 * These pass against the current code (good hygiene) and act as a standing regression gate:
 * if a future edit "optimises" by drawing straight from pointermove, CI fails here instead of
 * only showing up as jank under a profiler.
 *
 * Run: cd packages/client && npx vitest run tests/adversary/no_draw_in_pointermove.test.ts
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const CORE = join(HERE, '..', '..', 'src', 'core');
const PSM_SRC = readFileSync(join(CORE, 'PointerStateMachine.ts'), 'utf8');
const EDITOR_SRC = readFileSync(join(CORE, 'Editor.ts'), 'utf8');

/** Strip // line comments and block comments so comment prose never trips the scanner. */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const DRAW_CALL = /\b(drawScene|drawOverlay)\s*\(/;

describe('A3 · ND · drawing happens only in the rAF loop', () => {
  it('[P1][ND-1] PointerStateMachine never calls drawScene/drawOverlay', () => {
    const code = stripComments(PSM_SRC);
    const hits = code.match(new RegExp(DRAW_CALL, 'g')) ?? [];
    expect(
      hits,
      'PointerStateMachine must only flip dirty flags (markScene/markOverlay) and mutate ' +
      'transient state; it must never invoke the renderer directly. build prompt §Core #3.',
    ).toEqual([]);
  });

  it('[P1][ND-1b] PointerStateMachine uses markScene/markOverlay to request frames', () => {
    const code = stripComments(PSM_SRC);
    // Positive invariant: it DOES coalesce via dirty flags (so input != frame rate).
    expect(/markOverlay\s*\(/.test(code) || /markScene\s*\(/.test(code)).toBe(true);
  });

  it('[P1][ND-2] drawScene/drawOverlay are only called from Editor.loop (the rAF pass)', () => {
    const code = stripComments(EDITOR_SRC);
    // Find the loop body and confirm it is the sole caller inside Editor.
    const loopIdx = code.indexOf('loop =');
    expect(loopIdx).toBeGreaterThan(-1);
    const loopBody = code.slice(loopIdx, loopIdx + 400);
    expect(/renderer\.drawScene\s*\(/.test(loopBody)).toBe(true);
    expect(/renderer\.drawOverlay\s*\(/.test(loopBody)).toBe(true);
    expect(/requestAnimationFrame\s*\(/.test(loopBody)).toBe(true);

    // No OTHER draw call anywhere in Editor outside that loop region.
    const outside = code.slice(0, loopIdx) + code.slice(loopIdx + 400);
    const strayDraw = new RegExp(/renderer\.(drawScene|drawOverlay)\s*\(/).test(outside);
    expect(
      strayDraw,
      'Editor must drive rendering exclusively from the single rAF loop; no ad-hoc draw calls.',
    ).toBe(false);
  });

  it('[P1][ND-3] wheel handler marks dirty, never draws', () => {
    const code = stripComments(EDITOR_SRC);
    const wIdx = code.indexOf('onWheel');
    expect(wIdx).toBeGreaterThan(-1);
    const body = code.slice(wIdx, wIdx + 600);
    expect(DRAW_CALL.test(body)).toBe(false);
    expect(/markScene\s*\(\)/.test(body) && /markOverlay\s*\(\)/.test(body)).toBe(true);
  });
});
