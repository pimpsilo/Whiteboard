# A3 — Rendering / Performance Red-Team Findings

**Adversary:** A3 (Rendering/Performance)
**Scope:** `packages/client/src/core/{Renderer,Editor,PointerStateMachine}.ts` + shared `transform.ts` / `spatialIndex.ts`
**Oracles:** `artifacts/collaborative_whiteboard_build_prompt.md` (§Core #2, #3, #4), `whiteboard_app/docs/ARCHITECTURE.md` (coordinate model, Rendering)
**Method:** Failing/regression-gate **vitest** files under `packages/client/tests/adversary/`. I could not run `npm`; tests are written to be runnable and are **not** claimed to pass. Each file states its run command.

> How to run (per file):
> `cd packages/client && npx vitest run tests/adversary/<file>.test.ts`
> (requires a vitest config + `@wb/shared` resolution; the behavioural leak probe `LK-2` imports the compiled `PointerStateMachine.js`.)

---

## Findings

| ID | Severity | Clause | Test (name / file) | One-line description |
|----|----------|--------|--------------------|----------------------|
| **CU-1** | **P1** | build prompt §Core #4 ("frame cost must scale with visible shapes, not total"); ARCHITECTURE §Rendering ("culling … keeps frames O(visible)"); Renderer's own comment "O(visible), not O(total)" | `CU-1a/1b/1c` in `culling_o_visible.test.ts` | `Renderer.drawScene` queries the index for `visible` but then iterates the **entire** `this.editor.shapes` array and filters with `visible.has(id)` → **O(total) per frame**. At 50k shapes / ~12 visible it still touches 50k ids every frame. Must iterate the index result. |
| **LK-1** | **P1** | build prompt §Core #3 ("ONE requestAnimationFrame loop"); boards are long-lived & reopened (presence/follow-mode) | `LK-1a/1b/1c/1d`, `LK-2` in `listener_leak.test.ts` | No `destroy()/dispose()` anywhere. `Editor` starts `requestAnimationFrame(this.loop)` (handle dropped, never `cancelAnimationFrame`) + adds a `wheel` listener; `PointerStateMachine` adds 4 pointer listeners via **inline arrows** (unremovable); `Renderer` creates a `ResizeObserver` + appends 2 canvases — none are torn down. Every board switch / remount leaks listeners, observers, and a zombie rAF loop. |
| **ZD-4** | **P1** | build prompt §Core #2 ("one source of truth … any sideways drift on zoom is a defect") | `ZD-4` in `zoom_cursor_drift.test.ts` | **Anchor-origin inconsistency:** `Editor.onWheel` anchors zoom at `e.offsetX/offsetY` (padding-box relative) while `PointerStateMachine.stagePoint` uses `clientX − getBoundingClientRect().left` (border-box relative). With any CSS border/padding on the stage, wheel-zoom and pinch-zoom pin **different** world points → drift. One transform path requires one anchor-origin convention. |
| **DPR-2** | **P2** | build prompt §Core #3 ("make all canvases device-pixel-ratio aware or Retina users get blur"); ARCHITECTURE §Rendering ("DPR-aware canvases") | `DPR-2` in `dpr_awareness.test.ts` | `devicePixelRatio` is sampled **once** inside `resize()`, invoked only by a `ResizeObserver` on element size. Moving the window to a different-DPI monitor or changing browser zoom changes DPR **without** a size change, so the backing store is never re-rasterized → blur/aliasing. No `matchMedia('(resolution: Ndppx)')` or `window` `resize` DPR listener exists. |

---

## Regression gates (written to PASS against current code; fail on future regressions)

| ID | Clause | Test (name / file) | What it locks |
|----|--------|--------------------|---------------|
| **ZD-1/2/3** | §Core #2; ARCHITECTURE coordinate model | `zoom_cursor_drift.test.ts` | The shared `zoomAround` keeps the world point under a **fixed** screen anchor pinned (< 1e-6 px) across 60+ successive zoom steps, across both clamp boundaries `[0.05, 20]`, and for off-center anchors. Accumulated-drift guard. |
| **CU-1c** | §Core #4 (shared index) | `culling_o_visible.test.ts` | `SpatialIndex.query` is the single source of the visible set (guards against a bespoke bbox cull replacing the shared index). |
| **DPR-1a/1b/1c** | §Core #3 | `dpr_awareness.test.ts` | Backing store = `round(cssPx * dpr)` and the 2D context is pre-scaled via `setTransform(dpr,0,0,dpr,0,0)`. |
| **ND-1/1b/2/3** | §Core #3 ("never draw inside a pointermove handler"); ARCHITECTURE ("never draw in pointer events") | `no_draw_in_pointermove.test.ts` | `PointerStateMachine` never calls `drawScene/drawOverlay` (only `markScene/markOverlay`); the **only** draw call sites are inside `Editor.loop` (the rAF pass); `onWheel` marks dirty, never draws. Catches a future "optimisation" that draws straight from input. |

---

## Test files

- `zoom_cursor_drift.test.ts` — ZD-1..3 (pass/gate), **ZD-4 (P1, FAILS)**
- `culling_o_visible.test.ts` — **CU-1a/1b (P1, FAIL)**, CU-1c (gate)
- `dpr_awareness.test.ts` — DPR-1a/1b/1c (gate), **DPR-2 (P2, FAILS)**
- `no_draw_in_pointermove.test.ts` — ND-1..3 (pass/gate)
- `listener_leak.test.ts` — **LK-1a/1b/1c/1d, LK-2 (P1, FAIL)**

## Expected status at time of writing (static-verified against source, not executed)

- **FAIL (defects exposed):** CU-1a, CU-1b, ZD-4, DPR-2, LK-1a, LK-1b, LK-1c, LK-1d, LK-2
- **PASS (regression gates):** ZD-1, ZD-2, ZD-3, CU-1c, DPR-1a/b/c, ND-1/1b/2/3, meta checks

Severity key: **P0** = data loss / security / egress; **P1** = core architectural contract broken (perf scaling, resource leak, coordinate correctness); **P2** = degraded UX under specific conditions.
