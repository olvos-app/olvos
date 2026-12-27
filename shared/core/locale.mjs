// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The region format every number and date is written in: the browser's own unless one is chosen in Settings
// (Display → Region format). Every Intl call reads it, so a change shows everywhere on the next render.
let current;

/** Set the region format (a BCP 47 tag such as "en-GB" or "de-DE"); empty or invalid means the browser's. */
export function setLocale(tag) {
  try {
    current = tag ? Intl.getCanonicalLocales(tag)[0] : undefined;
  } catch {
    current = undefined;
  }
}

/** The chosen region format, or undefined for the browser's. */
export const appLocale = () => current;
