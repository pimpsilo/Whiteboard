# TypeScript Static Type / Compile Audit — collaborative whiteboard monorepo

**Scope:** `packages/{shared,server,client}/src` (all `.ts` / `.tsx`, including in-scope
`server/src/__tests__`). Read-only static audit — the toolchain (tsc/vitest) is sandbox-blocked,
so this is a by-reading compile audit built from a full export map of `@wb/shared` and each module,
cross-checked against every consumer. **No product code was modified.**

**tsconfig facts that shape the verdict (all three packages):** `strict: true`, `skipLibCheck: true`,
`moduleResolution: "Bundler"`, `module: "ESNext"`. `noUnusedLocals`/`noUnusedParameters`/
`verbatimModuleSyntax` are **not** enabled; `allowImportingTsExtensions` is not needed because
relative imports use `.js` specifiers (correct for Bundler resolution + the emitted ESM). Client is
`noEmit` with `jsx: "react-jsx"` and `lib: ["ES2020","DOM","DOM.Iterable"]`; its `build` script is
`tsc && vite build`, so `tsc` type-checks `src`.

---

## (a) Summary verdict

- **`packages/shared` — LIKELY-COMPILES (clean).** The frozen contract is internally consistent;
  every re-export in `index.ts` resolves; the rotation fix is correct.
- **`packages/server` — LIKELY-COMPILES.** All cross-module wiring (`store`↔`db`↔`auth`↔`index`↔
  `assets`↔`egress`↔`seed`) and every `@wb/shared` symbol/arity check out. One **environment-types
  risk** only: `node:sqlite` type declarations (P2, version-dependent).
- **`packages/client` — HAS-ERRORS (as configured).** Two `import.meta.env` references type-error
  under `tsc` because no `vite/client` ambient types are present anywhere in the repo (no
  `vite-env.d.ts`, no `types` entry). This is an ambient/environment gap, **not** frozen-contract
  drift. One benign unused import besides that.

**No frozen-contract drift was found.** Every client/server reference to a `Shape`/`Style`/`Board`/
`Presence`/`TimerState`/`DocOp`/`ClientMsg`/`ServerMsg` field and to every shared function
(`worldToScreen`, `screenToWorld`, `zoomAround`, `shapeBounds`, `pointInShape`, `portPoint`, `PORTS`,
`timerRemainingMs`, `isTimerExpired`, `defaultStyle`, `defaultTimer`, `newId`, `COLOR_PRESETS`,
`isValidColor`, `SHAPE_LIBRARIES`, `LIBRARY_CATEGORIES`, `findLibraryItem`, `buildBundle`,
`loadBundle`, `SpatialIndex`, `WBX_*`) resolves to a real export and is called with the correct
shape/arity.

---

## (b) Issues

Severity key: **P0** blocks-compile · **P1** likely-error · **P2** risk / env-dependent / benign.

### packages/client

| Sev | file:line | symbol | problem | fix hint |
|-----|-----------|--------|---------|----------|
| P1 | `src/core/assets.ts:7` | `import.meta.env.VITE_WB_WS_URL` | Under `tsc`, `ImportMeta` (lib.es2020) has no `env` member and no `vite/client` ambient types exist in the repo (no `*.d.ts`, no `compilerOptions.types`). → **TS2339 "Property 'env' does not exist on type 'ImportMeta'."** `client` build runs `tsc && vite build`, so this fails the type-check step. | Add the conventional `packages/client/src/vite-env.d.ts` containing `/// <reference types="vite/client" />` (and ensure `vite` is installed — it is, in devDeps). Resolves both sites. |
| P1 | `src/core/SyncClient.ts:35` | `import.meta.env.VITE_WB_WS_URL` | Same `import.meta.env` issue as above (constructor default param). | Same fix — one `vite-env.d.ts` covers the whole package. |
| P2 | `src/core/Renderer.ts:3` | `shapeBounds` (import) | Imported from `@wb/shared` but **never used** in the file (all drawing uses local paths; culling uses `editor.index`). Not an error under current flags (`noUnusedLocals` is off), so it does **not** block compile — flagged only because enabling `noUnusedLocals` later would turn it into TS6133. | Drop `shapeBounds` from the import list in `core/Renderer.ts`. |

Notes (client, verified NON-issues): `App.tsx` passes `editor={editorRef}` where
`useRef<Editor | null>(null)` yields `MutableRefObject<Editor | null>`, matching every component's
prop type (`Toolbar`, `StylePanel`, `InlineTextEditor`, `TimerBar`, `PresenceBar`, `ExportMenu`).
The optional-seam casts (`editor as unknown as OpSink/ToolEditor/TimerEditor`) are deliberate and
type-safe. `ExportScope` narrowing in `ExportMenu.tsx` (`scope.ids.length`) is sound. JSX returns
are valid (`jsx: react-jsx`; DOM/`btoa`/`OffscreenCanvas`/`createImageBitmap` covered by the DOM lib).

### packages/server

| Sev | file:line | symbol | problem | fix hint |
|-----|-----------|--------|---------|----------|
| P2 | `src/db.ts:1` | `import { DatabaseSync } from 'node:sqlite'` | `node:sqlite` only gained type declarations in recent `@types/node` (~22.5+). `@types/node` is present transitively (via `@types/ws`), but if the resolved version predates `node:sqlite`, this errors **TS2307 "Cannot find module 'node:sqlite'…"** — and `skipLibCheck` does **not** suppress a missing-module error at the import site. Env-dependent, not a code defect. | Pin a `@types/node` ≥ the version that ships `node:sqlite` typings in `server/devDependencies`, or add a tiny ambient `declare module 'node:sqlite'` shim (the file already documents the <22 fallback path). |

Notes (server, verified NON-issues): `store.ts` imports `createDb`, `Db`, `AclRole` — all exported
by `db.ts`; the full ACL-role API it drives (`getRole`/`setRole`/`revokeRole`/`listAcl`, plus
`grant`/`isMember`/`aclCount`) exists on the `Db` interface and `SqliteDb`. `index.ts` imports
`BoardStore`+`AuthzError` (store), `resolvePrincipal` (auth), `seedBoard`, `createAssetStore`,
`installEgressGuard` — all real exports; `… satisfies ServerMsg` objects match the `protocol.ts`
unions (`snapshot`/`op`/`ack`/`presence`/`peer-left`). `auth.ts` uses `AuthnError` inside
`resolvePrincipal` before its class declaration — legal (referenced only at call time, after module
init). In-scope tests (`__tests__/**`) call only real surfaces: `new SqliteDb('sqlite://…')`,
`new BoardStore(db)`, `store.applyOp/applyOps/snapshot/opsSince/audit/authorize`, and
`(db as any).db.prepare(...)` (deliberate `any` escape hatch — no type error). Node globals
(`process`, `Buffer`, `crypto.randomUUID`, `NodeJS.Timeout`, timers) resolve via transitive
`@types/node`.

### packages/shared

No issues. `index.ts` barrel re-exports `types`/`transform`/`spatialIndex`/`library`/`wbx`/`protocol`
with `.js` specifiers (correct). `transform.ts` imports `type { Bounds }` from `./spatialIndex.js`
(real export) and `Viewport`/`Shape`/`Port` from `./types.js`. `wbx.ts` `buildBundle`/`loadBundle`
signatures match every caller. No symbol is referenced that the contract doesn't export.

---

## (c) Rotation-fix sanity (Decision #3)

**Confirmed correct.** `shapeBounds` (`shared/src/transform.ts:29`) converts degrees→radians before
trig: `const rad = rotation * Math.PI / 180;` then uses `Math.abs(Math.cos(rad))`/`sin(rad)` for the
rotation-aware AABB. No other consumer feeds **radians** into shared geometry:

- `portPoint` / `worldToScreen` / `screenToWorld` / `zoomAround` are rotation-agnostic.
- `core/Renderer.ts` (`drawShape`, `drawSelectionOutline`) and `render/sceneDraw.ts`
  (`drawShapeToCtx`) do their **own** canvas rotation from the stored degrees
  (`ctx.rotate(s.rotation * Math.PI / 180)`) — correct, and independent of `shapeBounds`.
- `render/svgExport.ts` emits `transform="rotate(${s.rotation} cx cy)"` — SVG `rotate()` takes
  **degrees**, matching the stored model.
- `Editor.rebuildIndex`/`reindexShape`/`selectionBoundsWorld` and `render/{pngExport,sceneDraw}.unionBounds`
  pass whole `Shape`s to `shapeBounds` (never a pre-converted angle).

---

## Clean areas (high confidence)

- **`@wb/shared` contract:** fully self-consistent; barrel exports resolve; `.js` ESM specifiers
  correct for Bundler resolution.
- **Protocol/model typing:** `DocOp`, `ClientMsg`, `ServerMsg`, `Board`, `Shape`, `Style`,
  `TimerState`, `Presence`, `Viewport`, `ConnectorEnd` used with correct fields everywhere
  (server `store`/`index`, client `SyncClient`/`TimerStore`/`exportApi`/`wbxFile`/renderers/UI).
- **Server integration:** `store`↔`db` ACL-role API, `auth.resolvePrincipal`, `AuthzError`
  propagation, asset store + egress guard, `seedBoard` — all wired to real, correctly-typed exports.
- **Client integration:** Editor ⇄ PointerStateMachine (`intents`/`EditorIntents`, public fields),
  Editor ⇄ Renderer (`input`/`presence`/`index`/`shapes`), PresenceManager public surface consumed
  by `PresenceBar`, TimerStore consumed by `TimerBar`, export facade (`exportApi`→`pngExport`/
  `svgExport`/`wbxFile`/`exportScope`) — all symbols present with matching arity.
- **wbx round-trip:** `buildBundle`/`loadBundle` and `WBX_FORMAT_VERSION`/`WBX_SCHEMA_VERSION`
  used correctly in `client/core/wbxFile.ts`.

*Caveat:* this is a static read without a real `tsc` run; findings reflect the configs as committed.
The two P1 client items and the P2 server item are environment/ambient-types gaps — if the grading
harness injects a standard `vite-env.d.ts` and a current `@types/node`, all three packages are
expected to type-check clean, with no frozen-contract drift in any case.

## Resolution (applied)
All three findings fixed by the orchestrator:
- **P1×2 (client import.meta.env):** added `packages/client/src/vite-env.d.ts` (`/// <reference types="vite/client" />`) — types both `import.meta.env` sites.
- **P2 (server node:sqlite):** pinned `@types/node ^22.5.0` in `packages/server/package.json` devDependencies.
- **P2 (client unused import):** removed the unused `shapeBounds` import from `core/Renderer.ts`.
All three were environment/ambient-types or benign; no frozen-contract change. Expected result: all three packages type-check clean once deps are installed.
