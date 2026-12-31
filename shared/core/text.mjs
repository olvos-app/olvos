// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Text clean-up shared by server and browser.

/** "sample market" → "Sample Market" (any alphabet). */
export const titleCase = text =>
  String(text ?? '')
    .replace(/(^|\s)(\p{L})/gu, (_, space, c) => space + c.toUpperCase())
    // A Greek word ends in ς, never σ: a match lower-cased letter by letter loses it.
    .replace(/σ(?=$|[^\p{L}])/gu, 'ς');

/**
 * A label set inside a sentence, for languages that write a common noun in lower case: "Net worth history" →
 * "net worth history". A word in capitals ("AAPL", "EUR to USD") keeps its case.
 */
export const midSentence = text => String(text ?? '').replace(/^(\p{Lu})(?=\p{Ll})/u, c => c.toLowerCase());

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Decodes the standard HTML/XML entities some providers leave in names ("S&amp;P 500" → "S&P 500"). */
export function decodeEntities(value) {
  return String(value ?? '').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, e) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()];
    const code = Number(e[1] === 'x' || e[1] === 'X' ? `0x${e.slice(2)}` : e.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole; // no such character: left as it was sent
  });
}

/** Text to look for as it is inside a regular expression. */
export const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
