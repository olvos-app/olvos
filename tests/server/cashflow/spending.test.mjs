// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Spending patterns: repeating payments found in the rows, and categories against usual, month by month.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  cadenceOf,
  categoryChanges,
  categoryMonths,
  earlierPeriods,
  recurringPayments,
  spendingPlaces,
} from '../../../server/cashflow/spending.mjs';

// Synthetic payment histories (invented merchants, not real data).
const EUR = { id: 'eur', currency: 'EUR', fx: '1' };
const USD = { id: 'usd', currency: 'USD', fx: '0.9' };
const RATES = { EUR: '1', USD: '1.1111111111' };
let n = 0;
const pay = (date, description, amount, extra = {}) => ({
  id: `t${n++}`,
  accountId: 'eur',
  date,
  description,
  amount,
  kind: 'Expense',
  category: 'Subscriptions',
  ...extra,
});
const monthly = (description, amount, months, day = 3, extra = {}) =>
  months.map(m =>
    pay(`2026-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`, description, amount, extra),
  );

const account = {
  id: 'a',
  name: 'Current',
  kind: 'Cash',
  currency: 'EUR',
  amount: '0',
  fx: '1',
  fxDate: '2026-10-01',
  asOf: '2026-10-01',
};
const spend = (date, category, amount, extra = {}) => ({
  id: `t${n++}`,
  accountId: 'a',
  date,
  description: category,
  amount: `${amount}.00`,
  kind: 'Expense',
  category,
  ...extra,
});

test('cadence: weekly, monthly, yearly; irregular gaps are not recurring', () => {
  assert.equal(cadenceOf(['2026-01-03', '2026-02-03', '2026-03-04', '2026-04-03']).id, 'monthly');
  assert.equal(cadenceOf(['2026-01-05', '2026-01-12', '2026-01-19', '2026-01-26']).id, 'weekly');
  assert.equal(cadenceOf(['2024-03-01', '2025-03-01', '2026-03-02']).id, 'yearly');
  assert.equal(cadenceOf(['2026-01-03', '2026-01-20', '2026-03-28', '2026-04-02']), null);
  assert.equal(cadenceOf(['2026-01-03', '2026-02-03']), null, 'two monthly payments are not enough');
});

test('recurring payments: price changes, stopped ones, several bills from one merchant, other currencies', () => {
  const transactions = [
    ...monthly('NORVIK STREAM 12345', '9.99', [5, 6, 7]),
    ...monthly('NORVIK STREAM 12399', '11.99', [8, 9, 10]), // price went up
    ...monthly('CLOUDORA STORAGE', '2.99', [1, 2, 3, 4], 15), // stopped in April
    ...monthly('CLOUDORA STORAGE', '29.00', [1, 4, 7, 10], 20), // a second, quarterly bill
    ...monthly('VELTA GYM', '40.00', [7, 8, 9, 10], 1, { accountId: 'usd' }),
    ...monthly('FADEMO CLUB', '20.00', [6, 7, 8, 9], 15), // September's was the last: October's never came
    pay('2026-10-10', 'ONE OFF SHOP', '80.00'),
    pay('2026-10-12', 'ONE OFF SHOP', '15.00'),
    pay('2026-10-03', 'NORVIK STREAM', '11.99', { kind: 'Transfer' }), // not spending
  ];
  const result = recurringPayments(transactions, [EUR, USD], { currency: 'EUR', rates: RATES, today: '2026-10-30' });
  const named = name => result.items.filter(r => r.name === name);

  const stream = named('Norvik Stream');
  assert.equal(stream.length, 1, 'one subscription across the price change');
  assert.equal(stream[0].cadence, 'monthly');
  assert.equal(stream[0].amount, '11.99');
  assert.equal(stream[0].next, '2026-11-03', 'same day next month');
  assert.deepEqual([stream[0].change.from, stream[0].change.to], ['9.99', '11.99']);
  assert.ok(stream[0].active);

  const cloud = named('Cloudora Storage');
  assert.deepEqual(cloud.map(r => [r.cadence, r.active]).sort(), [
    ['monthly', false],
    ['quarterly', true],
  ]);
  const gym = named('Velta Gym')[0];
  assert.equal(gym.currency, 'USD');
  assert.ok(Math.abs(gym.value - 36) < 0.01, 'converted to the reporting currency');
  assert.equal(named('One Off Shop').length, 0);
  assert.equal(named('Fademo Club')[0].active, false, 'a missed payment means it stopped');
  // Monthly cost of active ones: 11.99 + 29/3 months + 36.
  assert.ok(Math.abs(result.monthly - (11.99 + (29 * 30.44) / 91.5 + 36)) < 0.5, String(result.monthly));
  assert.equal(result.items.at(-1).active, false, 'stopped payments are listed last');
});

test('earlier periods keep whole months whole', () => {
  assert.deepEqual(earlierPeriods('2026-10-01', '2026-10-31', 2), [
    { from: '2026-09-01', to: '2026-09-30' },
    { from: '2026-08-01', to: '2026-08-31' },
  ]);
  assert.deepEqual(earlierPeriods('2026-01-01', '2026-03-31', 1), [{ from: '2025-10-01', to: '2025-12-31' }]);
  assert.deepEqual(earlierPeriods('2026-10-10', '2026-10-19', 1), [{ from: '2026-09-30', to: '2026-10-09' }]);
});

test('categories against usual; a running month is compared with the same days of earlier months', () => {
  const t = (date, category, amount, kind = 'Expense') => ({ ...pay(date, category, amount), category, kind });
  const transactions = [
    ...[7, 8, 9].flatMap(m => [t(`2026-0${m}-05`, 'Groceries', '300.00'), t(`2026-0${m}-25`, 'Groceries', '100.00')]),
    ...[7, 8, 9].map(m => t(`2026-0${m}-02`, 'Transport', '60.00')),
    t('2026-10-05', 'Groceries', '420.00'),
    t('2026-10-12', 'Eating out', '90.00'),
    t('2026-10-02', 'Internal transfer', '999.00', 'Transfer'),
  ];
  const full = categoryChanges(transactions, [EUR], { from: '2026-10-01', to: '2026-10-31', today: '2026-11-15' });
  assert.equal(full.soFar, false);
  const groceries = full.categories.find(c => c.name === 'Groceries');
  assert.deepEqual([groceries.current, groceries.usual, groceries.change], [420, 400, 20]);
  assert.equal(full.categories.find(c => c.name === 'Transport').change, -60);
  assert.equal(full.categories.find(c => c.name === 'Eating out').usual, 0);
  assert.ok(!full.categories.some(c => c.name === 'Internal transfer'));
  assert.equal(full.total, 510);
  assert.equal(full.usual, 460);

  // On Oct 15, October so far is compared with Jul/Aug/Sep 1–15 (the 25th's groceries not yet due).
  const running = categoryChanges(transactions, [EUR], { from: '2026-10-01', to: '2026-10-31', today: '2026-10-15' });
  assert.equal(running.soFar, true);
  assert.equal(running.to, '2026-10-15');
  assert.equal(running.categories.find(c => c.name === 'Groceries').usual, 300);
  assert.deepEqual(running.compared[0], { from: '2026-09-01', to: '2026-09-15' });

  // Before any history there is nothing to compare with.
  const first = categoryChanges(transactions, [EUR], { from: '2026-07-01', to: '2026-07-31', today: '2026-10-30' });
  assert.equal(first.usual, null);
});

test('category spending month by month: biggest first, the rest as Other, one-offs left out, empty months unknown', () => {
  const transactions = [
    spend('2026-08-03', 'Groceries', 300),
    spend('2026-09-03', 'Groceries', 250),
    spend('2026-09-10', 'Rent', 900),
    spend('2026-09-12', 'Travel', 2000, { reviewed: 'oneoff' }),
    spend('2026-10-02', 'Groceries', 100),
    spend('2026-10-03', 'Books', 20),
    spend('2026-10-04', 'Games', 10),
  ];
  const result = categoryMonths(transactions, [account], { count: 4, top: 2, today: '2026-10-20' });
  assert.deepEqual(result.months, ['2026-07', '2026-08', '2026-09', '2026-10']);
  assert.equal(result.partial, true);
  assert.deepEqual(
    result.categories.map(c => [c.name, c.values]),
    [
      ['Rent', [null, 0, 900, 0]],
      ['Groceries', [null, 300, 250, 100]],
      ['Other', [null, 0, 0, 30]],
    ],
  );
  assert.equal(
    result.categories.some(c => c.name === 'Travel'),
    false,
    'a one-off says nothing about the trend',
  );
});

test('a running month longer than the one before is compared with all of it, never with its own first days', () => {
  const rows = [spend('2026-02-10', 'Groceries', 10), spend('2026-03-01', 'Groceries', 90)];
  const result = categoryChanges(rows, [account], { from: '2026-03-01', to: '2026-03-31', today: '2026-03-30' });
  assert.deepEqual(result.compared, [{ from: '2026-02-01', to: '2026-02-28' }]);
  assert.deepEqual([result.total, result.usual, result.categories[0].change], [90, 10, 80]);
});

test('spending with no exchange rate is unknown for its category and the total, never nothing', () => {
  const pounds = { ...account, id: 'gbp', currency: 'GBP' };
  const dollars = { ...account, id: 'usd', currency: 'USD' };
  const rows = [
    spend('2026-01-10', 'Eating out', 10, { accountId: 'gbp' }),
    spend('2026-01-11', 'Books', 5, { accountId: 'gbp' }),
    spend('2026-02-10', 'Eating out', 100, { accountId: 'usd' }),
    spend('2026-02-11', 'Books', 8, { accountId: 'gbp' }),
  ];
  const options = { currency: 'GBP', rates: null, today: '2026-03-15' };
  const changes = (from, to) => categoryChanges(rows, [pounds, dollars], { ...options, from, to });
  const of = (result, name) => result.categories.find(c => c.name === name);
  const now = changes('2026-02-01', '2026-02-28');
  assert.deepEqual([now.total, now.usual, now.unconverted], [null, 15, 1]);
  assert.deepEqual(of(now, 'Eating out'), { name: 'Eating out', current: null, usual: 10, change: null });
  assert.deepEqual(of(now, 'Books'), { name: 'Books', current: 8, usual: 5, change: 3 });
  const later = changes('2026-03-01', '2026-03-31');
  assert.deepEqual([later.total, later.usual, later.unconverted], [0, null, 1]);
  assert.deepEqual([of(later, 'Eating out').usual, of(later, 'Eating out').change], [null, null]);

  const months = categoryMonths(rows, [pounds, dollars], { ...options, count: 3, top: 1 });
  assert.equal(months.unconverted, 1);
  assert.deepEqual(
    months.categories.map(c => [c.name, c.values, c.total]),
    [
      ['Books', [5, 8, null], 13],
      ['Other', [10, null, null], null],
    ],
  );
  const places = spendingPlaces(
    rows.map(row => ({ ...row, place: { country: 'GB' } })),
    [pounds, dollars],
    { ...options, from: '2026-01-01', to: '2026-02-28' },
  );
  assert.deepEqual([places.total, places.placed, places.unconverted], [null, 23, 1]);
});
