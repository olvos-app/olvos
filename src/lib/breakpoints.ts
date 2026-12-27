// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The widths the layout changes at, for the few places code has to ask. The stylesheet uses the same numbers
// (src/styles/app.css, at its top); a media query can't take them from here.

/**
 * The sidebar shows from here up; below it is the phone and tablet shell (top bar, tab bar). A phone held sideways
 * (short, on touch) keeps the phone shell however wide it is, as phone apps do.
 */
export const WIDE =
  '(min-width: 861px) and (min-height: 481px), (min-width: 861px) and (pointer: fine), (min-width: 861px) and (pointer: none)';
/** The phone and tablet shell: exactly where WIDE doesn't hold. */
export const NARROW = '(max-width: 860px), (max-height: 480px) and (pointer: coarse)';
/** A phone: dialogs are sheets risen from the bottom. */
export const PHONE = '(max-width: 600px)';
/**
 * The phone's short top bar (hiding amounts and search; the rest in More) and dialogs as bottom sheets: a phone,
 * upright or held sideways. Sideways it is wide but short: the tablet bar's controls and a box in the middle would
 * leave little room.
 */
export const PHONE_BAR = '(max-width: 600px), (max-height: 480px) and (pointer: coarse)';
