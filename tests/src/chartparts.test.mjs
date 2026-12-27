// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The price chart's own arithmetic: bars by day, week and month, what each indicator needs, and trades by their day.
import assert from 'node:assert/strict';
import test from 'node:test';

import { areDaily, barsOf, gathered, stamp, tradesByDay } from '../../src/lib/chartBars.mjs';
import { canStudy, periodsOf } from '../../src/lib/chartStudies.mjs';

const day = (date, open, high, low, close, volume) => ({ date, open, high, low, close, volume });

test('a history becomes bars, oldest first, with a close alone standing for the whole bar', () => {
  const bars = barsOf([
    { date: '2026-03-03', close: 12 },
    day('2026-03-02', 10, 14, 9, 11, 500),
    { date: 'x', close: NaN },
  ]);
  assert.deepEqual(bars, [
    { timestamp: Date.UTC(2026, 2, 2), open: 10, high: 14, low: 9, close: 11, volume: 500 },
    { timestamp: Date.UTC(2026, 2, 3), open: 12, high: 12, low: 12, close: 12, volume: 0 },
  ]);
  assert.equal(stamp({ date: '2026-03-02', time: '09:30' }), Date.UTC(2026, 2, 2, 9, 30));
});

test('days gather into weeks from Monday and into months, keeping the range and adding the volume', () => {
  // Friday, the Sunday of the same week, then Monday, which is also a new month.
  const days = barsOf([
    day('2026-02-27', 10, 12, 8, 11, 100),
    day('2026-03-01', 11, 15, 10, 14, 50),
    day('2026-03-02', 14, 16, 13, 15, 70),
  ]);
  assert.deepEqual(
    gathered(days, 'week').map(({ timestamp: _, ...bar }) => bar),
    [
      { open: 10, high: 15, low: 8, close: 14, volume: 150 },
      { open: 14, high: 16, low: 13, close: 15, volume: 70 },
    ],
  );
  assert.deepEqual(
    gathered(days, 'month').map(bar => [bar.open, bar.close, bar.volume]),
    [
      [10, 11, 100],
      [11, 15, 120],
    ],
  );
  assert.deepEqual(gathered([], 'week'), []);
  // The bars given are left as they were.
  assert.equal(days[0].close, 11);
});

test('only whole days close together can be grouped', () => {
  const points = ['2026-03-02', '2026-03-03', '2026-03-04'].map(date => ({ date, close: 1 }));
  assert.equal(areDaily(barsOf(points), points), true);
  assert.equal(areDaily(barsOf(points.slice(1)), points.slice(1)), false);
  const timed = points.map(point => ({ ...point, time: '10:00' }));
  assert.equal(areDaily(barsOf(timed), timed), false);
  const monthly = ['2026-01-01', '2026-02-01', '2026-03-01'].map(date => ({ date, close: 1 }));
  assert.equal(areDaily(barsOf(monthly), monthly), false);
});

test('an indicator is offered only where the history can work it out', () => {
  const closes = { everyBar: false, hasVolume: false };
  assert.equal(canStudy('MA', closes), true);
  assert.equal(canStudy('KDJ', closes), false);
  assert.equal(canStudy('VOL', closes), false);
  assert.equal(canStudy('VOL', { everyBar: false, hasVolume: true }), true);
  assert.equal(canStudy('KDJ', { everyBar: true, hasVolume: false }), true);
});

test('typed periods are read as the indicator takes them, or not at all', () => {
  assert.deepEqual(periodsOf('MA', '20, 50 200'), [20, 50, 200]);
  assert.equal(periodsOf('MA', ''), null);
  assert.equal(periodsOf('MA', '1,2,3,4,5,6'), null);
  assert.deepEqual(periodsOf('MACD', '12;26;9'), [12, 26, 9]);
  assert.equal(periodsOf('MACD', '12, 26'), null);
  for (const text of ['0', '401', '2.5', 'ten']) assert.equal(periodsOf('CCI', text), null, text);
  assert.equal(periodsOf('SAR', '5'), null, 'it has no periods to set');
});

test('trades are listed by the day they were made', () => {
  const [a, b, c] = [{ date: '2026-03-02' }, { date: '2026-03-02T10:00' }, { date: '2026-03-04' }];
  assert.deepEqual(tradesByDay([a, b, c]), [
    { date: '2026-03-02', trades: [a, b] },
    { date: '2026-03-04', trades: [c] },
  ]);
});
