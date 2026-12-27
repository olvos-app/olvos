// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The phone's system text size, put on the app's own text-size steps, and how the two settings combine.

/** The app's text-size steps, smallest first (Settings → Appearance → Text size). */
export const TEXT_STEPS = /** @type {const} */ (['small', 'default', 'large', 'xlarge']);

/** Extra large's scale: the largest of the app's own steps. */
export const LARGEST_STEP = 1.25;

/**
 * The step for the phone's system text size, given as a scale where 1 is the phone's default (Android's font scale;
 * on an iPhone, the body text's size against its default 17 pt). A size above Extra large's 125% takes Extra large's
 * layouts, and its text follows the phone's own size (beyondSteps).
 * @param {number} scale
 * @returns {(typeof TEXT_STEPS)[number]}
 */
export function stepForScale(scale) {
  if (!Number.isFinite(scale) || scale <= 0) return 'default';
  if (scale < 0.94) return 'small';
  if (scale < 1.1) return 'default';
  if (scale < 1.24) return 'large';
  return 'xlarge';
}

/**
 * How far past Extra large the phone's text size goes, as the root size to show (1.25 means none): the phone's own
 * setting is followed all the way, as a phone's own apps do.
 * @param {number} scale
 * @returns {number}
 */
export function beyondSteps(scale) {
  return Number.isFinite(scale) && scale > LARGEST_STEP ? Math.round(scale * 1000) / 1000 : LARGEST_STEP;
}

/**
 * The step shown: the larger of the one chosen in the app and the phone's own, so neither setting ever makes text
 * smaller than the other asked for. Without a phone's setting (null, in a browser) the chosen one stands.
 * @param {(typeof TEXT_STEPS)[number]} chosen
 * @param {(typeof TEXT_STEPS)[number] | null} system
 * @returns {(typeof TEXT_STEPS)[number]}
 */
export function shownStep(chosen, system) {
  if (system === null) return TEXT_STEPS.includes(chosen) ? chosen : 'default';
  return TEXT_STEPS[Math.max(TEXT_STEPS.indexOf(chosen), TEXT_STEPS.indexOf(system), 0)];
}
