// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The savings rate and the usual month: which months count, and which stay a gap.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { savingsMonths, savingsSummary, usualMonth } from '../../../shared/cashflow/savings.mjs';
import { carCost } from '../../../shared/planning/planning.mjs';

const month = (m, income, spending) => ({
  month: m,
  income: income + 500,
  spending: spending + 500,
  usualIncome: income,
  usualSpending: spending,
});

test('savings use usual figures, start at the first month with money, and have no rate without income', () => {
  const rows = savingsMonths([month('2026-01', 0, 0), month('2026-02', 1000, 800), month('2026-03', 0, 200)]);
  assert.deepEqual(
    rows.map(r => [r.month, r.kept, r.rate]),
    [
      ['2026-02', 200, 20],
      ['2026-03', -200, null],
    ],
  );
});

test('the summary gives the rate of the totals, months saved, the current streak and the three-month trend', () => {
  const rows = savingsMonths([
    month('2026-01', 1000, 1100),
    month('2026-02', 1000, 900),
    month('2026-03', 1000, 900),
    month('2026-04', 1000, 800),
    month('2026-05', 1000, 700),
    month('2026-06', 2000, 1400),
  ]);
  const summary = savingsSummary(rows);
  assert.equal(Math.round(summary.rate * 10) / 10, 17.1, '1,200 kept of 7,000');
  assert.deepEqual([summary.months, summary.saved, summary.streak], [6, 5, 5]);
  // Last three: 1,100 of 4,000 = 27.5%; three before: 100 of 3,000 = 3.3%.
  assert.equal(Math.round(summary.trend * 10) / 10, 24.2);
  assert.equal(savingsSummary(rows.slice(0, 4)).trend, null, 'needs six months');
});

test('the usual month: income is the average reported usual income, the car’s one denominator', () => {
  const months = [month('2026-07', 4000, 3000), month('2026-08', 4400, 3600), month('2026-09', 0, 0)];
  const usual = usualMonth(months, '2026-10');
  assert.equal(usual.income, 4200, 'months with nothing booked are left out');
  assert.equal(usual.spent, 3300);
  assert.equal(usual.kept, 900);
  // Planning's spending and monthly investing never enter it: the share follows reported income alone.
  const car = carCost({ price: 25000, downPercent: 20, ratePercent: 0, years: 4, running: 300, income: usual.income });
  assert.ok(Math.abs(car.monthly - (20000 / 48 + 300)) < 1e-9);
  assert.ok(Math.abs(car.sharePercent - (car.monthly / 4200) * 100) < 1e-9, 'about 17% of 4,200');
  assert.equal(Math.round(car.sharePercent), 17);
  assert.deepEqual(usualMonth([], '2026-10'), { income: null, kept: null, spent: null }, 'no history: unknown');
  assert.equal(usualMonth([month('2026-09', 0, 800)], '2026-10').income, null, 'spending without income: unknown');
  assert.equal(carCost({ price: 25000, downPercent: 20, ratePercent: 0, years: 4, income: 0 }).sharePercent, null);
});

test('on the 3rd, before the pay arrives, the month under way doesn’t lower usual income', () => {
  // Rent is out, the salary isn't in yet: the current month shows spending and no income.
  const months = [month('2026-08', 4000, 3000), month('2026-09', 4400, 3200), month('2026-10', 0, 1500)];
  assert.equal(usualMonth(months, '2026-10').income, 4200, 'only August and September count');
  assert.equal(usualMonth([month('2026-10', 0, 1500)], '2026-10').income, null, 'no month over yet: unknown');
});

test('a usual month leaves out the month under way, unless it is all there is', () => {
  const month = (m, usualIncome, usualSpending) => ({ month: m, usualIncome, usualSpending });
  const months = [month('2026-04', 3000, 2000), month('2026-05', 3000, 2000), month('2026-06', 0, 300)];
  assert.deepEqual(usualMonth(months, '2026-06'), { income: 3000, kept: 1000, spent: 2000 });
  assert.deepEqual(usualMonth([month('2026-06', 0, 300)], '2026-06'), { income: null, kept: 0, spent: 300 });
});

test('a month whose figures are unknown is a gap: never counted, never a month saved', () => {
  const months = [
    { month: '2026-06', usualIncome: 1000, usualSpending: 600 },
    { month: '2026-07', usualIncome: null, usualSpending: null },
    { month: '2026-08', usualIncome: 1000, usualSpending: 800 },
  ];
  const rows = savingsMonths(months);
  assert.deepEqual(rows[1], { month: '2026-07', income: null, spending: null, kept: null, rate: null });
  const summary = savingsSummary(rows);
  assert.equal(summary.months, 2);
  assert.equal(summary.rate, 30);
  assert.equal(summary.streak, 1);
  assert.deepEqual(usualMonth(months, '2026-09'), { income: 1000, kept: 300, spent: 700 });
});

test('unknown finished months never let the month under way pass for the usual one', () => {
  const months = [
    { month: '2026-10', usualIncome: null, usualSpending: null },
    { month: '2026-11', usualIncome: null, usualSpending: null },
    { month: '2026-12', usualIncome: 4200, usualSpending: 300 },
  ];
  assert.deepEqual(usualMonth(months, '2026-12'), { income: null, kept: null, spent: null });
  // A new person with only this month still gets it.
  assert.deepEqual(usualMonth(months.slice(2), '2026-12'), { income: null, kept: 3900, spent: 300 });
  // Leading unknown months start the chart, as gaps.
  assert.equal(savingsMonths(months).length, 3);
});
