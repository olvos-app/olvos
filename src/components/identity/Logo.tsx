// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The Olvos mark: one circle cut level into two equal halves, yellow over green, like an equals sign. Brand colours
// stay fixed whatever the theme or accent. The same drawing is in public/favicon.svg (on the 16px grid) and
// scripts/app-icons.mjs.

export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" className="logo-mark">
      <path d="M4.27 45A46 46 0 0 1 95.73 45Z" fill="var(--brand-sun)" />
      <path d="M4.27 55A46 46 0 0 0 95.73 55Z" fill="var(--brand-field)" />
    </svg>
  );
}

export function Logo({ size = 28, wordmark = true }: { size?: number; wordmark?: boolean }) {
  return (
    <span className="logo">
      <LogoMark size={size} />
      {wordmark && <span className="logo-word">Olvos</span>}
    </span>
  );
}
