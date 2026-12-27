// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Where a formatted amount may break when it must take two lines: only after a digit-group separator, so the sign and
// currency stay with the first digits and the decimals with the last group, in any region's format.

// Separators that only ever group digits: spaces (\s covers the no-break, narrow and thin ones), the apostrophe and the
// Arabic thousands sign; the Arabic decimal sign only ever marks the decimals.
const GROUP_ONLY = /[\s'\u2019\u066C]/u;
const DECIMAL_ONLY = '\u066B';
// Digits of any script (Arabic-Indic, Persian, Bengali, Devanagari, Thai, ...), not only 0 to 9.
const NUMBER = /\p{Nd}(?:[\p{Nd}.,\s'\u2019\u066B\u066C]*\p{Nd})?/u;

/**
 * The amount in pieces, each ending after a group separator; joined they are the text unchanged. One piece when the
 * text has no grouped number, or a separator can't be told apart from the decimal one.
 * @param {string} text
 * @returns {string[]}
 */
export function figureChunks(text) {
  const match = NUMBER.exec(text);
  if (!match) return [text];
  const core = match[0];
  const separators = [...core.matchAll(/\P{Nd}/gu)].map(found => ({ char: found[0], at: found.index }));
  if (!separators.length) return [text];
  const decimal = decimalAt(core, separators);
  const breaks = separators.filter(sep => sep.at !== decimal).map(sep => match.index + sep.at + 1);
  if (!breaks.length) return [text];
  const chunks = [];
  let from = 0;
  for (const at of breaks) {
    chunks.push(text.slice(from, at));
    from = at;
  }
  chunks.push(text.slice(from));
  return chunks;
}

/** The decimal separator's place in the number, or -1 when every separator groups digits. */
function decimalAt(core, separators) {
  const last = separators.at(-1);
  const marked = separators.find(sep => sep.char === DECIMAL_ONLY);
  if (marked) return marked.at;
  if (GROUP_ONLY.test(last.char)) return -1;
  // Two kinds of separator: the last is the decimal one (1,234.56 or 1.234,56 or 1 234,56).
  if (separators.some(sep => sep.char !== last.char)) return last.at;
  // One kind, more than once: they group (1,234,567).
  if (separators.length > 1) return -1;
  // Once: a group of three after it reads as grouping (1,234), anything else as decimals (12.5, 0.00042).
  return core.length - last.at - 1 === 3 ? -1 : last.at;
}
