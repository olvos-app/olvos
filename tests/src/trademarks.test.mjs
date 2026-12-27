// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A trade's arrow points at what is drawn: the line in a line chart, the bar's low or high otherwise.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { tradeClusters, tradePlace } from '../../src/lib/tradeMarks.mjs';

const at = day => Date.parse(`${day}T00:00:00Z`);
const bars = [
  { timestamp: at('2026-10-15'), low: 90, high: 120, close: 100 },
  { timestamp: at('2026-10-16'), low: 91, high: 121, close: 101 },
];

test('on a line, buys and sells sit at the close', () => {
  for (const kind of ['buy', 'sell']) {
    assert.deepEqual(tradePlace(bars, { date: '2026-10-15T10:00:00Z', kind }, true), {
      timestamp: at('2026-10-15'),
      value: 100,
    });
  }
});

test('on bars, a buy sits at the low and a sell at the high', () => {
  assert.equal(tradePlace(bars, { date: '2026-10-16', kind: 'buy' }, false).value, 91);
  assert.equal(tradePlace(bars, { date: '2026-10-16', kind: 'sell' }, false).value, 121);
});

test('a day without a bar takes the last one before it, and none before the first', () => {
  assert.equal(tradePlace(bars, { date: '2026-10-18', kind: 'buy' }, true).timestamp, at('2026-10-16'));
  assert.equal(tradePlace(bars, { date: '2026-10-14', kind: 'buy' }, true), null);
});

test('within a day, the arrow takes that day’s last bar', () => {
  const hours = [8, 15].map(h => ({ timestamp: at('2026-10-15') + h * 3_600_000, low: 1, high: 3, close: h }));
  assert.equal(tradePlace(hours, { date: '2026-10-15', kind: 'buy' }, true).value, 15);
});

test('trades on one bar share a marker; buys and sells together sit at the close', () => {
  const marks = [
    { date: '2026-10-15', kind: 'buy' },
    { date: '2026-10-15T15:00:00Z', kind: 'buy' },
    { date: '2026-10-16', kind: 'buy' },
    { date: '2026-10-16', kind: 'sell' },
    { date: '2026-10-01', kind: 'sell' },
  ];
  assert.deepEqual(tradeClusters(bars, marks, false), [
    { timestamp: at('2026-10-15'), value: 90, kind: 'buy', trades: [0, 1] },
    { timestamp: at('2026-10-16'), value: 101, kind: 'mixed', trades: [2, 3] },
  ]);
  assert.deepEqual(tradeClusters(bars, [], true), []);
});
