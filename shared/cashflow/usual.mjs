// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A trend chip: this month's figure against the average of the months before.

/**
 * @param {number} value
 * @param {number | null} usual
 * @param {{ higherIsGood: boolean, label?: string }} options
 * @returns {{ text: string, direction: 'up' | 'down' | 'flat', good?: boolean } | null}
 */
export function againstUsual(value, usual, { higherIsGood, label = 'usual' }) {
  if (usual === null || !Number.isFinite(usual) || Math.abs(usual) < 1) return null;
  const percent = ((value - usual) / Math.abs(usual)) * 100;
  if (!Number.isFinite(percent)) return null;
  // Within 3%: about the same, which isn't news either way.
  if (Math.abs(percent) < 3) return { text: `About ${label}`, direction: 'flat' };
  const up = percent > 0;
  return {
    text: `${up ? '+' : '−'}${Math.round(Math.abs(percent))}% vs ${label}`,
    direction: up ? 'up' : 'down',
    good: up === higherIsGood,
  };
}
