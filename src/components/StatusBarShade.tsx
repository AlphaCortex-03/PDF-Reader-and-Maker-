import React from 'react';

/** Keeps scrolled content from showing through behind the phone's clock and battery icons. */
export const StatusBarShade: React.FC = () => (
  <div
    aria-hidden="true"
    data-status-shade
    className="fixed top-0 inset-x-0 z-30 pointer-events-none backdrop-blur-md"
    style={{ height: 'var(--sat)', background: 'color-mix(in srgb, var(--bg) 82%, transparent)' }}
  />
);
