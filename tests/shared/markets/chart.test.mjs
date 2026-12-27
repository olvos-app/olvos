// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Chart geometry is display-only, but distorted time and missing values can change interpretation.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  nearestPoint,
  plotSegments,
  priceDecimals,
  segmentPath,
  smoothPath,
  timePositions,
  validCandle,
  valueScale,
} from '../../../shared/markets/chart.mjs';

test('chart spacing reflects elapsed days, including across daylight-saving changes', () => {
  assert.deepEqual(timePositions(['2026-03-28', '2026-03-29', '2026-04-07']), [0, 0.1, 1]);
  assert.equal(nearestPoint([0, 0.1, 1], 0.2), 1);
  assert.equal(nearestPoint([0, 0.1, 1], 0.8), 2);
  assert.deepEqual(timePositions(['2026-01-01']), [0.5]);
});

test('negative and flat values remain in the visible scale, even with a zero floor', () => {
  for (const values of [
    [-200, -100],
    [-10, 20],
    [0, 0],
    [100, 100],
  ]) {
    const scale = valueScale(values, 0);
    for (const value of values) assert.ok(scale.y(value) >= 0 && scale.y(value) <= 1);
    assert.ok(Number.isFinite(scale.y(0)));
  }
  assert.equal(valueScale([100, 200], 0).low, 0);
  assert.ok(valueScale([-10, 20], 0).low < 0);
  assert.ok(valueScale([100, 200]).low > 0);
  assert.equal(valueScale([null, NaN]), null);
});

test('unknown observations break the path instead of becoming zero or a connecting line', () => {
  const values = [10, 20, null, 30, NaN, 40];
  const segments = plotSegments(values, [0, 0.2, 0.4, 0.6, 0.8, 1], valueScale(values), 100, 100);
  assert.deepEqual(
    segments.map(s => s.map(p => p[0])),
    [[0, 20], [60], [100]],
  );
  assert.ok(segments.flat(2).every(Number.isFinite));
});

test('candles require complete finite OHLC within the reported range', () => {
  assert.ok(validCandle({ open: 10, high: 12, low: 8, close: 11 }));
  assert.ok(validCandle({ open: 10, high: 10, low: 10, close: 10 }));
  for (const row of [
    null,
    { close: 10 },
    { open: 9, high: 8, low: 7, close: 10 },
    { open: 9, high: 12, low: 11, close: 10 },
    { open: NaN, high: 12, low: 8, close: 10 },
  ]) {
    assert.ok(!validCandle(row));
  }
});

test('stepped paths hold the last observation until the next known point', () => {
  const segments = plotSegments([10, 20, null, 30], [0, 0.2, 0.5, 1], { y: n => n }, 100, 1);
  assert.equal(segmentPath(segments[0], true), 'M0,10 H20 V20');
  assert.equal(segmentPath(segments[1], true), 'M100,30');
  assert.equal(segmentPath(segments[0]), 'M0,10 L20,20');
});

test('a smooth line passes through every point and never overshoots between them', () => {
  const segment = [
    [0, 50],
    [10, 20],
    [20, 25],
    [30, 25],
    [40, 80],
  ];
  const d = smoothPath(segment);
  for (const [x, y] of segment.slice(1)) assert.ok(d.includes(` ${x},${y}`), `${x},${y} in ${d}`);
  const pieces = [...d.matchAll(/C([\d.-]+),([\d.-]+) ([\d.-]+),([\d.-]+) ([\d.-]+),([\d.-]+)/g)];
  assert.equal(pieces.length, segment.length - 1);
  pieces.forEach((m, i) => {
    const lo = Math.min(segment[i][1], segment[i + 1][1]);
    const hi = Math.max(segment[i][1], segment[i + 1][1]);
    for (const y of [Number(m[2]), Number(m[4])]) {
      assert.ok(y >= lo - 1e-9 && y <= hi + 1e-9, `piece ${i}: ${y} outside ${lo}..${hi}`);
    }
  });
  assert.match(d, /C23\.33,25 26\.67,25 30,25/);
  assert.equal(
    smoothPath([
      [0, 1],
      [5, 2],
    ]),
    'M0,1 L5,2',
  );
  assert.equal(smoothPath([[0, 1]]), 'M0,1');
});

test('the axis labels round amounts when that keeps the lines nearly as tall', () => {
  // A plan growing to about 2.3M from zero: €0 · €1.2M · €2.4M, not €0 · €1.3M · €2.5M.
  const plan = valueScale([0, 400_000, 1_200_000, 2_300_000], 0);
  assert.deepEqual(plan.ticks, [2_400_000, 1_200_000, 0]);
  for (const value of [0, 2_300_000]) assert.ok(plan.y(value) >= 0 && plan.y(value) <= 1);
  // A net worth moving between 130K and 140K: €129K · €135K · €141K, the line no shorter for the rounding.
  assert.deepEqual(valueScale([130_000, 135_500, 140_000]).ticks, [141_000, 135_000, 129_000]);
  assert.deepEqual(valueScale([29_175, 29_463]).ticks, [30_000, 29_000, 28_000]);
  const crossing = valueScale([-10, 20], 0);
  assert.ok(crossing.high - crossing.low < 40);
});

test('a chart of only zeros labels whole steps, never fractions that round to the same label', () => {
  assert.deepEqual(valueScale([0, 0, 0], 0).ticks, [2, 1, 0]);
  assert.deepEqual(valueScale([0, 0]).ticks, [1, 0, -1]);
  assert.equal(valueScale([0, 0], 0).y(0), 1);
});

test('a price below one keeps its own range on the axis and enough decimals to read', () => {
  const small = valueScale([0.75, 0.4, 0.25, 0.26]);
  assert.ok(small.low >= 0 && small.low <= 0.25);
  assert.ok(small.high >= 0.75 && small.high < 0.9);
  assert.ok(small.ticks.every(tick => tick >= 0));
  // A coin worth a thousandth of a cent still has a readable axis.
  const tiny = valueScale([0.0000123, 0.0000131]);
  assert.ok(tiny.low > 0 && tiny.high < 0.00002);
  assert.deepEqual(
    [130.5, 1, 0.2468, 0.05, 0.00001234, 0.000000000001, 0, -0.2468].map(n => priceDecimals(n, 2)),
    [2, 2, 4, 5, 8, 10, 2, 4],
  );
  assert.equal(priceDecimals(0.5, 0), 4);
});

test('a roof is the top edge of the axis: a drawdown labels 0 and nothing above it', () => {
  const scale = valueScale([0, -0.04, -0.12, -0.07, 0], null, 0);
  assert.equal(scale.high, 0);
  assert.ok(
    scale.ticks.every(tick => tick <= 0),
    `ticks ${scale.ticks}`,
  );
  assert.equal(scale.ticks[0], 0);
  assert.ok(scale.low <= -0.12);
  assert.ok(scale.y(0) === 0 && scale.y(scale.low) === 1);
  assert.deepEqual(valueScale([0, 0], null, 0).ticks, [0, -1, -2]);
  assert.ok(!Object.is(valueScale([0, -0.1], null, 0).ticks[0], -0), 'never a minus zero');
});
