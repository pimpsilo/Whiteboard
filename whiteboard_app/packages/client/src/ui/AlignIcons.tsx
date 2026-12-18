import React, { useEffect, useRef, useState } from 'react';

export type AlignOp =
  | 'left'
  | 'center'
  | 'right'
  | 'top'
  | 'middle'
  | 'bottom'
  | 'dist-h'
  | 'dist-v';

export type ArrangeOp = 'to-front' | 'forward' | 'backward' | 'to-back' | 'group' | 'ungroup';
export type TextAlignOp = 'left' | 'center' | 'right' | 'justify';
export type BorderStyleOp = 'solid' | 'dashed' | 'dotted';

export function AlignIcon({ op, disabled }: { op: AlignOp; disabled?: boolean }) {
  const c = disabled ? '#a5adba' : '#3f4451';
  const common = {
    width: 18,
    height: 18,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: c,
    strokeWidth: 1.75,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  switch (op) {
    case 'left':
      return (
        <svg {...common}>
          <path d="M4 4v16" />
          <rect x="8" y="6" width="8" height="4" rx="0.8" />
          <rect x="8" y="14" width="12" height="4" rx="0.8" />
        </svg>
      );
    case 'center':
      return (
        <svg {...common}>
          <path d="M12 3v3M12 10v4M12 18v3" />
          <rect x="7" y="6" width="10" height="4" rx="0.8" />
          <rect x="5" y="14" width="14" height="4" rx="0.8" />
        </svg>
      );
    case 'right':
      return (
        <svg {...common}>
          <path d="M20 4v16" />
          <rect x="8" y="6" width="8" height="4" rx="0.8" />
          <rect x="4" y="14" width="12" height="4" rx="0.8" />
        </svg>
      );
    case 'top':
      return (
        <svg {...common}>
          <path d="M4 4h16" />
          <rect x="6" y="8" width="4" height="12" rx="0.8" />
          <rect x="14" y="8" width="4" height="8" rx="0.8" />
        </svg>
      );
    case 'middle':
      return (
        <svg {...common}>
          <path d="M3 12h3M10 12h4M18 12h3" />
          <rect x="6" y="5" width="4" height="14" rx="0.8" />
          <rect x="14" y="7" width="4" height="10" rx="0.8" />
        </svg>
      );
    case 'bottom':
      return (
        <svg {...common}>
          <path d="M4 20h16" />
          <rect x="6" y="4" width="4" height="12" rx="0.8" />
          <rect x="14" y="8" width="4" height="8" rx="0.8" />
        </svg>
      );
    case 'dist-h':
      return (
        <svg {...common}>
          <path d="M4 4v16M20 4v16" />
          <rect x="8" y="6" width="3.5" height="12" rx="0.7" />
          <rect x="12.5" y="8" width="3.5" height="8" rx="0.7" />
        </svg>
      );
    case 'dist-v':
      return (
        <svg {...common}>
          <path d="M4 4h16M4 20h16" />
          <rect x="6" y="8" width="12" height="3.5" rx="0.7" />
          <rect x="8" y="12.5" width="8" height="3.5" rx="0.7" />
        </svg>
      );
  }
}

export function ArrangeIcon({ op, disabled }: { op: ArrangeOp; disabled?: boolean }) {
  const c = disabled ? '#a5adba' : '#3f4451';
  const common = {
    width: 18,
    height: 18,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: c,
    strokeWidth: 1.75,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  switch (op) {
    case 'to-front':
      return (
        <svg {...common}>
          <rect x="3" y="8" width="9" height="9" rx="1.2" fill="#fff" />
          <rect x="8" y="4" width="12" height="12" rx="1.2" fill={c} fillOpacity="0.16" />
          <path d="M14 20v-4m0 0l-2.5 2.5M14 16l2.5 2.5" />
        </svg>
      );
    case 'forward':
      return (
        <svg {...common}>
          <rect x="4" y="9" width="10" height="10" rx="1.2" />
          <rect x="10" y="4" width="10" height="10" rx="1.2" fill="#fff" />
          <path d="M15 11V7m0 0l-2 2m2-2l2 2" />
        </svg>
      );
    case 'backward':
      return (
        <svg {...common}>
          <rect x="10" y="4" width="10" height="10" rx="1.2" />
          <rect x="4" y="9" width="10" height="10" rx="1.2" fill="#fff" />
          <path d="M9 12v4m0 0l-2-2m2 2l2-2" />
        </svg>
      );
    case 'to-back':
      return (
        <svg {...common}>
          <rect x="8" y="4" width="12" height="12" rx="1.2" fill="#fff" />
          <rect x="4" y="8" width="9" height="9" rx="1.2" fill={c} fillOpacity="0.16" />
          <path d="M16 14v6m0 0l-2.5-2.5M16 20l2.5-2.5" />
        </svg>
      );
    case 'group':
      return (
        <svg {...common}>
          <path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2" />
          <rect x="7" y="7" width="6" height="6" rx="1" />
          <rect x="11" y="11" width="6" height="6" rx="1" fill="#fff" />
        </svg>
      );
    case 'ungroup':
      return (
        <svg {...common}>
          <rect x="4" y="5" width="7" height="7" rx="1" />
          <rect x="13" y="12" width="7" height="7" rx="1" />
          <path d="M14 5h5v5M5 14v5h5" strokeDasharray="2 2" />
        </svg>
      );
  }
}

export function TextAlignIcon({ op, active }: { op: TextAlignOp; active?: boolean }) {
  const c = active ? '#4262ff' : '#3f4451';
  const common = {
    width: 18,
    height: 18,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: c,
    strokeWidth: 1.75,
    strokeLinecap: 'round' as const,
  };
  switch (op) {
    case 'left':
      return (
        <svg {...common}>
          <path d="M4 6h16M4 10h11M4 14h16M4 18h10" />
        </svg>
      );
    case 'center':
      return (
        <svg {...common}>
          <path d="M4 6h16M6.5 10h11M4 14h16M7 18h10" />
        </svg>
      );
    case 'right':
      return (
        <svg {...common}>
          <path d="M4 6h16M9 10h11M4 14h16M10 18h10" />
        </svg>
      );
    case 'justify':
      return (
        <svg {...common}>
          <path d="M4 6h16M4 10h16M4 14h16M4 18h16" />
        </svg>
      );
  }
}

export function StrokeStyleIcon({ op, active }: { op: BorderStyleOp; active?: boolean }) {
  const c = active ? '#4262ff' : '#3f4451';
  const common = {
    width: 38,
    height: 16,
    viewBox: '0 0 40 16',
    fill: 'none',
    stroke: c,
    strokeWidth: 2.5,
    strokeLinecap: 'round' as const,
  };
  switch (op) {
    case 'solid':
      return (
        <svg {...common}>
          <path d="M3 8h34" />
        </svg>
      );
    case 'dashed':
      return (
        <svg {...common}>
          <path d="M3 8h8M16 8h8M29 8h8" />
        </svg>
      );
    case 'dotted':
      return (
        <svg width={38} height={16} viewBox="0 0 40 16" fill={c}>
          <circle cx="5" cy="8" r="2.1" />
          <circle cx="12.5" cy="8" r="2.1" />
          <circle cx="20" cy="8" r="2.1" />
          <circle cx="27.5" cy="8" r="2.1" />
          <circle cx="35" cy="8" r="2.1" />
        </svg>
      );
  }
}

export function IconTooltipButton({
  icon,
  label,
  disabled,
  active,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  disabled?: boolean;
  active?: boolean;
  onClick: () => void;
}) {
  const [showTip, setShowTip] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  const handleEnter = () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setShowTip(true), 1000);
  };

  const handleLeave = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setShowTip(false);
  };

  return (
    <div style={{ position: 'relative', display: 'flex', flex: 1 }}>
      <button
        type="button"
        disabled={disabled}
        aria-label={label}
        aria-pressed={active}
        onMouseEnter={handleEnter}
        onMouseLeave={handleLeave}
        onClick={() => {
          handleLeave();
          onClick();
        }}
        style={{
          width: '100%',
          height: 30,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          border: '1.5px solid',
          borderColor: active ? '#cdd8ff' : '#e6e8ec',
          borderRadius: 6,
          background: active ? '#e8ecff' : '#fff',
          cursor: disabled ? 'not-allowed' : 'pointer',
          padding: 0,
        }}
      >
        {icon}
      </button>
      {showTip && (
        <div
          role="tooltip"
          style={{
            position: 'absolute',
            bottom: 'calc(100% + 6px)',
            left: '50%',
            transform: 'translateX(-50%)',
            background: '#172b4d',
            color: '#fff',
            fontSize: 10,
            fontWeight: 500,
            padding: '3px 7px',
            borderRadius: 4,
            whiteSpace: 'nowrap',
            pointerEvents: 'none',
            zIndex: 100,
            boxShadow: '0 2px 6px rgba(9,30,66,0.2)',
          }}
        >
          {label}
        </div>
      )}
    </div>
  );
}

export function AlignIconButton({
  op,
  label,
  disabled,
  onClick,
}: {
  op: AlignOp;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <IconTooltipButton
      icon={<AlignIcon op={op} disabled={disabled} />}
      label={label}
      disabled={disabled}
      onClick={onClick}
    />
  );
}

