import type { TimerMusic } from '@wb/shared';

/**
 * Pure Web Audio API synthesizer for countdown background music & the ship's bell alarm.
 * Zero external audio assets (zero egress, works offline, no licensing dependencies).
 */

let sharedCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  try {
    const AC: typeof AudioContext | undefined =
      (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext })
        .AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    if (!sharedCtx || sharedCtx.state === 'closed') sharedCtx = new AC();
    if (sharedCtx.state === 'suspended') void sharedCtx.resume();
    return sharedCtx;
  } catch {
    return null;
  }
}

export function unlockTimerAudio(): void {
  getCtx();
}

function playTone(
  ctx: AudioContext,
  freq: number,
  when: number,
  dur: number,
  gainVal: number,
  type: OscillatorType = 'sine',
) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, when);
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.linearRampToValueAtTime(gainVal, when + Math.min(0.025, dur * 0.2));
  gain.gain.exponentialRampToValueAtTime(0.0001, when + dur);
  osc.connect(gain).connect(ctx.destination);
  osc.start(when);
  osc.stop(when + dur + 0.02);
}

function playNoiseTick(ctx: AudioContext, when: number, gainVal: number, dur = 0.04, highpassHz = 4500) {
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const filter = ctx.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.setValueAtTime(highpassHz, when);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(gainVal, when);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + dur);
  src.connect(filter).connect(gain).connect(ctx.destination);
  src.start(when);
}

/**
 * Classic double-strike brass ship's bell alarm ("ding-ding!") using inharmonic metallic partials.
 */
export function playShipsBell(): void {
  const ctx = getCtx();
  if (!ctx) return;
  const strike = (start: number) => {
    const base = 587.33; // D5 fundamental
    const partials: Array<[number, number, number]> = [
      [1.0, 0.22, 2.2],
      [2.0, 0.14, 1.8],
      [2.42, 0.11, 1.4],
      [3.01, 0.08, 1.1],
      [4.18, 0.05, 0.75],
    ];
    for (const [ratio, amp, decay] of partials) {
      playTone(ctx, base * ratio, start, decay, amp, 'sine');
    }
    playNoiseTick(ctx, start, 0.12, 0.025, 2200);
  };
  const now = ctx.currentTime + 0.02;
  strike(now);
  strike(now + 0.42);
}

const JAZZ_CHORDS = [
  [293.66, 349.23, 440.0, 523.25], // Dm7
  [392.0, 493.88, 587.33, 659.25], // G13
  [261.63, 329.63, 392.0, 493.88], // Cmaj7
  [220.0, 277.18, 329.63, 392.0],  // A7
];
const JAZZ_BASS = [146.83, 164.81, 196.0, 146.83, 130.81, 164.81, 110.0, 130.81];

const GOSPEL_CHORDS = [
  [261.63, 329.63, 392.0, 523.25], // C
  [349.23, 440.0, 523.25, 659.25], // Fmaj7
  [293.66, 349.23, 440.0, 523.25], // Dm7
  [392.0, 493.88, 587.33, 698.46], // G7
];
const GOSPEL_BASS = [130.81, 164.81, 196.0, 220.0, 174.61, 196.0, 146.83, 196.0];

const EASY_ARPS = [
  [261.63, 329.63, 392.0, 493.88], // Cmaj7
  [220.0, 261.63, 329.63, 392.0],  // Am7
  [174.61, 220.0, 261.63, 329.63], // Fmaj7
  [196.0, 246.94, 293.66, 329.63], // G6
];

// Quirky & time-aware countdown motif (plucked game-show thinking cadence)
const QUIRKY_MELODY = [
  392.0, 523.25, 392.0, 329.63, 392.0, 523.25, 392.0, 0,
  392.0, 523.25, 392.0, 523.25, 659.25, 587.25, 523.25, 493.88,
];

export class TimerMusicPlayer {
  private timerId: number | null = null;
  private activeGenre: TimerMusic = 'none';
  private step = 0;

  sync(shouldPlay: boolean, genre: TimerMusic): void {
    const nextGenre: TimerMusic = shouldPlay ? genre : 'none';
    if (nextGenre === this.activeGenre && (nextGenre === 'none' || this.timerId !== null)) {
      return;
    }
    this.stop();
    this.activeGenre = nextGenre;
    if (nextGenre === 'none') return;

    const stepMs =
      nextGenre === 'gospel' ? 220
      : nextGenre === 'quirky' ? 250
      : nextGenre === 'jazz' ? 280
      : 340; // easy

    this.tick();
    this.timerId = window.setInterval(() => this.tick(), stepMs);
  }

  stop(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    this.activeGenre = 'none';
    this.step = 0;
  }

  private tick(): void {
    const ctx = getCtx();
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime + 0.02;
    const s = this.step++;

    switch (this.activeGenre) {
      case 'jazz': {
        const bar = Math.floor(s / 4) % JAZZ_CHORDS.length;
        const beat = s % 4;
        playTone(ctx, JAZZ_BASS[s % JAZZ_BASS.length], now, 0.25, 0.07, 'triangle');
        if (beat === 0 || beat === 2) {
          for (const f of JAZZ_CHORDS[bar]) playTone(ctx, f, now, 0.42, 0.022, 'sine');
        }
        playNoiseTick(ctx, now, beat % 2 === 1 ? 0.018 : 0.01, 0.03, 5500);
        break;
      }
      case 'gospel': {
        const bar = Math.floor(s / 4) % GOSPEL_CHORDS.length;
        const beat = s % 4;
        playTone(ctx, GOSPEL_BASS[s % GOSPEL_BASS.length], now, 0.2, 0.08, 'sawtooth');
        if (beat === 0 || beat === 2 || beat === 3) {
          for (const f of GOSPEL_CHORDS[bar]) {
            playTone(ctx, f, now, 0.22, 0.025, 'triangle');
          }
        }
        if (beat === 1 || beat === 3) {
          playNoiseTick(ctx, now, 0.045, 0.06, 1800);
        } else {
          playTone(ctx, 75, now, 0.09, 0.09, 'sine');
        }
        break;
      }
      case 'easy': {
        const bar = Math.floor(s / 4) % EASY_ARPS.length;
        const arp = EASY_ARPS[bar];
        const note = arp[s % arp.length];
        playTone(ctx, note, now, 0.6, 0.04, 'sine');
        if (s % 4 === 0) {
          playTone(ctx, arp[0] / 2, now, 1.1, 0.045, 'triangle');
        }
        break;
      }
      case 'quirky': {
        const freq = QUIRKY_MELODY[s % QUIRKY_MELODY.length];
        if (freq > 0) playTone(ctx, freq, now, 0.19, 0.065, 'triangle');
        // Time-aware clockwork tick every beat
        playNoiseTick(ctx, now, s % 2 === 0 ? 0.028 : 0.016, 0.02, 3200);
        if (s % 4 === 0) playTone(ctx, 130.81, now, 0.18, 0.05, 'sine');
        break;
      }
      case 'none':
        break;
    }
  }
}

