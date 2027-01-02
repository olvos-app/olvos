// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// When the phone app asks to be unlocked (src/app/AppLock.tsx): on opening, and on return after a while away.

/** How long the app may be away before it asks again. */
export const AWAY_MS = 30_000;

/**
 * Whether to ask now. `hiddenAt` is when the app last went to the background (null at start or while shown);
 * `opening` is the first moment after the app starts.
 * @param {{ enabled: boolean, opening?: boolean, hiddenAt?: number | null, now?: number }} state
 */
export function shouldLock({ enabled, opening = false, hiddenAt = null, now = Date.now() }) {
  if (!enabled) return false;
  if (opening) return true;
  // A clock set back while away says nothing about how long it was: it asks.
  return hiddenAt !== null && (now < hiddenAt || now - hiddenAt >= AWAY_MS);
}
