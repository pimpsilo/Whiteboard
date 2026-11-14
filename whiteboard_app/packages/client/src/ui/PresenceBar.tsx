import React, { useEffect, useState } from 'react';
import type { Presence } from '@wb/shared';
import type { Editor } from '../core/Editor.js';
import type { PresenceManager } from '../core/Presence.js';

/**
 * Collaboration presence UI (feature 1), built on top of the finished {@link PresenceManager}
 * (`editor.presence`). This component is a thin, declarative view over that manager's public
 * API — it holds NO presence state of its own:
 *
 *  - Avatar stack of who is on the board (self + remote peers from `presence.list()`).
 *  - Click a peer avatar → "Follow them" (`presence.followPeer(userId)`); click again to stop.
 *  - A "Follow me" / present toggle (`presence.presentToAll(on)`) that broadcasts `presenting`
 *    so peers can lock onto the local viewport.
 *  - A "Follow presenter" affordance when someone else is presenting (`presence.followPresenter()`).
 *  - A clear who-follows-whom indicator: shows who you are following and who is following you
 *    (`presence.following`, `presence.followersOfSelf()`), each with a one-click "stop".
 *
 * The PresenceManager marks the overlay dirty on every change but does not emit a React-facing
 * event, so this view re-reads the manager on a light interval (cheap: a handful of map reads).
 * That keeps the component decoupled from the manager's internals and consistent with the other
 * UI panels' polling approach.
 */

/** Poll cadence for re-reading the PresenceManager snapshot (ms). */
const POLL_MS = 400;

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** Readable text color (black/white) for a given background hex. */
function textOn(bg: string): string {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(bg.trim());
  if (!m) return '#ffffff';
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  // Perceived luminance (sRGB approximation).
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.6 ? '#172b4d' : '#ffffff';
}

function Avatar({
  name,
  color,
  ring,
  dimmed,
  badge,
  title,
  onClick,
}: {
  name: string;
  color: string;
  ring?: string;
  dimmed?: boolean;
  badge?: string;
  title?: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      title={title ?? name}
      onClick={onClick}
      style={{
        position: 'relative',
        width: 30,
        height: 30,
        marginLeft: -8, // overlap into a stack
        borderRadius: '50%',
        background: color,
        color: textOn(color),
        fontSize: 11,
        fontWeight: 700,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        border: `2px solid ${ring ?? '#ffffff'}`,
        boxShadow: '0 1px 3px rgba(9,30,66,0.25)',
        cursor: onClick ? 'pointer' : 'default',
        opacity: dimmed ? 0.5 : 1,
        padding: 0,
      }}
    >
      {initials(name)}
      {badge && (
        <span
          style={{
            position: 'absolute',
            bottom: -3,
            right: -3,
            fontSize: 9,
            lineHeight: '12px',
            minWidth: 12,
            height: 12,
            padding: '0 2px',
            borderRadius: 6,
            background: '#172b4d',
            color: '#fff',
            textAlign: 'center',
          }}
        >
          {badge}
        </span>
      )}
    </button>
  );
}

function Pill({
  children,
  tone = 'neutral',
  onStop,
  stopLabel,
}: {
  children: React.ReactNode;
  tone?: 'neutral' | 'follow' | 'present';
  onStop?: () => void;
  stopLabel?: string;
}) {
  const bg = tone === 'present' ? '#e3fcef' : tone === 'follow' ? '#deebff' : '#f4f5f7';
  const fg = tone === 'present' ? '#006644' : tone === 'follow' ? '#0747a6' : '#5e6c84';
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        fontSize: 11,
        padding: '2px 6px',
        borderRadius: 10,
        background: bg,
        color: fg,
        whiteSpace: 'nowrap',
      }}
    >
      {children}
      {onStop && (
        <button
          type="button"
          title={stopLabel ?? 'Stop'}
          aria-label={stopLabel ?? 'Stop'}
          onClick={onStop}
          style={{
            border: 'none',
            background: 'transparent',
            color: fg,
            cursor: 'pointer',
            fontSize: 12,
            lineHeight: 1,
            padding: 0,
          }}
        >
          ✕
        </button>
      )}
    </span>
  );
}

export function PresenceBar({ editor }: { editor: React.MutableRefObject<Editor | null> }) {
  const [, setTick] = useState(0);

  // Re-read the PresenceManager snapshot on a light interval.
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), POLL_MS);
    return () => window.clearInterval(id);
  }, []);

  const ed = editor.current;
  const pm: PresenceManager | null = ed?.presence ?? null;
  if (!pm) {
    // Presence not started yet (B3 wiring pending). Render nothing rather than a broken bar.
    return <div aria-label="Collaborators" />;
  }

  const self = pm.self;
  const peers: Presence[] = pm.list();
  const following = pm.following;
  const followedPeer = following ? peers.find((p) => p.userId === following) ?? null : null;
  const followers = pm.followersOfSelf();
  const presenterId = pm.presenterId();
  const presenter = presenterId ? peers.find((p) => p.userId === presenterId) ?? null : null;
  const presenting = pm.presenting;

  const toggleFollow = (userId: string) => {
    pm.followPeer(following === userId ? null : userId);
    setTick((t) => t + 1);
  };
  const togglePresent = () => {
    pm.presentToAll(!presenting);
    setTick((t) => t + 1);
  };
  const stopFollowing = () => {
    pm.followPeer(null);
    setTick((t) => t + 1);
  };

  return (
    <div
      aria-label="Collaborators"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        fontFamily: 'Inter, sans-serif',
      }}
    >
      {/* Who-follows-whom indicators (clear, with easy stop). */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        {followedPeer && (
          <Pill tone="follow" onStop={stopFollowing} stopLabel="Stop following">
            Following <strong style={{ marginLeft: 2 }}>{followedPeer.name}</strong>
          </Pill>
        )}
        {presenting && (
          <Pill tone="present" onStop={togglePresent} stopLabel="Stop presenting">
            Presenting{followers.length > 0 ? ` · ${followers.length} watching` : ''}
          </Pill>
        )}
        {!presenting && !following && presenter && (
          <Pill tone="present" onStop={undefined}>
            <button
              type="button"
              onClick={() => { pm.followPresenter(); setTick((t) => t + 1); }}
              style={{
                border: 'none',
                background: 'transparent',
                color: '#006644',
                cursor: 'pointer',
                fontSize: 11,
                fontWeight: 600,
                padding: 0,
              }}
              title={`Follow ${presenter.name}'s view`}
            >
              {presenter.name} is presenting — follow
            </button>
          </Pill>
        )}
      </div>

      {/* Avatar stack: self first, then remote peers. */}
      <div style={{ display: 'flex', alignItems: 'center', paddingLeft: 8 }}>
        {self && (
          <Avatar
            name={self.name}
            color={self.color}
            ring={presenting ? '#36b37e' : '#ffffff'}
            badge="You"
            title={presenting ? `${self.name} (you) — presenting` : `${self.name} (you)`}
            onClick={togglePresent}
          />
        )}
        {peers.map((p) => {
          const isFollowed = following === p.userId;
          const isPresenting = !!p.presenting;
          const followsMe = self != null && p.following === self.userId;
          const ring = isFollowed ? '#0747a6' : isPresenting ? '#36b37e' : '#ffffff';
          const parts: string[] = [p.name];
          if (isPresenting) parts.push('presenting');
          if (followsMe) parts.push('following you');
          if (isFollowed) parts.push('— you follow them');
          return (
            <Avatar
              key={p.userId}
              name={p.name}
              color={p.color}
              ring={ring}
              badge={isFollowed ? '👁' : followsMe ? '↝' : undefined}
              title={`${parts.join(' · ')} (click to ${isFollowed ? 'stop following' : 'follow'})`}
              onClick={() => toggleFollow(p.userId)}
            />
          );
        })}
      </div>

      {/* Explicit "Follow me" toggle button (in addition to clicking your own avatar). */}
      {self && (
        <button
          type="button"
          onClick={togglePresent}
          aria-pressed={presenting}
          title={presenting ? 'Stop presenting' : 'Follow me (present your view to everyone)'}
          style={{
            fontSize: 11,
            fontWeight: 600,
            padding: '5px 10px',
            borderRadius: 6,
            border: '1px solid',
            borderColor: presenting ? '#36b37e' : '#c1c7d0',
            background: presenting ? '#e3fcef' : '#fff',
            color: presenting ? '#006644' : '#172b4d',
            cursor: 'pointer',
            whiteSpace: 'nowrap',
          }}
        >
          {presenting ? 'Presenting…' : 'Follow me'}
        </button>
      )}

      {/* Count when the board is busy. */}
      <span style={{ fontSize: 11, color: '#97a0af' }}>
        {peers.length + (self ? 1 : 0)} on board
      </span>
    </div>
  );
}
