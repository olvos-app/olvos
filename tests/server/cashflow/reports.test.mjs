// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reports, the money flow and the year in review agree with each other and with the rest of the app.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildReport, createReports, moneyFlow, yearInReview } from '../../../server/cashflow/reports.mjs';
import { metrics } from '../../../shared/core/domain.mjs';
import { withStore } from '../../lib/store.mjs';

const account = {
  id: 'a',
  name: 'Bank',
  currency: 'EUR',
  fx: '1',
  kind: 'Cash',
  amount: '0',
  asOf: '2026-01-01',
  fxDate: '2026-01-01',
};
let n = 0;
const t = (date, description, amount, kind = 'Expense', category = 'Groceries', extra = {}) => ({
  id: `t${n++}`,
  accountId: 'a',
  date,
  description,
  amount,
  kind,
  category,
  ...extra,
});
const rows = [
  t('2025-06-01', 'ACME PAY', '1000.00', 'Income', 'Salary'),
  t('2025-06-05', 'QORVEX MARKET', '300.00'),
  t('2026-01-10', 'QORVEX MARKET', '100.00'),
  t('2026-02-10', 'VELDA FUEL', '50.00', 'Expense', 'Transport', { tags: ['car', 'work'] }),
  t('2026-02-15', 'MIXED SHOP', '40.00', 'Expense', 'Groceries', {
    splits: [
      { category: 'Groceries', amount: '30.00' },
      { category: 'Transport', amount: '10.00' },
    ],
  }),
  t('2026-02-16', 'QORVEX RETURN', '20.00', 'Income', 'Groceries', { refundOf: 'x' }),
  t('2026-02-20', 'ACME PAY', '2000.00', 'Income', 'Salary'),
  t('2026-02-21', 'Own savings', '500.00', 'Transfer', 'Internal transfer'),
  t('2026-02-22', 'Card waiting', '70.00', 'Expense', 'Groceries', { pending: true }),
];
const period = { from: '2026-01-01', to: '2026-12-31' };

test('report: splits by part, refunds reduce, transfers and pending stay out, and totals match the rest of the app', () => {
  const r = buildReport(rows, [account], period);
  assert.deepEqual(
    r.rows.map(x => [x.name, x.total]),
    [
      ['Groceries', 110],
      ['Transport', 60],
    ],
  );
  const app = metrics(
    { accounts: [account], transactions: rows.filter(x => !x.pending) },
    { start: period.from, end: period.to },
  );
  assert.equal(r.total, app.spending);
});

test('report: columns, income and net', () => {
  const months = buildReport(rows, [account], { ...period, over: 'month' });
  assert.deepEqual(months.columns, ['2026-01', '2026-02']);
  assert.equal(months.rows[0].cells['2026-01'], 100);
  assert.equal(months.columnTotals['2026-02'], 70);
  assert.deepEqual(buildReport(rows, [account], { from: '2025-01-01', to: period.to, over: 'quarter' }).columns, [
    '2025 Q2',
    '2026 Q1',
  ]);
  assert.equal(buildReport(rows, [account], { ...period, show: 'income' }).total, 2000);
  assert.equal(buildReport(rows, [account], { ...period, show: 'net' }).total, 2000 - 170);
});

test('report: a payment with two tags is in both rows but once in the total', () => {
  const r = buildReport(rows, [account], { ...period, by: 'tag' });
  assert.equal(r.rows.find(x => x.name === 'car').total, 50);
  assert.equal(r.rows.find(x => x.name === 'work').total, 50);
  assert.equal(r.total, 170);
});

test('report: groups by merchant, and rejects unknown choices', () => {
  const r = buildReport(rows, [account], { ...period, by: 'merchant' });
  assert.ok(r.rows.some(x => /qorvex/i.test(x.name)));
  assert.throws(() => buildReport(rows, [account], { ...period, show: 'nope' }), /Choose/);
});

test('flow: both sides add up, with Kept or From savings', () => {
  const kept = moneyFlow(rows, [account], period);
  const sum = side => side.reduce((s, x) => s + x.value, 0);
  assert.equal(sum(kept.left), sum(kept.right));
  assert.equal(kept.right.find(x => x.kept).value, 1830);
  const short = moneyFlow(rows, [account], { from: '2026-01-01', to: '2026-01-31' });
  assert.equal(short.left[0].name, 'From savings');
  assert.equal(sum(short.left), sum(short.right));
});

test('year in review: highlights, comparison, and a running year is marked', () => {
  const y = yearInReview(rows, [account], { year: '2026', today: '2026-10-30' });
  assert.deepEqual(y.years, ['2026', '2025']);
  assert.equal(y.running, true);
  assert.deepEqual([y.income, y.spending, y.kept], [2000, 170, 1830]);
  assert.equal(y.previous.spending, 300);
  assert.equal(y.categories[0].name, 'Groceries');
  assert.equal(y.biggestMonth.month, '2026-01');
  assert.equal(y.biggestPayment.value, 100);
  assert.deepEqual(
    y.months.map(m => [m.month, m.income, m.spending]),
    [
      ['2026-01', 0, 100],
      ['2026-02', 2000, 70],
    ],
  );
  assert.equal(yearInReview(rows, [account], { year: '2025', today: '2026-10-30' }).previous, null);
  assert.equal(yearInReview([], [account], { year: '2026' }), null);
  const early = yearInReview(rows, [account], { year: '2026', today: '2026-03-01' });
  assert.equal(early.previous, null, 'a running year meets only the same days of the last one');
  assert.equal(yearInReview(rows, [account], { year: '2026', today: '2027-01-02' }).previous.spending, 300);
});

test('saved reports: name required, deleted on request', async () => {
  await withStore(store => {
    const reports = createReports(store);
    assert.throws(() => reports.save({ name: ' ', show: 'spending', by: 'category', over: 'total' }), /name/);
    const { id } = reports.save({ name: 'Fuel', show: 'spending', by: 'tag', over: 'month' });
    assert.equal(reports.saved().length, 1);
    reports.remove({ id });
    assert.equal(reports.saved().length, 0);
  });
});

test('a payment with no exchange rate is left out of every report and counted, never read as zero', () => {
  const krona = { ...account, id: 'k', name: 'Krona', currency: 'ISK', fx: '0.0066' };
  const list = [
    t('2026-03-02', 'ACME PAY', '1000.00', 'Income', 'Salary'),
    t('2026-03-03', 'QORVEX MARKET', '100.00'),
    { ...t('2026-03-04', 'BAKERY', '9000'), accountId: 'k' },
    { ...t('2026-03-05', 'BAKERY', '3000'), accountId: 'k' },
  ];
  const options = { currency: 'USD', rates: { EUR: '1', USD: '1.25' } };
  const report = buildReport(list, [account, krona], { ...period, ...options });
  assert.deepEqual([report.total, report.unconverted], [125, 2]);
  const flow = moneyFlow(list, [account, krona], { ...period, ...options });
  assert.deepEqual([flow.income, flow.spending, flow.unconverted], [1250, 125, 2]);
  // Out of the period, not counted.
  assert.equal(buildReport(list, [account, krona], { from: '2026-04-01', ...options }).unconverted, 0);
  const year = yearInReview(list, [account, krona], { year: 2026, ...options, today: '2026-06-01' });
  assert.deepEqual([year.spending, year.unconverted], [125, 2]);
  // What was kept is a difference of the two, so it is unknown, in the year, the flow and money in less money out.
  assert.deepEqual([year.kept, year.savingsRate], [null, null]);
  assert.deepEqual(flow.right.at(-1), { name: 'Not known', other: true, value: 1125 });
  const net = buildReport(list, [account, krona], { ...period, ...options, show: 'net', over: 'month' });
  assert.deepEqual([net.total, net.columnTotals['2026-03']], [null, null]);
  // The rows it would stand in are as unknown as the total; the others keep their figure.
  const byTag = buildReport(list, [account, krona], { ...period, ...options, show: 'net', by: 'tag', over: 'month' });
  assert.deepEqual(byTag.rows, [{ name: 'No tag', total: null, cells: { '2026-03': null } }]);
  const byAccount = buildReport(list, [account, krona], { ...period, ...options, show: 'net', by: 'account' });
  assert.deepEqual(
    byAccount.rows.map(r => [r.name, r.total]),
    [
      [account.name, 1125],
      ['Krona', null],
    ],
  );
  // Nor is a year set against one with a payment left out.
  const after = [...list, t('2027-03-02', 'ACME PAY', '1000.00', 'Income', 'Salary')];
  const next = yearInReview(after, [account, krona], { year: 2027, ...options, today: '2028-01-01' });
  assert.deepEqual([next.kept, next.previous], [1250, null]);
  // Only payments without a rate: the year is still there, with what was left out said.
  const onlyKrona = yearInReview(list.slice(2), [account, krona], { year: 2026, ...options, today: '2026-06-01' });
  assert.deepEqual([onlyKrona.year, onlyKrona.spending, onlyKrona.unconverted], ['2026', 0, 2]);
});

test('flow: a category refunded more than it cost stands on the other side, so both still add up', () => {
  const row = (id, amount, kind, category) => ({
    id,
    accountId: account.id,
    date: '2026-02-10',
    description: id,
    amount,
    kind,
    category,
  });
  const flow = moneyFlow(
    [
      row('pay', '200.00', 'Income', 'Salary'),
      row('food', '200.00', 'Expense', 'Groceries'),
      { ...row('returned', '20.00', 'Income', 'Clothes'), refundOf: 'coat' },
    ],
    [account],
    { from: '2026-02-01', to: '2026-02-28' },
  );
  const sum = side => side.reduce((s, x) => s + x.value, 0);
  assert.deepEqual([flow.spending, sum(flow.left), sum(flow.right), flow.total], [180, 220, 220, 220]);
  assert.equal(flow.left.find(x => x.name === 'Refunds').value, 20);
});
