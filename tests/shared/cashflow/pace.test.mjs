// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What this month will come to: spent so far, bills still due, and day-to-day spending.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { billDates, monthPace } from '../../../shared/cashflow/pace.mjs';

test('bills still due this month fall where they fall: monthly once, weekly each week', () => {
  assert.deepEqual(billDates({ next: '2026-10-25', cadence: 'monthly' }, '2026-10-20', '2026-10-31'), ['2026-10-25']);
  assert.deepEqual(billDates({ next: '2026-11-01', cadence: 'monthly' }, '2026-10-20', '2026-10-31'), []);
  assert.deepEqual(billDates({ next: '2026-10-22', cadence: 'weekly' }, '2026-10-20', '2026-10-31'), [
    '2026-10-22',
    '2026-10-29',
  ]);
  assert.deepEqual(
    billDates({ next: '2026-10-20', cadence: 'monthly' }, '2026-10-20', '2026-10-31'),
    ['2026-10-20'],
    'today’s bill with no booked payment yet is still due',
  );
  assert.deepEqual(
    billDates({ next: '2026-10-20', cadence: 'monthly', manual: true }, '2026-10-20', '2026-10-31'),
    [],
    'a bill added by hand has nothing booked to follow',
  );
});

test('the month ends at what’s spent, plus bills still due, plus day-to-day spending at its usual rate', () => {
  const pace = monthPace({
    today: '2026-10-20',
    spentSoFar: 1_500,
    usualMonthly: 2_000,
    bills: [
      { next: '2026-10-25', cadence: 'monthly', value: 100, monthly: 100 },
      { next: '2026-11-01', cadence: 'monthly', value: 900, monthly: 900 }, // rent, already paid this month
      { next: '2026-10-22', cadence: 'weekly', value: 10, monthly: 43.48, active: false },
    ],
  });
  assert.equal(pace.daysLeft, 11);
  assert.equal(pace.billsLeft, 100);
  // Usual beyond bills: 2,000 − 1,000 = 1,000 a month, about 32.85 a day, for 11 days.
  assert.equal(Math.round(pace.dayToDay), 361);
  assert.equal(Math.round(pace.projected), 1_961);
});
