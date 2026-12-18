import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { DocOp, TimerMusic, TimerState } from '@wb/shared';
import type { Editor } from '../core/Editor.js';
import { TimerStore, formatRemaining } from '../core/TimerStore.js';
import { TimerMusicPlayer, playShipsBell, unlockTimerAudio } from '../core/timerAudio.js';

/**
 * Shared, board-level countdown (feature 4).
 *
 * SOURCE OF TRUTH is the server. This component NEVER counts down locally: it owns a
 * {@link TimerStore} (which holds the latest authoritative {@link TimerState}) and, on a
 * light display ticker, simply re-reads the DERIVED remaining time from the shared
 * `timerRemainingMs()` formula (via `store.remainingMs()`). The ticker only drives
 * re-paint of the mm:ss label — the number always comes from `endsAt`, not a local clock.
 *
 * Controls (start / pause / reset / set-duration) build the intended next TimerState and
 * emit a `{ kind: 'timer' }` DocOp through the store's sink so every peer syncs. The server
 * re-stamps the authoritative `endsAt` and rebroadcasts it; that echo arrives via
 * {@link TimerStore.applyServer}, keeping late-joiners and reconnects aligned.
 *
 * Expiry cue (feature 4) fires once via `store.consumeExpiry()` using `isTimerExpired()`.
 *
 * ── Wiring seams (consistent with Toolbar/StylePanel) ────────────────────────────────
 * This component does not assume B3 has finished sync wiring. It resolves a single shared
 * TimerStore off the Editor (`editor.timerStore`); if none exists yet it creates one and
 * attaches it there so the rest of the app shares the same authoritative state. The store's
 * DocOp sink is wired to `editor.sync.sendOp` when present, otherwise it dispatches a
 * conventional `wb:docop` window event that B3's SyncClient layer can forward on the wire.
 * Incoming authoritative timer frames are accepted via a `wb:timer-apply` window event
 * (detail: TimerState) OR directly by B3 calling `editor.timerStore.applyServer(...)`.
 */

/** Optional Editor seams this bar uses if present (owned by B3). */
interface TimerEditor {
  timerStore?: TimerStore;
  sync?: { sendOp: (op: DocOp) => void };
}

/** Duration presets offered by the "set duration" control (minutes). */
const DURATION_PRESETS_MIN = [1, 3, 5, 10, 15, 30];

/** Resolve (or lazily create + attach) the single shared TimerStore for this board. */
function resolveStore(ed: Editor): TimerStore {
  const seam = ed as unknown as TimerEditor;
  if (seam.timerStore) {
    // Ensure the sink targets sync if it became available after the store was created.
    if (seam.sync?.sendOp) seam.timerStore.setSink((op) => seam.sync!.sendOp(op));
    return seam.timerStore;
  }
  const store = new TimerStore((op) => {
    const s = ed as unknown as TimerEditor;
    if (s.sync?.sendOp) s.sync.sendOp(op);
    // Fallback: hand the op to B3's sync layer via a conventional event.
    else window.dispatchEvent(new CustomEvent('wb:docop', { detail: op }));
  });
  seam.timerStore = store;
  return store;
}

export function TimerBar({ editor }: { editor: React.MutableRefObject<Editor | null> }) {
  const [store, setStore] = useState<TimerStore | null>(null);
  // Tick only re-reads the DERIVED remaining value; it is not a countdown.
  const [, setTick] = useState(0);
  const [editingDuration, setEditingDuration] = useState(false);
  const musicPlayerRef = useRef<TimerMusicPlayer | null>(null);
  if (!musicPlayerRef.current) musicPlayerRef.current = new TimerMusicPlayer();

  // Resolve the shared store once the Editor exists (it is created in App's effect).
  useEffect(() => {
    let raf = 0;
    const tryResolve = () => {
      const ed = editor.current;
      if (ed) {
        setStore(resolveStore(ed));
        return;
      }
      raf = requestAnimationFrame(tryResolve); // Editor not mounted yet — retry next frame.
    };
    tryResolve();
    return () => { if (raf) cancelAnimationFrame(raf); };
  }, [editor]);

  // Subscribe to authoritative-state changes + accept server frames via a window event.
  useEffect(() => {
    if (!store) return;
    const rerender = () => setTick((t) => t + 1);
    const unsub = store.subscribe(rerender);
    const onServer = (e: Event) => {
      const t = (e as CustomEvent<TimerState>).detail;
      if (t) store.applyServer(t);
    };
    window.addEventListener('wb:timer-apply', onServer as EventListener);
    return () => {
      unsub();
      window.removeEventListener('wb:timer-apply', onServer as EventListener);
    };
  }, [store]);

  // Display ticker: re-read the derived value ~4x/sec and fire the one-shot expiry cue.
  useEffect(() => {
    if (!store) return;
    const id = window.setInterval(() => {
      setTick((t) => t + 1); // force re-read of store.remainingMs() (derived, not local)
      if (store.consumeExpiry()) {
        musicPlayerRef.current?.stop();
        playShipsBell();
      }
    }, 250);
    return () => {
      window.clearInterval(id);
      musicPlayerRef.current?.stop();
    };
  }, [store]);

  const st: TimerState | null = store ? store.state : null;
  const remaining = store ? store.remainingMs() : 0;
  const expired = store ? store.expired() : false;
  const running = st?.state === 'running';
  const music: TimerMusic = st?.music ?? 'none';

  useEffect(() => {
    musicPlayerRef.current?.sync(running && !expired, music);
  }, [running, expired, music]);

  const label = useMemo(() => formatRemaining(remaining), [remaining]);

  // Colors: amber while running, red on expiry, neutral otherwise.
  const accent = expired ? '#ff5630' : running ? '#36b37e' : '#5e6c84';

  const btn = (
    title: string,
    glyph: string,
    onClick: () => void,
    opts: { disabled?: boolean; active?: boolean } = {},
  ) => (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={opts.disabled}
      onClick={onClick}
      style={{
        width: 28,
        height: 26,
        fontSize: 13,
        lineHeight: 1,
        borderRadius: 5,
        border: '1px solid #c1c7d0',
        background: opts.active ? '#deebff' : '#fff',
        color: opts.disabled ? '#a5adba' : '#172b4d',
        cursor: opts.disabled ? 'default' : 'pointer',
      }}
    >
      {glyph}
    </button>
  );

  return (
    <div
      aria-label="Shared timer"
      role="group"
      style={{
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        padding: '3px 8px',
        borderRadius: 8,
        border: `1px solid ${expired ? '#ff5630' : '#dfe1e6'}`,
        background: expired ? '#ffebe6' : '#fafbfc',
        fontFamily: 'Inter, sans-serif',
      }}
    >
      {/* Remaining time (DERIVED from endsAt via the shared formula — never a local count). */}
      <span
        aria-live="polite"
        style={{
          fontVariantNumeric: 'tabular-nums',
          fontWeight: 700,
          fontSize: 15,
          minWidth: 48,
          textAlign: 'center',
          color: accent,
          letterSpacing: 0.5,
        }}
      >
        {label}
      </span>

      {expired && (
        <span style={{ fontSize: 10, fontWeight: 700, color: '#ff5630', textTransform: 'uppercase' }}>
          Time&apos;s up
        </span>
      )}

      {/* Controls */}
      {running
        ? btn('Pause timer', '⏸', () => store?.pause())
        : btn('Start timer', '▶', () => { unlockTimerAudio(); store?.start(); }, { disabled: !store })}
      {btn('Reset timer', '⟲', () => store?.reset(), { disabled: !store })}
      {btn('Set duration', '⏱', () => setEditingDuration((v) => !v), { active: editingDuration, disabled: !store })}
      <select
        aria-label="Timer music"
        title="Timer background music"
        disabled={!store}
        value={music}
        onChange={(e) => {
          unlockTimerAudio();
          store?.setMusic(e.target.value as TimerMusic);
        }}
        style={{
          height: 26,
          fontSize: 11,
          padding: '0 6px',
          borderRadius: 5,
          border: '1px solid #c1c7d0',
          background: '#fff',
          color: '#172b4d',
          cursor: store ? 'pointer' : 'default',
        }}
      >
        <option value="none">Silent</option>
        <option value="jazz">Jazz</option>
        <option value="gospel">Gospel Jam</option>
        <option value="easy">Easy Listening</option>
        <option value="quirky">Quirky Countdown</option>
      </select>

      {/* Set-duration popover */}
      {editingDuration && store && (
        <div
          role="menu"
          aria-label="Set timer duration"
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            marginTop: 6,
            display: 'flex',
            flexWrap: 'wrap',
            gap: 4,
            padding: 8,
            maxWidth: 180,
            background: '#fff',
            border: '1px solid #dfe1e6',
            borderRadius: 8,
            boxShadow: '0 4px 16px rgba(9,30,66,0.15)',
            zIndex: 30,
          }}
        >
          {DURATION_PRESETS_MIN.map((m) => {
            const active = st != null && st.durationMs === m * 60000;
            return (
              <button
                key={m}
                type="button"
                onClick={() => {
                  store.setDuration(m * 60000);
                  setEditingDuration(false);
                }}
                style={{
                  fontSize: 11,
                  padding: '4px 8px',
                  borderRadius: 4,
                  border: '1px solid #c1c7d0',
                  background: active ? '#deebff' : '#fff',
                  cursor: 'pointer',
                }}
              >
                {m}m
              </button>
            );
          })}
          <CustomDuration
            onSet={(ms) => {
              store.setDuration(ms);
              setEditingDuration(false);
            }}
          />
        </div>
      )}
    </div>
  );
}

/** Free-form mm:ss duration entry (validated), feeding TimerStore.setDuration. */
function CustomDuration({ onSet }: { onSet: (ms: number) => void }) {
  const [val, setVal] = useState('05:00');
  const parse = (s: string): number | null => {
    const m = s.trim().match(/^(\d{1,3}):([0-5]?\d)$/);
    if (m) return (Number(m[1]) * 60 + Number(m[2])) * 1000;
    const secs = s.trim().match(/^(\d{1,4})$/); // bare seconds
    if (secs) return Number(secs[1]) * 1000;
    return null;
  };
  const ms = parse(val);
  const valid = ms != null && ms >= 1000;
  return (
    <div style={{ display: 'flex', gap: 4, width: '100%', marginTop: 4 }}>
      <input
        type="text"
        value={val}
        spellCheck={false}
        placeholder="mm:ss"
        onChange={(e) => setVal(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && valid) onSet(ms!);
        }}
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: 12,
          padding: '3px 6px',
          border: `1px solid ${valid ? '#c1c7d0' : '#ff5630'}`,
          borderRadius: 4,
        }}
      />
      <button
        type="button"
        disabled={!valid}
        onClick={() => valid && onSet(ms!)}
        style={{
          fontSize: 11,
          padding: '3px 8px',
          borderRadius: 4,
          border: '1px solid #c1c7d0',
          background: valid ? '#fff' : '#f4f5f7',
          cursor: valid ? 'pointer' : 'default',
        }}
      >
        Set
      </button>
    </div>
  );
}
