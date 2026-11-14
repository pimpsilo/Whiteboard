/**
 * ADVERSARY A4 · SPEC-CONFORMANCE — ratified Checkpoint-0 decisions NOT honored end-to-end,
 * plus connector re-routing (feature 7) correctness.
 *
 * Oracle clauses (BINDING):
 *  - ARCHITECTURE.md §"Ratified contract decisions (Checkpoint 0 — frozen)":
 *      #3 Rotation units: "degrees in Shape.rotation; convert to radians only at the draw call."
 *  - build prompt §Object model: rotation lives in the world transform.
 *  - build prompt §7 Connectors: a connector "binds to an object's snap point and re-routes
 *    automatically when either endpoint moves, scales, or the object is deleted."
 *  - ARCHITECTURE.md §coordinate model: shapeBounds is the "single source of truth for culling,
 *    hit-testing, marquee selection, and export framing."
 *
 * These mix a pure-logic check (D3-1: shared/transform.ts shapeBounds treats rotation as RADIANS,
 * contradicting Decision #3) with static scans. They currently FAIL. No DOM/npm needed.
 *
 * NOTE: packages/shared is FROZEN (Decision #5). D3-1 is therefore a HARD-STOP gate routed through
 * the orchestrator, not a free edit — but the conformance defect is real and must be pinned.
 *
 * Run: cd packages/server && npx vitest run src/__tests__/adversary/decisions_endtoend_static.test.ts
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shapeBounds, portPoint, type Shape, defaultStyle } from '@wb/shared';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(HERE, '..', '..', '..', '..', '..');
const TRANSFORM = readFileSync(join(ROOT, 'packages', 'shared', 'src', 'transform.ts'), 'utf8');
const RENDERER = readFileSync(join(ROOT, 'packages', 'client', 'src', 'core', 'Renderer.ts'), 'utf8');

const mk = (over: Partial<Shape> = {}): Shape => ({
  id: 's', type: 'rect', x: 0, y: 0, width: 100, height: 60, rotation: 0,
  zIndex: 0, parentId: null, style: defaultStyle(), ...over,
});

describe('A4 · ratified decisions honored end-to-end + connector reroute', () => {
  // ─── D3-1 · P1 · rotation is DEGREES (Decision #3) but shapeBounds reads it as RADIANS ───
  it('[P1][D3-1] shapeBounds interprets Shape.rotation as DEGREES, consistent with the draw call', () => {
    // Renderer converts at draw with `(s.rotation * Math.PI) / 180` => rotation is DEGREES.
    // But transform.shapeBounds does `Math.cos(rotation)` / `Math.sin(rotation)` with NO
    // deg→rad conversion, so it treats the SAME field as RADIANS. The two disagree for every
    // rotated shape, so the AABB used for culling / hit-testing / marquee / export framing is
    // WRONG whenever rotation != 0.
    const rendererUsesDegrees = /rotation\s*\*\s*Math\.PI\)?\s*\/\s*180|\*\s*\(?\s*Math\.PI\s*\/\s*180/.test(RENDERER);
    expect(rendererUsesDegrees, '[meta] Renderer should convert degrees→radians at draw').toBe(true);

    // A 90° rotation of a 100×60 box about its centre (50,30) must swap extents to a 60×100 AABB:
    //   x:[20,80], y:[-20,80]. If shapeBounds treats 90 as *radians*, the AABB is garbage.
    const b = shapeBounds(mk({ rotation: 90 }));
    expect(
      Math.abs(b.x0 - 20) < 1e-6 && Math.abs(b.x1 - 80) < 1e-6 &&
      Math.abs(b.y0 + 20) < 1e-6 && Math.abs(b.y1 - 80) < 1e-6,
      'D3-1 (P1): shapeBounds(rotation:90) does not produce the degree-correct AABB {20,-20,80,80}. ' +
        'transform.ts uses Math.cos(rotation)/Math.sin(rotation) with NO deg→rad conversion, while ' +
        'Renderer.ts converts with *Math.PI/180. Decision #3 says rotation is DEGREES everywhere ' +
        'except the draw call — the shared AABB (culling/hit-test/marquee/export) is therefore ' +
        'wrong for every rotated shape. (shared is FROZEN → route fix through the orchestrator.)',
    ).toBe(true);
  });

  // ─── CR-1 · P1 · connector re-routing has NO bound-endpoint rotation/port awareness ───
  it('[P1][CR-1] portPoint re-routing accounts for a bound shape\'s rotation', () => {
    // feature 7: a bound connector must re-route when the endpoint shape MOVES, SCALES or ROTATES.
    // portPoint() computes the cardinal point from the axis-aligned box only and explicitly
    // "ignores rotation" (see transform.ts comment). So a connector bound to the E port of a
    // rotated shape points at the wrong place — the binding visibly detaches under rotation.
    const rotated = mk({ rotation: 90 });
    const pE = portPoint(rotated, 'E');
    const pEunrotated = portPoint(mk({ rotation: 0 }), 'E');
    expect(
      pE.x !== pEunrotated.x || pE.y !== pEunrotated.y,
      'CR-1 (P1): portPoint returns the same point regardless of Shape.rotation (it "ignores ' +
        'rotation"). A connector bound to a rotated shape\'s port does not re-route to the rotated ' +
        'port position, so feature 7 "re-routes automatically when either endpoint … scales" is ' +
        'only partially met (moves: yes; rotation: no).',
    ).toBe(true);
  });

  // ─── D3-2 · P2 · transform.ts documents the degrees contract it then violates ───
  it('[P2][D3-2] transform.ts converts degrees before trig in shapeBounds', () => {
    const body = TRANSFORM.slice(TRANSFORM.indexOf('export function shapeBounds'));
    const fn = body.slice(0, body.indexOf('\n}') + 2);
    const converts = /Math\.PI\s*\/\s*180|\*\s*DEG|toRad/.test(fn);
    expect(
      converts,
      'D3-2 (P2): shapeBounds() calls Math.cos/Math.sin directly on Shape.rotation with no ' +
        'degree→radian conversion, silently assuming radians while the rest of the system (and ' +
        'Decision #3) uses degrees.',
    ).toBe(true);
  });
});
