import React from 'react';
import type { IconName, SquircleColor } from '../types';

const ICON_PATHS: Record<IconName, string> = {
  doc: 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h4',
  scan: 'M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M7 12h10',
  img: 'M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 16l4-4 4 4 3-3 5 5M9 9h.01',
  import: 'M12 4v11m0 0-4-4m4 4 4-4M5 19h14',
  compress: 'M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7',
  merge: 'M4 4h9v12H4zM11 8h9v12h-9z',
  split: 'M12 3v18M8 7l-4 5 4 5M16 7l4 5-4 5',
  rename: 'M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z',
  trash: 'M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  blank: 'M6 3h12v18H6zM12 9v6M9 12h6',
  rotate: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  water: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z',
  sign: 'M4 20h16M5 16l9-9 3 3-9 9H5z',
  hash: 'M5 9h14M5 15h14M10 4 8 20M16 4l-2 16',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
  ocr: 'M4 7V4h3M17 4h3v3M20 17v3h-3M7 20H4v-3M8 9h8M8 13h6',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5',
  plus: 'M12 5v14M5 12h14',
  home: 'M3 11l9-8 9 8v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  sliders: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 5v4M6 15v4',
  back: 'm15 6-6 6 6 6',
  play: 'M8 5v14l11-7z',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M19 5l-1.5 1.5M6.5 17.5 5 19',
  arrow: 'M5 12h14m0 0-5-5m5 5-5 5',
  share: 'M12 3v12M8 7l4-4 4 4M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6',
  storage: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6',
};

const COLOR_MAP: Record<SquircleColor, [string, string]> = {
  blue: ['#3b93ff', '#0f4fb8'],
  indigo: ['#6366f1', '#4338ca'],
  emerald: ['#10b981', '#047857'],
  amber: ['#fbbf24', '#d97706'],
  rose: ['#f43f5e', '#be123c'],
  cyan: ['#22d3ee', '#0284c7'],
  violet: ['#a855f7', '#6d28d9'],
  slate: ['#64748b', '#1e293b'],
};

export const AppIcon: React.FC<{
  name: IconName;
  className?: string;
  filled?: boolean;
  strokeWidth?: number;
}> = ({ name, className = 'w-5 h-5', filled = false, strokeWidth = 1.9 }) => (
  <svg
    className={className}
    viewBox="0 0 24 24"
    fill={filled ? 'currentColor' : 'none'}
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={ICON_PATHS[name]} />
  </svg>
);

export const SquircleIcon: React.FC<{
  icon: IconName;
  color: SquircleColor;
  size?: number;
}> = ({ icon, color, size = 42 }) => {
  const [a, b] = COLOR_MAP[color];
  return (
    <span
      className="sq"
      style={
        {
          '--a': a,
          '--b': b,
          '--s': `${size}px`,
        } as React.CSSProperties
      }
      aria-hidden="true"
    >
      <AppIcon name={icon} className="w-[46%] h-[46%] relative z-10" />
    </span>
  );
};
