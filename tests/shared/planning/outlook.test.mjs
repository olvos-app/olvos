// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Net worth ahead at three returns, from what is saved each month, debts and life events.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { netWorthOutlook } from '../../../shared/accounts/outlook.mjs';

test('the outlook adds each month’s saving and grows what’s invested at three returns', () => {
  const rows = netWorthOutlook({
    netWorth: 100_000,
    invested: 60_000,
    monthly: 1_000,
    rates: { low: 4, base: 7, high: 10 },
  });
  assert.equal(rows.length, 12);
  const year = rows.at(-1);
  // 100,000 + 12 × 1,000 + 60,000 × the year's return.
  assert.deepEqual([Math.round(year.low), Math.round(year.base), Math.round(year.high)], [114_400, 116_200, 118_000]);
  assert.ok(rows.every(r => r.low <= r.base && r.base <= r.high));
});

test('spending more than earned lowers it, and debts don’t grow as if invested', () => {
  const rows = netWorthOutlook({
    netWorth: 10_000,
    invested: -500,
    monthly: -200,
    rates: { low: 4, base: 7, high: 10 },
    months: 6,
  });
  assert.deepEqual(
    rows.map(r => r.base),
    [9_800, 9_600, 9_400, 9_200, 9_000, 8_800],
  );
});

test('life events: costs come off and paused months add nothing', () => {
  const plain = netWorthOutlook({
    netWorth: 100_000,
    invested: 0,
    monthly: 1_000,
    rates: { low: 0, base: 0, high: 0 },
    months: 3,
  });
  const events = { costs: [0, 5_000, 0], paused: [false, false, true] };
  const rows = netWorthOutlook({
    netWorth: 100_000,
    invested: 0,
    monthly: 1_000,
    rates: { low: 0, base: 0, high: 0 },
    months: 3,
    events,
  });
  assert.deepEqual(
    plain.map(r => r.base),
    [101_000, 102_000, 103_000],
  );
  assert.deepEqual(
    rows.map(r => r.base),
    [101_000, 97_000, 97_000],
  );
});
