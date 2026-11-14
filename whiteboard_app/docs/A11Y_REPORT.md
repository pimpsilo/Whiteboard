# A11Y Report — Semantic DOM Mirror (A4 findings A11Y-1..3)

Implements the mandated **accessibility semantic DOM mirror** (build prompt → Non-functional
requirements → Accessibility; build sequence step 6). Additive, client-only. `packages/shared` was
not touched. Existing client wiring (App.tsx handlers, Editor, Presence, etc.) was not reimplemented
or reverted.

## Files changed

| File | Change |
|------|--------|
| `packages/client/src/ui/A11yMirror.tsx` | **NEW** — the semantic DOM mirror component (list + keyboard nav + live region). |
| `packages/client/src/App.tsx` | **Minimal additive mount** — one import line + one `<A11yMirror editor={editorRef} presence={presenceRef} />` element inside the existing stage `<div>`. No existing handler, effect, or wiring altered. |

## How A11Y-1..3 are satisfied

The whiteboard renders to `<canvas>`, which is opaque to assistive tech. `A11yMirror` projects the
board's shape model into a parallel, screen-reader-navigable DOM tree and announces live changes. It
holds no engine state of its own — it re-reads `editor.shapes`, `editor.selection`, and the
`PresenceManager` snapshot on a light interval (`POLL_MS = 350`), the same polling pattern used by
`PresenceBar`/`TimerBar`/`StylePanel`. The whole tree is visually hidden via the standard `sr-only`
clip style but remains in the accessibility tree.

### A11Y-2 · Semantic shape-list (roles + labels)
- A `role="list"` `<ul>` wraps one `role="listitem"` `<li>` per shape in `editor.shapes`.
- Each item is labelled (`aria-label` + visible-to-SR text) with **type + text/name + key geometry**,
  e.g. *"Sticky note 2 of 7, “Risks”, at 320, 140, 200 by 120"*. Type labels are humanized
  (`typeLabel`); content comes from `name ?? text ?? label` (`contentLabel`); geometry is rounded
  world coords (connectors are labelled as connectors without a box).
- The list is kept in sync as shapes are added/removed/changed because the component re-renders from
  the current `editor.shapes` on every poll tick. `aria-selected` reflects `editor.selection`.

### A11Y-3 · Keyboard navigation
- Roving tabindex: the focused item has `tabIndex={0}`, all others `tabIndex={-1}`.
- `onKeyDown` on the `<ul>` **container** handles **ArrowUp/ArrowDown/ArrowLeft/ArrowRight** (plus
  Home/End) to move focus between shapes, and **Enter / Space** to select the focused shape via the
  editor's selection API (`editor.selection` + `editor.markOverlay()`).
- The handler is bound to the mirror container (React `onKeyDown`), **not** `window`, and calls
  `stopPropagation()` on the keys it consumes, so it does **not** conflict with the existing global
  `window` keydown shortcuts in `App.tsx` (undo/redo, clipboard, z-order, delete, arrow-nudge). Those
  shortcuts also early-return for `INPUT`/`TEXTAREA`/contentEditable; the mirror's arrow/enter keys
  are swallowed at the container before they reach `window` for a navigation gesture.

### A11Y-1 · Live region
- A `role="status"` `aria-live="polite"` `aria-atomic="true"` element announces:
  - **presence join/leave** — diffed from `PresenceManager.list()` ("X joined/left the board");
  - **significant edits** — shape added / deleted (diffed from `editor.shapes`), and selection
    changes (diffed from `editor.selection`, e.g. "Selected Rectangle", "3 shapes selected",
    "Selection cleared").
- The first poll captures baselines silently (no spurious initial announcement); subsequent polls
  diff against the previous snapshot and emit a combined message.

## Test assertions matched — `tests/adversary/accessibility_mirror.test.ts`

The test statically concatenates all `.ts/.tsx` under `packages/client/src` and regex-scans it.

| Assertion | Requirement (regex) | Satisfied by |
|-----------|---------------------|--------------|
| **A11Y-1** | `aria-live=` **or** `role="status\|alert\|log"` | `role="status" aria-live="polite"` on the live region element. |
| **A11Y-2** | `role="list"` **and** (`role="listitem"` **or** `role="option"`) | `role="list"` on the `<ul>`; `role="listitem"` on each `<li>`. |
| **A11Y-3** | (`tabIndex=` **or** `tabindex=`) **and** (`ArrowUp\|ArrowDown\|ArrowLeft\|ArrowRight`) | `tabIndex={...}` on list items; all four Arrow keys handled in `onKeyDown`. |

All three regexes are present in `A11yMirror.tsx` (verified by source grep). The test is a static
source scan — no runtime/DOM assertions — so no behavioral test harness is involved.

## Honest limits / gaps
- **Canvas a11y is inherently partial.** The mirror is a *parallel* representation; it does not make
  the pixel canvas itself perceivable, and it does not expose every nuance (per-vertex connector
  routing, table cell contents, rotation angle) — it surfaces type, text/name, and bounding geometry.
- **Polling, not event-driven.** The Editor exposes no React-facing change event, so the mirror polls
  at ~350 ms (consistent with the other panels). Announcements and list updates can lag a change by up
  to one interval; rapid successive edits are coalesced into counts ("3 shapes added").
- **Not toggleable yet.** The spec mentions "toggleable/visually-hidden"; this implementation ships the
  visually-hidden half only (no visible on/off toggle). Adding a toggle is a small follow-up and is not
  required by the test assertions.
- **No automated verification run.** Per constraints, `npm`/tests were not executed; TypeScript/TSX was
  written to compile against the existing clean type audit (`import.meta.env` typed via
  `vite-env.d.ts`), but **test-pass is not claimed**.

## Build / type notes
- Imports use the existing `.js` ESM-extension convention and `@wb/shared` types (`Shape`, `Presence`).
- Props follow the existing panel convention (`editor: React.MutableRefObject<Editor | null>`), plus an
  optional `presence` ref that falls back to `editor.current.presence`.
- No `any` introduced; selection uses the public `editor.selection` Set + `markOverlay()`, matching how
  `wireIntents()` manipulates selection internally.
