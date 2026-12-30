import React from 'react';
import { ICONS, type IconName } from './iconPaths';

export type { IconName };

/** The PixelSmart logo (same artwork as /favicon.svg). */
export function BrandMark({ size = 40 }: { size?: number }) {
  const id = React.useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden="true" focusable="false" className="brand-mark">
      <defs>
        <linearGradient id={`${id}a`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3b82f6" />
          <stop offset=".55" stopColor="#4f46e5" />
          <stop offset="1" stopColor="#7c3aed" />
        </linearGradient>
        <linearGradient id={`${id}b`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fde68a" />
          <stop offset="1" stopColor="#f59e0b" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="116" fill={`url(#${id}a)`} />
      <path
        fill="#fff"
        d="M150 104h212a46 46 0 0 1 46 46v68a24 24 0 0 1-24 24H266a24 24 0 0 0-24 24v118a24 24 0 0 1-24 24h-68a46 46 0 0 1-46-46V150a46 46 0 0 1 46-46z"
      />
      <rect x="282" y="282" width="126" height="126" rx="34" fill={`url(#${id}b)`} />
    </svg>
  );
}

/** Inline stroke icon. ICONS contains static markup only (never user data). */
export function Icon({ name, size = 16, className = '' }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      className={`ic ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={name === 'logo' ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      dangerouslySetInnerHTML={{ __html: ICONS[name] }}
    />
  );
}
