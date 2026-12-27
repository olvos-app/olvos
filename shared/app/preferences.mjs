// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Interface choices synced per person on the server, under their browser storage names. Per-screen or momentary
// choices (hidden amounts, folded sidebar, layouts) stay on the device.

/** Where a person's synced preferences are kept (store.cache). */
export const PREFERENCES_KEY = 'preferences-v1';
export const SYNCED_PREFERENCES = [
  'olvos-theme',
  'olvos-preset',
  'olvos-accent',
  'olvos-density',
  'olvos-text-size',
  'olvos-font',
  'olvos-gains',
  'olvos-estimate-history',
  'olvos-detail',
  'olvos-currency',
  'olvos-locale',
  'olvos-language',
  'olvos-whole',
  'olvos-start',
  'olvos-hero-range',
  'olvos-benchmark',
  'olvos-holdings-columns',
  'olvos-hidden-pages',
  'olvos-page-order',
  // The price chart's indicators and their periods.
  'olvos-pro-studies',
  'olvos-pro-periods',
];

const MAX_VALUE = 1000;

/** A problem with a set of preferences as a message, or null when they can be kept. */
export function preferencesProblem(values) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    return 'Send the preferences as names and values.';
  }
  for (const [key, value] of Object.entries(values)) {
    if (!SYNCED_PREFERENCES.includes(key)) return 'Unknown preference.';
    if (typeof value !== 'string' || value.length > MAX_VALUE) return 'A preference is a short piece of text.';
  }
  return null;
}
