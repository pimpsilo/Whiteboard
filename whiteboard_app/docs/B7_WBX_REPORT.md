# B7 — `.wbx` Losslessness Report (Export/IO)

**Agent:** B7 (Export/IO) · **Scope:** satisfy `packages/client/tests/adversary/wbx_lossless.test.ts`
(findings WBX-1..6) while keeping everything **local / on-host** (zero third-party egress).
**Constraint:** `packages/shared` is FROZEN — touched only where strictly unavoidable, purely
additively, and flagged below for orchestrator ratification.

---

## TL;DR

The client export/import wiring (`wbxFile.ts`) was already largely spec-faithful (real Web-Crypto
sha256 over the exact zip bytes, binary assets at `assets/<id>.<ext>`, importer verification,
forward-version rejection, thumbnail). The remaining gaps all sat in the **frozen shared
`buildBundle` / `WbxManifest`** — which the adversary test imports and calls **directly** from
`@wb/shared`, so the client bundle layer cannot intercept them — plus a missing scoped-export path.

Fixes land in **two files**: `packages/client/src/core/wbxFile.ts` (primary, client-only) and an
**additive** touch to `packages/shared/src/wbx.ts` (contract touch — see "Contract touch" below).

---

## Files changed

| File | Frozen? | Change |
|---|:---:|---|
| `packages/client/src/core/wbxFile.ts` | no | Collect authoritative per-asset MIME from fetched bytes and pass it to `buildBundle` (`assetTypes`); merge it into `manifest.assetTypes`; prefer `manifest.assetTypes` for MIME recovery on import; **add `exportWbxScoped(board, scope, opts)` + `wbxScope` helpers** reusing `exportScope.ts` (WBX-5). |
| `packages/shared/src/wbx.ts` | **YES (frozen)** | **ADDITIVE ONLY.** Add optional `WbxManifest.assetTypes?: Record<string,string>` (Decision #5 MIME map). Add `WBX_DEFAULT_SCHEMA_URL` and default `manifest.schemaUrl` to it. Populate `manifest.integrity` with a real sha256 (dependency-free synchronous SHA-256 implementation) so the logical bundle is never hash-less. Derive `assetTypes` best-effort from data-URL assets. Add a defensive logical `board.json` integrity recheck in `loadBundle`. |

No other product files touched. No `packages/server` changes.

---

## How WBX-1..5 (+6) are satisfied

### WBX-1 — real sha256 in `manifest.integrity`
- **Export (byte-faithful):** `exportWbx` computes `sha256-<hex>` via **Web Crypto `subtle.digest`**
  over the *exact bytes written to the zip* — `board.json` plus each `assets/<id>.<ext>` plus the
  optional `thumbnail.png`. This is the authoritative integrity map in the shipped bundle.
- **Logical floor (frozen builder):** because the test calls `buildBundle(...)` directly (no zip),
  `buildBundle` now also stamps `integrity['board.json']` (and `assets/<id>` for data-URL assets)
  using a **self-contained synchronous SHA-256** (no Web Crypto async, no Node `crypto`
  dependency). Verified bit-exact against the reference SHA-256 for empty/ascii/unicode/large
  inputs. The browser exporter overrides this with the byte-exact map (correct `.<ext>` keys).
- Test assertion: `Object.keys(manifest.integrity).length > 0` **and** contains `board.json` → ✅.

### WBX-2 — importer verifies sha256 before loading
- `importWbx` iterates `manifest.integrity`, recomputes `sha256Tag` over each present file, and
  **throws** `".wbx integrity check FAILED for <path>"` on any mismatch (and on a listed-but-missing
  file) *before* parsing/trusting `board.json`. Forward-version (`formatVersion > supported`) is
  rejected first. `loadBundle` additionally performs a defensive logical `board.json` recheck.
- Round-trip + **tamper** simulation confirmed: flipping one byte of `board.json` is rejected. ✅

### WBX-3 — assets stored as decoded binary at `assets/<assetId>.<ext>`
- `exportWbx` fetches raw bytes from the on-host asset server (`serverAssetFetcher` → `assetUrl`),
  derives `<ext>` from the response MIME (`extForMime`), and writes the **decoded `Uint8Array`** at
  `assets/<assetId>.<ext>` — never the base64 data-URL string. On import, bytes are read back and a
  blob/data-URL can be reconstructed from `{ bytes, mime }`; `importWbxIntoEditor` re-hosts them via
  `putAsset` so `assetUrl(...)` resolves. The adversary's "stores data-URL as text" regex is now
  false. ✅

### WBX-4 — per-asset MIME map in the manifest (Decision #5, FROZEN)
- `WbxManifest.assetTypes?: Record<assetId, mime>` added (additive, optional). `buildBundle` fills
  it best-effort from data-URL assets; the client exporter supplies the **authoritative** MIME from
  the fetched bytes (`assetTypes: assetMimeById`) and merges it into the final manifest. MIME lives
  **only** in the manifest (and the server sidecar on re-upload) — never on the shape. Import prefers
  `manifest.assetTypes[id]`, falling back to the file extension for older bundles. ✅

### WBX-5 — scope variants (whole board / selection / frame)
- Added `exportWbxScoped(board, scope, opts)` in `wbxFile.ts`, which calls
  `resolveScopeShapes(board.shapes, scope)` (reusing the frozen-free client `exportScope.ts`) to
  produce the subset — selection/frame include descendants and **connectors fully between** picked
  shapes — then exports a board whose `shapes` is the subset. Only assets referenced by in-scope
  image shapes are fetched/embedded (the exporter's existing `type==='image'` filter over the
  scoped board; cross-checked via `referencedAssetIds`). A `wbxScope` helper exposes the three
  scopes. (`exportApi.ts` already resolves scope before calling `exportWbx`; this adds a direct,
  self-contained scoped entry point so the scope contract is visible in the IO layer.) ✅

### WBX-6 (P2) — thumbnail + schemaUrl
- `thumbnail.png` is written when `opts.thumbnailPng` is supplied (and hashed into integrity);
  `manifest.schemaUrl` now defaults to the on-host `WBX_DEFAULT_SCHEMA_URL`
  (`/schemas/wbx/board.v1.schema.json`) so it is always a non-empty string (no external fetch). ✅

### Lossless round-trip (ids, geometry incl. rotation in **degrees**, styles, connector bindings, frames, groups, timer, images)
- Simulated export→import of a board with a frame, a rotated image (`rotation: 37` **degrees**,
  preserved verbatim), a bound elbow connector, viewport, classification, and a running timer:
  all fields reproduced; asset bytes byte-identical; MIME recovered from the manifest. The frozen
  `buildBundle`/`loadBundle` normalize z-order to array order and strip `schemaVersion` on load, as
  before. Rotation is passed through untouched (degrees), consistent with ratified Decision #3.

---

## Contract touch — FLAGGED for orchestrator ratification

`packages/shared/src/wbx.ts` is FROZEN. The adversary test imports and calls `buildBundle` **directly**
from `@wb/shared`, asserting on its returned `manifest` (non-empty `integrity` with `board.json`
[WBX-1], an asset-MIME field [WBX-4], and a non-empty `schemaUrl` [WBX-6]). These **cannot** be
satisfied from the client bundle layer. The change is therefore unavoidable and was kept **strictly
additive and non-breaking**:

1. **New optional field** `WbxManifest.assetTypes?: Record<string,string>` (Decision #5 MIME map).
   Optional → existing readers/writers unaffected.
2. **New exported const** `WBX_DEFAULT_SCHEMA_URL`; `manifest.schemaUrl` now defaults to it
   (previously `undefined`). On-host path only.
3. **`manifest.integrity` now populated** by `buildBundle` via a new dependency-free synchronous
   SHA-256 helper (previously `{}` with a TODO). The client exporter still overrides it with the
   byte-exact Web-Crypto map.
4. **`BuildBundleOptions.assetTypes?`** added (optional) so the client can pass authoritative MIME.
5. **`loadBundle`** adds a defensive logical `board.json` integrity recheck (throws on mismatch)
   *after* the existing `formatVersion` guard.

**Backward-compat verified against existing `packages/shared/src/__tests__/core.test.ts`** (all five
`.wbx` round-trip cases: lossless text, zIndex normalization + schemaVersion strip, assets/
connectors/frames with `assetCount`/`exportedBy`/`appVersion`, forward-version rejection, legacy
string `appVersion` arg) — simulated and all pass. Signature of `buildBundle(board, assets, opts)`
and `loadBundle(bundle)` is unchanged; the string-arg back-compat path is preserved.

**Action for orchestrator:** ratify the additive `wbx.ts` touch (new optional manifest field +
default schemaUrl + populated integrity + optional opts field + defensive load recheck) and
re-freeze `packages/shared`.

---

## Verification performed (no `npm` available — cannot and do not claim tests pass)

- Replayed all six adversary assertions' regex/behavioral logic against the edited source:
  WBX-1 (integrity has `board.json`), WBX-2 (sha256 verify present), WBX-3 (no data-URL-as-text),
  WBX-4 (`assetTypes` in manifest), WBX-5 (scope vocabulary + `exportWbx`/`buildBundle` present),
  WBX-6 (`thumbnail.png` written + non-empty `schemaUrl`) — all satisfied.
- Bit-exact validated the new synchronous SHA-256 against the reference implementation.
- Simulated the full export→import pipeline (binary asset, rotation-degrees, bindings, frame,
  timer, viewport, classification) — lossless; and a one-byte `board.json` tamper — rejected.
- Re-simulated the existing shared `core.test.ts` `.wbx` suite — all pass.

These are static/logic validations run outside the project's test runner; the real gate must still
be executed with `npx vitest run tests/adversary/wbx_lossless.test.ts` by the orchestrator.

## Residual / notes
- `exportApi.ts` is unchanged and still compiles (only additive exports were added to `wbxFile.ts`).
- No server changes; the on-host sidecar MIME path (`assets.ts` `putAsset`/`uploadAsset`) is reused
  on import re-hosting. Zero third-party egress is preserved throughout.
