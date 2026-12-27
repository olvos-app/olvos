// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Names made from bank descriptions: each word starts with a capital, and Greek words keep their final sigma. Labels set
// inside a sentence start in lower case, unless they are written in capitals.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { midSentence, titleCase } from '../../../shared/core/text.mjs';

test('a lower-cased name gets a capital per word, in any script', () => {
  assert.equal(titleCase('sample coffee shop'), 'Sample Coffee Shop');
  assert.equal(titleCase('ελληνικο καφενειο'), 'Ελληνικο Καφενειο');
  assert.equal(titleCase(''), '');
  assert.equal(titleCase(null), '');
});

test('a Greek word ends in ς, wherever it stands, and a σ inside a word stays', () => {
  assert.equal(titleCase('προμηθεια συναλλαγματοσ'), 'Προμηθεια Συναλλαγματος');
  assert.equal(titleCase('λογαριασμοσ, τραπεζα'), 'Λογαριασμος, Τραπεζα');
  assert.equal(titleCase('σπιτι μασ 2'), 'Σπιτι Μας 2');
  // A word in another script is left as it is.
  assert.equal(titleCase('kiosk σ'), 'Kiosk Σ');
});

test('a label inside a sentence starts in lower case, and a word in capitals keeps its case', () => {
  assert.equal(midSentence('Net worth history'), 'net worth history');
  assert.equal(midSentence('Ελληνικό ιστορικό'), 'ελληνικό ιστορικό');
  assert.equal(midSentence('prices'), 'prices');
  assert.equal(midSentence('AAPL'), 'AAPL');
  assert.equal(midSentence('EUR to USD history'), 'EUR to USD history');
  assert.equal(midSentence('6M'), '6M');
  assert.equal(midSentence(''), '');
  assert.equal(midSentence(undefined), '');
});
