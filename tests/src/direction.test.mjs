// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reading direction: which languages turn the page around, and figures that stay in one piece inside their text.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import {
  directionNow,
  directionOf,
  figure,
  inSentence,
  readsRtl,
  setDirection,
  withPercents,
} from '../../src/lib/direction.mjs';

afterEach(() => setDirection('en'));

test('Arabic and Urdu read from the right, every other language from the left', () => {
  assert.deepEqual(['ar', 'ur', 'en', 'el', 'zh'].map(directionOf), ['rtl', 'rtl', 'ltr', 'ltr', 'ltr']);
  setDirection('ur');
  assert.deepEqual([readsRtl(), directionNow()], [true, 'rtl']);
  setDirection('de');
  assert.deepEqual([readsRtl(), directionNow()], [false, 'ltr']);
});

test('left-to-right text gets no hidden marks', () => {
  assert.equal(figure('-€5.00'), '-€5.00');
  assert.equal(inSentence('Core fund'), 'Core fund');
});

test('a figure keeps its sign and currency together in right-to-left text', () => {
  setDirection('ar');
  assert.equal(figure('-€5.00'), '\u2066-€5.00\u2069');
  assert.equal(inSentence('Core fund'), '\u2068Core fund\u2069');
  assert.equal(inSentence('28.4'), '28.4', 'digits stay beside the percent sign that follows');
  assert.equal(figure('1,200'), '1,200');
  const own = '\u200f-5.00 د.إ.';
  assert.equal(figure(own), own, 'one with right-to-left letters orders itself');
});

test('a percentage stays whole after right-to-left words', () => {
  assert.equal(withPercents('up 12%'), 'up 12%');
  setDirection('ur');
  assert.equal(withPercents('آپ کے اثاثوں کا 12.5%، ±5%'), 'آپ کے اثاثوں کا \u206612.5%\u2069، \u2066±5%\u2069');
});
