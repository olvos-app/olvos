// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Calendar arithmetic: days, months, pay periods and ranges, whatever the time zone.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { metrics } from '../../../shared/core/domain.mjs';
import {
  addDays,
  addMonthsClamped,
  daysBetween,
  formatPeriod,
  inPeriod,
  isPayPeriod,
  localDate,
  monthEnd,
  payPeriod,
  periodRange,
  shiftMonth,
  shiftPayPeriod,
  shiftPeriod,
  utcDay,
  wholeMonthsBetween,
} from '../../../shared/core/period.mjs';

const fixture = () => ({
  version: 1,
  demo: false,
  accounts: [
    {
      id: 'a',
      name: 'Cash',
      institution: 'Manual',
      kind: 'Cash',
      currency: 'EUR',
      amount: '100.00',
      fx: '1',
      asOf: '2026-10-01',
      fxDate: '2026-10-01',
    },
  ],
  transactions: [],
});

test('"today" is the device day in the browser and the UTC day on the server', () => {
  // Half past midnight on 1 January on this machine's clock, whatever its time zone.
  assert.equal(localDate(new Date(2026, 0, 1, 0, 30)), '2026-01-01');
  // Half past eleven at night in UTC is still that UTC day, wherever the server runs.
  assert.equal(utcDay(new Date(Date.UTC(2026, 0, 1, 23, 30))), '2026-01-01');
});

test('calendar arithmetic ignores time zones and clamps months', () => {
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('2024-12-31', 1), '2025-01-01');
  assert.equal(addMonthsClamped('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonthsClamped('2024-01-31', 1), '2024-02-29');
  assert.equal(addMonthsClamped('2026-03-31', -1), '2026-02-28');
});

test('a pay period runs from one payday to the day before the next, the latest to the next expected one', () => {
  const pay = { dates: ['2026-07-24', '2026-08-25', '2026-09-25'], next: '2026-10-25' };
  assert.equal(payPeriod(pay, '2026-07-01'), null);
  assert.deepEqual(payPeriod(pay, '2026-08-01'), { start: '2026-07-24', end: '2026-08-24' });
  assert.deepEqual(payPeriod(pay, '2026-08-25'), { start: '2026-08-25', end: '2026-09-24' });
  assert.deepEqual(payPeriod(pay, '2026-10-10'), { start: '2026-09-25', end: '2026-10-24' });
  // A late pay: the current period runs on to today, never ending before it.
  assert.deepEqual(payPeriod(pay, '2026-10-28'), { start: '2026-09-25', end: '2026-10-28' });
  assert.equal(payPeriod(null, '2026-10-10'), null);
});

test('pay periods are recognised and stepped one pay at a time, never past the current one', () => {
  const pay = { dates: ['2026-07-24', '2026-08-25', '2026-09-25'], next: '2026-10-25' };
  const current = payPeriod(pay, '2026-10-10');
  assert.ok(isPayPeriod(current, pay));
  assert.ok(isPayPeriod({ start: '2026-08-25', end: '2026-09-24' }, pay));
  assert.ok(!isPayPeriod({ start: '2026-08-25', end: '2026-09-20' }, pay));
  assert.ok(!isPayPeriod({ start: '2026-08-01', end: '2026-08-31' }, pay));
  assert.ok(!isPayPeriod({ start: '', end: '' }, pay));
  // The latest is still itself while its pay is late and its end moves on.
  assert.ok(isPayPeriod({ start: '2026-09-25', end: '2026-10-28' }, pay));
  // A shorter range from the latest payday is a custom one.
  assert.ok(!isPayPeriod({ start: '2026-09-25', end: '2026-09-30' }, pay));
  // Chosen before the pay came two days early: still that pay period.
  const early = { dates: [...pay.dates, '2026-10-23'], next: '2026-11-23' };
  assert.ok(isPayPeriod({ start: '2026-09-25', end: '2026-10-24' }, early));
  assert.deepEqual(shiftPayPeriod({ start: '2026-09-25', end: '2026-10-24' }, early, 1, '2026-10-28'), {
    start: '2026-10-23',
    end: '2026-11-22',
  });

  assert.deepEqual(shiftPayPeriod(current, pay, -1, '2026-10-10'), { start: '2026-08-25', end: '2026-09-24' });
  assert.equal(shiftPayPeriod(current, pay, 1, '2026-10-10'), null);
  const first = { start: '2026-07-24', end: '2026-08-24' };
  assert.equal(shiftPayPeriod(first, pay, -1, '2026-10-10'), null);
  assert.deepEqual(shiftPayPeriod({ start: '2026-08-25', end: '2026-09-24' }, pay, 1, '2026-10-28'), {
    start: '2026-09-25',
    end: '2026-10-28',
  });
});

test('days between dates and days moved are whole calendar days, across clock changes, leap days and year ends', () => {
  const DAY = 86_400_000;
  const iso = ms => new Date(ms).toISOString().slice(0, 10);
  // Two leap days, a century without one, both clock changes and several year ends.
  for (const [first, days] of [
    ['2023-12-25', 1200],
    ['2100-02-20', 20],
  ]) {
    for (let i = 0; i < days; i++) {
      const date = iso(Date.parse(first) + i * DAY);
      for (const by of [-365, -45, -7, -1, 0, 1, 31, 90]) {
        const moved = addDays(date, by);
        assert.equal(moved, iso(Date.parse(date) + by * DAY));
        assert.equal(moved, iso(Date.parse(`${date}T00:00:00Z`) + by * DAY));
        assert.equal(moved, iso(Date.parse(`${date}T12:00:00Z`) + by * DAY));
        // Exactly whole, so rounding takes nothing away: the plain quotient is the same number.
        assert.equal(daysBetween(date, moved), by);
        assert.equal((Date.parse(moved) - Date.parse(date)) / DAY, by);
      }
      assert.equal(monthEnd(date.slice(0, 7)), addDays(`${shiftMonth(date.slice(0, 7), 1)}-01`, -1));
    }
  }
  assert.equal(daysBetween('2026-01-01', null), NaN);
});

test('whole months between two days count a month once its day has come, and never below zero', () => {
  assert.equal(wholeMonthsBetween('2026-01-31', '2026-02-28'), 0);
  assert.equal(wholeMonthsBetween('2026-01-15', '2026-03-15'), 2);
  assert.equal(wholeMonthsBetween('2025-11-20', '2026-11-19'), 11);
  assert.equal(wholeMonthsBetween('2026-05-01', '2026-01-01'), 0);
});

test('date ranges include end days, cross month boundaries and all time', async () => {
  assert.deepEqual(periodRange('month', '2024-02-10'), { start: '2024-02-01', end: '2024-02-29' });
  assert.deepEqual(periodRange('7days', '2026-03-03'), { start: '2026-02-25', end: '2026-03-03' });
  assert.deepEqual(periodRange('ytd', '2026-10-28'), { start: '2026-01-01', end: '2026-10-28' });
  assert.equal(inPeriod('2026-03-03', periodRange('7days', '2026-03-03')), true);
  assert.equal(inPeriod('2026-03-04', periodRange('7days', '2026-03-03')), false);
  assert.equal(inPeriod('1999-01-01', periodRange('all')), true);
  const w = fixture();
  w.transactions = ['2025-12-31', '2026-01-01', '2026-12-31', '2027-01-01'].map((date, i) => ({
    id: String(i),
    accountId: 'a',
    date,
    amount: '10.00',
    kind: 'Income',
    description: 'Income',
    category: 'Salary',
  }));
  assert.equal(metrics(w, periodRange('year', '2026-10-28')).income, 20);
  assert.equal(metrics(w, periodRange('custom', '2026-01-01', '2026-01-01')).income, 10);
});

test('period stepping respects calendar months, leap years and inclusive custom ranges', async () => {
  assert.deepEqual(shiftPeriod(periodRange('month', '2024-03-15'), 'month', -1), {
    start: '2024-02-01',
    end: '2024-02-29',
  });
  assert.deepEqual(shiftPeriod({ start: '2026-01-01', end: '2026-01-07' }, 'custom', 1), {
    start: '2026-01-08',
    end: '2026-01-14',
  });
  assert.deepEqual(shiftPeriod({ start: '', end: '' }, 'all', 1), { start: '', end: '' });
  assert.equal(formatPeriod({ start: '', end: '' }), 'All time');
  assert.equal(formatPeriod({ start: '2026-10-01', end: '2026-10-31' }), 'October 2026');
  assert.equal(formatPeriod({ start: '2024-02-01', end: '2024-02-29' }), 'February 2024');
  assert.equal(formatPeriod({ start: '2026-01-01', end: '2026-12-31' }), '2026');
  assert.notEqual(formatPeriod({ start: '2026-10-01', end: '2026-10-30' }), 'October 2026');
  assert.notEqual(formatPeriod({ start: '2026-09-01', end: '2026-10-31' }), 'October 2026');
});

test('rolling months ending at a month’s end are whole months; ending mid-month, the day after the same day back', async () => {
  assert.equal(periodRange('3months', '2026-12-31').start, '2026-10-01');
  assert.equal(periodRange('3months', '2026-11-30').start, '2026-09-01');
  assert.equal(periodRange('3months', '2026-05-31').start, '2026-03-01');
  assert.equal(periodRange('6months', '2026-08-31').start, '2026-03-01');
  assert.equal(periodRange('12months', '2024-02-29').start, '2023-03-01');
  assert.equal(periodRange('3months', '2026-10-20').start, '2026-07-21');
  assert.equal(
    periodRange('3months', '2026-05-30').start,
    '2026-03-01',
    'the 30th back is February’s last day, then one on',
  );
  assert.equal(periodRange('12months', '2026-03-15').start, '2025-03-16');
});
