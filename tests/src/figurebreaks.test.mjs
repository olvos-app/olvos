// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Where a long amount may wrap: after a group separator, in every region format and script.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { figureChunks } from '../../src/lib/figurebreaks.mjs';

const format = (locale, value, currency = 'EUR') =>
  new Intl.NumberFormat(locale, { style: 'currency', currency }).format(value);

test('an amount breaks only after its group separators, sign and currency kept with the first digits', () => {
  assert.deepEqual(figureChunks('€1,234,567,890.12'), ['€1,', '234,', '567,', '890.12']);
  assert.deepEqual(figureChunks('-€987,654,321,098.76'), ['-€987,', '654,', '321,', '098.76']);
  assert.deepEqual(figureChunks('+€1,234.56'), ['+€1,', '234.56']);
});

test('the decimals stay with the last group in every region format', () => {
  for (const locale of ['en-US', 'en-GB', 'de-DE', 'fr-FR', 'de-CH', 'nl-NL', 'es-ES', 'pt-BR', 'sv-SE', 'en-IN']) {
    for (const value of [-987654321098.76, 1234567.89, 12.5, 1234]) {
      const text = format(locale, value);
      const chunks = figureChunks(text);
      assert.equal(chunks.join(''), text, `${locale} ${text}`);
      const last = chunks.at(-1);
      // The fraction never starts a piece of its own: the last piece has digits before its decimals.
      assert.match(last, /\d\D\d{2}|^\D*\d+\D*$/, `${locale} ${text} → ${chunks.join(' | ')}`);
      // The sign and currency are never alone.
      for (const chunk of chunks) assert.match(chunk, /\d/, `${locale} ${text} → ${chunks.join(' | ')}`);
    }
  }
});

test('comma decimals, spaced and apostrophe groups', () => {
  assert.deepEqual(figureChunks('1.234.567,89 €'), ['1.', '234.', '567,89 €']);
  assert.deepEqual(figureChunks('-1\u202f234\u202f567,89\u00a0€'), ['-1\u202f', '234\u202f', '567,89\u00a0€']);
  assert.deepEqual(figureChunks("CHF 1'234'567.89"), ["CHF 1'", "234'", '567.89']);
});

test('nothing to break: a short amount, a lone decimal, words and hidden amounts stay whole', () => {
  for (const text of ['€12.00', '0.00042 BTC', '12,5 %', '—', '••••', 'On track', '42']) {
    assert.deepEqual(figureChunks(text), [text], text);
  }
  // Grouping of one kind only: a single separator before three digits groups them.
  assert.deepEqual(figureChunks('$1,234'), ['$1,', '234']);
});

test('native digits break at their groups too: Arabic, Persian, Bengali, Devanagari, Thai', () => {
  const locales = ['ar-EG', 'ar-SA', 'fa-IR', 'bn-BD', 'hi-IN-u-nu-deva', 'mr-IN', 'th-TH-u-nu-thai'];
  for (const locale of locales) {
    for (const value of [-987654321098.76, 1234567.89, 1234]) {
      const text = format(locale, value);
      const chunks = figureChunks(text);
      const seen = `${locale} ${JSON.stringify(text)} → ${chunks.join(' | ')}`;
      // Unchanged when joined, direction marks included.
      assert.equal(chunks.join(''), text, seen);
      // Large amounts do break; a lone group of three or fewer before the decimals may not need to.
      if (Math.abs(value) > 1e6) assert.ok(chunks.length > 2, seen);
      // Every piece has digits: the sign and currency are never alone.
      for (const chunk of chunks) assert.match(chunk, /\p{Nd}/u, seen);
      // Only the last piece holds the decimal separator, with digits before and after it.
      for (const chunk of chunks.slice(0, -1)) assert.doesNotMatch(chunk, /\p{Nd}[.٫]\p{Nd}/u, seen);
      if (!Number.isInteger(value)) assert.match(chunks.at(-1), /\p{Nd}[.٫]\p{Nd}{2}/u, seen);
      // A piece never splits a group: each ends with a separator right after a digit, but the last.
      for (const chunk of chunks.slice(0, -1)) assert.match(chunk, /\p{Nd}[,٬]$/u, seen);
    }
  }
  assert.deepEqual(figureChunks('-৯,৮৭,৬৫,৪৩,২১,০৯৮.৭৬€'), ['-৯,', '৮৭,', '৬৫,', '৪৩,', '২১,', '০৯৮.৭৬€']);
});
