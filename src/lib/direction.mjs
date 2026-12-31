// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The reading direction of the interface language, and keeping figures in one piece inside right-to-left text.

/** Languages written from right to left. */
const RIGHT_TO_LEFT = new Set(['ar', 'fa', 'he', 'ur']);

let rtl = false;

/** @param {string} language @returns {'ltr' | 'rtl'} */
export const directionOf = language => (RIGHT_TO_LEFT.has(language) ? 'rtl' : 'ltr');

/** The interface switches to a language. @param {string} language */
export function setDirection(language) {
  rtl = directionOf(language) === 'rtl';
}

/** Whether the interface reads from right to left. */
export const readsRtl = () => rtl;

/** The direction for a part that has to be told, such as a menu. @returns {'ltr' | 'rtl'} */
export const directionNow = () => (rtl ? 'rtl' : 'ltr');

/** Digits alone order themselves, and stay beside the percent sign a text puts after them. */
const PLAIN = /^[\d.,]*$/;

/**
 * A figure in right-to-left text, held together so its sign and currency stay where the region format puts them
 * ("-€5", not "€5-"). One written with right-to-left letters or marks already orders itself.
 * @param {string} text
 */
export const figure = text =>
  rtl && !PLAIN.test(text) && !/[\u0590-\u08ff\u200f]/.test(text) ? `\u2066${text}\u2069` : text;

/** A value put into a right-to-left sentence, kept apart from the words around it. @param {string} text */
export const inSentence = text => (rtl && !PLAIN.test(text) ? `\u2068${text}\u2069` : text);

/** Percentages inside a right-to-left text, each held together: after a letter the sign would jump to its other side.
 * @param {string} text */
export const withPercents = text =>
  rtl ? text.replace(/[±+-]?\d[\d.,]*\s?%/g, found => `\u2066${found}\u2069`) : text;
