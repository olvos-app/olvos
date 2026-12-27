// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
/* global localStorage, document, matchMedia, window */
// Applies the saved light/dark theme, accent, theme preset and gains colours before the app loads, so the page never
// flashes the wrong ones.
// A separate file (not inline) so the Content Security Policy can forbid inline scripts.
try {
  const t = localStorage.getItem('olvos-theme') || 'system';
  document.documentElement.dataset.theme =
    t === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : t;
  document.documentElement.dataset.accent = localStorage.getItem('olvos-accent') || 'olive';
  document.documentElement.dataset.preset = localStorage.getItem('olvos-preset') || 'field';
  document.documentElement.dataset.gains = localStorage.getItem('olvos-gains') || 'green-up';
} catch {
  // Storage blocked: the app applies the theme once it starts.
}
// Follow device changes while System is selected; Android supplies the current scheme when its web view reports a stale
// one.
const follow = event => {
  try {
    if ((localStorage.getItem('olvos-theme') || 'system') !== 'system') return;
    const told = event && event.detail && event.detail.dark;
    const dark = typeof told === 'boolean' ? told : matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  } catch {
    // Storage blocked: nothing saved to follow.
  }
};
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => follow());
window.addEventListener('olvos:scheme', follow);
