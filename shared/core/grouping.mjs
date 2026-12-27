// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Whether thousands separators in a written number sit where thousands go, so a typo is never read as grouping.

/**
 * The whole part of a number ("1,234,567", "1.234", "12,34,567") with `separator` grouping it: groups of three
 * ("1,234,567") or the Indian lakh and crore groups of two before a last three ("12,34,567"). Digits alone pass.
 * "1..23", "1.2.3" and "12,34,56" don't.
 * @param {string} whole
 * @param {string | null} separator
 */
export function groupsValid(whole, separator) {
  if (!separator || !whole.includes(separator)) return /^\d*$/.test(whole);
  const s = separator === '.' ? '\\.' : separator;
  return new RegExp(`^\\d{1,3}(?:${s}\\d{3})+$|^\\d{1,2}(?:${s}\\d{2})*${s}\\d{3}$`).test(whole);
}

/** Spaces or apostrophes inside a number ("1 234 567", "1'234.50") only before a group of three digits. */
export function spacedValid(/** @type {string} */ text) {
  return !/[\s'’](?!\d{3}(?:$|[\s'’.,]))/u.test(text.trim());
}
