# B6 Report — Collaboration UX (Wave 2)

Builder **B6** (Collaboration UX). Finished the two UI stubs for the real-time
presence/follow feature (feature 1) and the shared timer (feature 4). All work is in the
two assigned UI files; `packages/shared` was treated as FROZEN (import-only) and
`core/Presence.ts` + `core/TimerStore.ts` were consumed, not modified.

## Files changed

| File | Before | After | Notes |
|------|--------|-------|-------|
| `packages/client/src/ui/TimerBar.tsx` | ~450 B stub | ~11 KB | Full shared-timer bar driving the existing `TimerStore`. |
| `packages/client/src/ui/PresenceBar.tsx` | ~400 B stub | ~9.9 KB | Full avatar stack + follow/present UI over `PresenceManager`. |

No other files were modified. **`App.tsx` was NOT changed** — the existing shell already
mounts `<TimerBar editor={editorRef} />` and `<PresenceBar editor={editorRef} />`, so no
wiring edit was strictly needed. `core/Presence.ts` (complete, ~10.8 KB) is preserved
untouched; the UI is built on top of its public API.

## What I implemented

### TimerBar.tsx (feature 4 — shared timer)
- **Drives the existing `core/TimerStore`** rather than re-implementing timer logic. The
  store already: holds the authoritative `TimerState`, derives remaining via the shared
  `timerRemainingMs()`, exposes `expired()` via `isTimerExpired()`, emits `{kind:'timer'}`
  DocOps through its sink, and provides `subscribe()` / `consumeExpiry()` / `formatRemaining()`.
- **No local countdown.** A 250 ms display ticker only forces a re-read of
  `store.remainingMs()` (which is computed from the authoritative `endsAt`), and re-paints
  the `mm:ss` label. The number is never decremented in component state. This satisfies the
  ARCHITECTURE contract: "clients compute remaining time from `endsAt`, not by counting locally."
- **Controls:** Start/Resume (`store.start`), Pause (`store.pause`), Reset (`store.reset`),
  and Set-duration — a popover with minute presets (1/3/5/10/15/30) plus a validated free-form
  `mm:ss` (or bare-seconds) entry calling `store.setDuration`. Each control routes through the
  store, which emits a `timer` DocOp so peers sync.
- **DocOp emission:** the store's sink is wired to `editor.sync.sendOp` when B3 has attached a
  SyncClient; otherwise it dispatches a `wb:docop` window event (fallback seam) so B3's layer
  can forward it. The store is created once and **attached to `editor.timerStore`** so it is a
  single shared instance (lazy singleton pattern) regardless of how many bars mount.
- **Expiry cue:** `store.consumeExpiry()` fires exactly once on the running→expired transition
  (derived via `isTimerExpired()`). Visual cue = red border/background + "TIME'S UP" label +
  red digits; optional short WebAudio beep (gracefully skipped if no AudioContext).
- **Inbound server frames:** accepted either by B3 calling `editor.timerStore.applyServer(...)`
  directly, or via a `wb:timer-apply` window event carrying a `TimerState`.

### PresenceBar.tsx (feature 1 — presence / follow mode)
- **Pure view over `editor.presence` (`PresenceManager`)** — holds no presence state itself.
  Re-reads the manager on a light 400 ms interval (a few map reads) because the manager marks
  the overlay dirty but exposes no React event; this matches the polling approach used by
  `StylePanel`/`Toolbar`.
- **Avatar stack:** self first (badged "You"), then remote peers from `presence.list()`.
  Overlapping circles with initials, per-user color, and a readable (auto black/white) label.
- **Click a peer → "Follow them":** `presence.followPeer(userId)`; clicking the followed peer
  again stops (toggle). Followed peer gets a blue ring + 👁 badge.
- **"Follow me" / present toggle:** an explicit "Follow me / Presenting…" button AND clicking
  your own avatar both call `presence.presentToAll(on)`. Presenting shows a green ring on self.
- **Follow the presenter:** when another peer is presenting (and you're not already
  following/presenting), a pill offers one-click `presence.followPresenter()`.
- **Clear who-follows-whom indicator with easy stop:**
  - "Following **<name>**" pill with an ✕ to stop (`followPeer(null)`).
  - "Presenting · N watching" pill (count from `presence.followersOfSelf()`) with ✕ to stop.
  - Peers that follow you get a ↝ badge; the peer you follow gets a 👁 badge; tooltips spell
    out each relationship.
- **Count:** "N on board" (self + peers).

## Integration gaps / assumptions (for B3 / orchestrator)

1. **B3 sync wiring is not yet present in `App.tsx`.** The current `App.tsx` effect only does
   `new Editor(stage)` with a `TODO (B2/B3): connect sync (SyncClient), load board, start render
   loop.` Consequently, until B3 wires it:
   - `PresenceManager.start(...)` is never called, so `editor.presence` is `null` →
     **PresenceBar renders an empty `<div aria-label="Collaborators" />`** (safe no-op, no crash).
   - No `SyncClient` is attached, so **TimerBar's DocOps go to the `wb:docop` fallback event**
     and are not actually sent on the wire yet; inbound `applyServer` is never called so the
     timer stays at its default 5:00 idle. The controls still work locally against the store.
2. **Seams B3 should satisfy** (all optional, duck-typed — no shared types touched):
   - Attach the live presence manager to `editor.presence` (already the typed field) by calling
     `PresenceManager.start({ editor, stage, self, onSend: sync.sendPresence })`.
   - Expose `editor.sync` with `sendOp(op: DocOp)` (wrap `SyncClient.sendOp`). TimerBar will then
     auto-route timer DocOps through it (it re-points the store sink when it sees `editor.sync`).
   - On a server `{t:'snapshot'}` or `{t:'op', op:{kind:'timer'}}`, call
     `editor.timerStore.applyServer(msg.timer)` **or** dispatch `wb:timer-apply` with the
     `TimerState`. (TimerBar lazily creates `editor.timerStore`; B3 can read it back from there,
     or pre-create its own and set `editor.timerStore` before the bar mounts — either order works.)
   - Optionally forward the `wb:docop` window event to `SyncClient.sendOp` if `editor.sync` isn't
     attached at the time controls are used.
3. **Follow-mode mechanics are entirely in `Presence.ts`** (viewport easing in `easeFollow`,
   presenter detection, follower list). PresenceBar only calls the public API; no viewport math
   was duplicated in the UI.
4. **`self` identity** is read from `PresenceManager.self` (set by `start()`), so the "You" avatar
   and "Follow me" button only appear once presence is started by B3.

## Constraints honored
- `packages/shared` unchanged (import-only): used `Presence`, `TimerState`, `DocOp`,
  `timerRemainingMs`, `isTimerExpired` (via `TimerStore`), `formatRemaining`.
- `core/Presence.ts` preserved untouched (~10.8 KB).
- Changes confined to the two assigned UI files; `App.tsx` not modified.
- TypeScript/TSX written to compile against the existing types. **I could not run `npm`/`tsc`,
  so this is not a verified build and no tests were run.**
