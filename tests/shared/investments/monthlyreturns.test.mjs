// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Returns by calendar month, rolling year and year, and which have too little history.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { monthlyReturns, rollingYear, yearlyFromMonths } from '../../../shared/investments/returns.mjs';

const round = rows => rows.map(r => ({ ...r, percent: Math.round(r.percent * 100) / 100 }));

test('monthly returns run from the last value before each month to its last value', () => {
  const series = [
    { date: '2026-01-10', value: 100 },
    { date: '2026-01-31', value: 110 },
    { date: '2026-02-15', value: 99 },
    { date: '2026-02-28', value: 104.5 },
    { date: '2026-03-31', value: 104.5 },
  ];
  assert.deepEqual(round(monthlyReturns(series)), [
    { month: '2026-01', percent: 10 },
    { month: '2026-02', percent: -5 },
    { month: '2026-03', percent: 0 },
  ]);
  assert.deepEqual(monthlyReturns([{ date: '2026-01-01', value: 100 }]), []);
  // Starting on the last day of a month: that month has nothing to show yet.
  assert.deepEqual(
    round(
      monthlyReturns([
        { date: '2026-01-31', value: 100 },
        { date: '2026-02-28', value: 102 },
      ]),
    ),
    [{ month: '2026-02', percent: 2 }],
  );
});

test('a rolling year needs twelve months before it, and years compound their months', () => {
  const months = Array.from({ length: 14 }, (_, i) => ({
    month: `${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`,
    percent: 1,
  }));
  const rolling = round(rollingYear(months));
  assert.deepEqual(
    rolling.map(r => r.month),
    ['2026-01', '2026-02'],
  );
  assert.equal(rolling[0].percent, 12.68, '1% a month for 12 months');
  assert.deepEqual(round(yearlyFromMonths(months)), [
    { year: '2025', percent: 12.68, months: 12 },
    { year: '2026', percent: 2.01, months: 2 },
  ]);
});
