import {
  defaultTimer,
  timerRemainingMs,
  isTimerExpired,
  type TimerMusic,
  type TimerState,
  type DocOp,
} from '@wb/shared';

/**
 * Shared-timer client store (feature 4).
 *
 * SOURCE OF TRUTH: the server. This store never counts down locally — it holds the
 * latest authoritative {@link TimerState} and derives the remaining time purely from
 * `timerRemainingMs()` whenever asked. A render ticker (the UI) simply re-reads the
 * derived value each animation frame; the numbers come from `endsAt`, not a local
 * interval that could drift.
 *
 * Control actions (start/pause/reset/setDuration) build the INTENDED next TimerState
 * and emit a `{kind:'timer'}` DocOp through the provided sink (wired to
 * `SyncClient.sendOp`). We stamp a provisional `endsAt` for instant local feedback,
 * but the server re-stamps the authoritative `endsAt` and rebroadcasts it; the echo
 * arrives via {@link applyServer}, keeping late-joiners and reconnects in sync.
 */
export class TimerStore {
  private timer: TimerState = defaultTimer();
  private emit: (op: DocOp) => void;
  private listeners = new Set<() => void>();
  /** Set true once we hit zero while running, so the expiry cue fires exactly once. */
  private expiredFired = false;

  constructor(emit: (op: DocOp) => void = () => {}) {
    this.emit = emit;
  }

  /** Swap the op sink after construction (e.g. once SyncClient connects). */
  setSink(emit: (op: DocOp) => void) { this.emit = emit; }

  /** Current authoritative state (read-only snapshot). */
  get state(): TimerState { return this.timer; }

  /** Derived remaining ms — THE single formula (shared). Never a local countdown. */
  remainingMs(now: number = Date.now()): number { return timerRemainingMs(this.timer, now); }

  /** Derived expiry (Decision 4): running && remaining<=0. */
  expired(now: number = Date.now()): boolean { return isTimerExpired(this.timer, now); }

  // ---------------------------------------------------------------- server in
  /** Apply the authoritative timer from a snapshot or a broadcast 'timer' DocOp. */
  applyServer(timer: TimerState) {
    this.timer = { ...timer };
    // Reset the expiry latch unless we are already past zero (so a fresh run re-arms it).
    if (!this.expired()) this.expiredFired = false;
    this.notify();
  }

  // ---------------------------------------------------------------- controls
  /** Start (or resume) counting down from the current remaining time. */
  start(now: number = Date.now()) {
    const remaining = this.remainingMs(now) || this.timer.durationMs;
    this.applyLocalAndEmit({
      durationMs: this.timer.durationMs,
      endsAt: now + remaining,      // provisional; server re-stamps authoritatively
      state: 'running',
      remainingMs: remaining,
      music: this.timer.music ?? 'none',
    });
  }

  /** Pause — freeze the remaining time; server will clear endsAt. */
  pause(now: number = Date.now()) {
    const remaining = this.remainingMs(now);
    this.applyLocalAndEmit({
      durationMs: this.timer.durationMs,
      endsAt: null,
      state: 'paused',
      remainingMs: remaining,
      music: this.timer.music ?? 'none',
    });
  }

  /** Reset back to idle at the full duration. */
  reset() {
    this.applyLocalAndEmit({
      durationMs: this.timer.durationMs,
      endsAt: null,
      state: 'idle',
      remainingMs: this.timer.durationMs,
      music: this.timer.music ?? 'none',
    });
  }

  /** Set a new duration (ms). Resets to idle at that duration (does not auto-start). */
  setDuration(durationMs: number) {
    const d = Math.max(1000, Math.round(durationMs));
    this.applyLocalAndEmit({
      durationMs: d,
      endsAt: null,
      state: 'idle',
      remainingMs: d,
      music: this.timer.music ?? 'none',
    });
  }

  /** Set the board-wide timer music mode ('none' | 'jazz' | 'gospel' | 'easy' | 'quirky'). */
  setMusic(music: TimerMusic, now: number = Date.now()) {
    const running = this.timer.state === 'running';
    const remaining = this.remainingMs(now);
    this.applyLocalAndEmit({
      durationMs: this.timer.durationMs,
      endsAt: running ? (this.timer.endsAt ?? now + remaining) : null,
      state: this.timer.state,
      remainingMs: running ? remaining : this.timer.remainingMs,
      music,
    });
  }

  // ---------------------------------------------------------------- expiry cue
  /**
   * Call once per tick from the UI. Returns true exactly on the transition to expired
   * so the caller can fire a one-shot visual/sound cue without repeating every frame.
   */
  consumeExpiry(now: number = Date.now()): boolean {
    if (this.expired(now)) {
      if (!this.expiredFired) { this.expiredFired = true; return true; }
    }
    return false;
  }

  // ---------------------------------------------------------------- subscribe
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private notify() { for (const fn of this.listeners) fn(); }

  private applyLocalAndEmit(next: TimerState) {
    this.timer = { ...next };
    if (!this.expired()) this.expiredFired = false;
    this.emit({ kind: 'timer', timer: this.timer });
    this.notify();
  }
}

/** mm:ss formatter for remaining time. */
export function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
