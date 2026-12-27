// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A compared listing's line beside a chart's bars: which close each bar takes, and when the line is drawn again.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { besideBars, besideKey } from '../../src/lib/compareLine.mjs';

const DAY = 86_400_000;
const start = Date.UTC(2026, 9, 5); // a Monday
const bars = [0, 1, 2].map(i => ({ timestamp: start + i * DAY }));
const other = closes => closes.map((close, i) => ({ at: start + i * DAY + 3_600_000, close }));

test('each bar takes the other listing’s close within its own day', () => {
  assert.deepEqual(besideBars(bars, other([100, 110, 120]), 'day', true), { closes: [100, 110, 120], base: 0 });
});

test('a close after the last bar’s day is never taken', () => {
  const later = [...other([100, 110, 120]), { at: start + 3 * DAY + 3_600_000, close: 999 }];
  assert.deepEqual(besideBars(bars, later, 'day', true).closes, [100, 110, 120]);
});

test('with nothing in common there is no base', () => {
  assert.deepEqual(besideBars(bars, [], 'day', true), { closes: [undefined, undefined, undefined], base: -1 });
});

test('a correction mid-history changes the key, though the count and the last close stay', () => {
  const was = besideKey('Gold', 'day', besideBars(bars, other([100, 110, 120]), 'day', true).closes);
  const corrected = besideKey('Gold', 'day', besideBars(bars, other([100, 150, 120]), 'day', true).closes);
  const lastOnly = besideKey('Gold', 'day', besideBars(bars, other([100, 110, 121]), 'day', true).closes);
  const same = besideKey('Gold', 'day', besideBars(bars, other([100, 110, 120]), 'day', true).closes);
  assert.notEqual(corrected, was);
  assert.notEqual(lastOnly, was);
  assert.equal(same, was);
});

test('another listing or grouping changes the key; a gap is part of it', () => {
  const closes = [100, undefined, 120];
  assert.notEqual(besideKey('Gold', 'day', closes), besideKey('Silver', 'day', closes));
  assert.notEqual(besideKey('Gold', 'day', closes), besideKey('Gold', 'week', closes));
  assert.notEqual(besideKey('Gold', 'day', closes), besideKey('Gold', 'day', [100, 120, undefined]));
});

test('a week’s bar takes the last close of its week, not of the week after', () => {
  const weeks = [{ timestamp: start }, { timestamp: start + 7 * DAY }];
  const closes = [
    { at: start + 1 * DAY, close: 1 },
    { at: start + 4 * DAY, close: 2 },
    { at: start + 8 * DAY, close: 3 },
  ];
  assert.deepEqual(besideBars(weeks, closes, 'week', true).closes, [2, 3]);
});
