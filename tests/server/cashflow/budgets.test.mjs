// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Spending against its monthly limits: suggestions, flexible budgets, and purchases with no exchange rate.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { budgetStatus, createBudgets } from '../../../server/cashflow/budgets.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

const EUR = { id: 'eur', currency: 'EUR', fx: '1' };
const USD = { id: 'usd', currency: 'USD', fx: '0.9' };
const RATES = { EUR: '1', USD: '1.25' };
let n = 0;
const t = (date, category, amount, extra = {}) => ({
  id: `t${n++}`,
  accountId: 'eur',
  date,
  description: category,
  amount,
  kind: 'Expense',
  category,
  ...extra,
});
const history = [
  ...['2026-07', '2026-08', '2026-09'].flatMap(m => [
    t(`${m}-05`, 'Groceries', '300.00'),
    t(`${m}-02`, 'Housing', '850.00'),
  ]),
  t('2026-10-02', 'Housing', '850.00'),
  t('2026-10-05', 'Groceries', '200.00'),
  t('2026-10-06', 'Groceries', '50.00', { accountId: 'usd' }), // 40 in EUR
  t('2026-10-07', 'Travel', '500.00'),
  t('2026-10-08', 'Shopping', '100.00'),
  t('2026-10-09', 'Card repayment', '900.00', { kind: 'Transfer' }),
];

test('a month against its limits: over, near, fine, unbudgeted, other currencies, how far through', () => {
  const saved = {
    currency: 'EUR',
    limits: { Groceries: '250.00', Housing: '850.00', Travel: '400.00', Shopping: '500.00' },
  };
  const s = budgetStatus(history, [EUR, USD], saved, {
    month: '2026-10',
    currency: 'EUR',
    rates: RATES,
    today: '2026-10-15',
  });
  const of = name => s.items.find(i => i.category === name);
  assert.equal(of('Travel').state, 'over');
  assert.equal(of('Travel').left, -100);
  assert.equal(of('Groceries').spent, 240);
  assert.equal(of('Groceries').state, 'near');
  assert.equal(of('Housing').state, 'near', 'a bill paid in full is at its limit, not over it');
  assert.equal(of('Shopping').state, 'ok');
  assert.equal(s.items[0].category, 'Travel', 'most used first');
  assert.equal(s.unbudgeted, 0);
  assert.equal(s.elapsed, 15 / 31);
  assert.equal(s.limit, 2000);

  const fewer = budgetStatus(
    history,
    [EUR, USD],
    { currency: 'EUR', limits: { Travel: '400.00' } },
    { month: '2026-10', currency: 'EUR', rates: RATES, today: '2026-11-02' },
  );
  assert.equal(fewer.unbudgeted, 1190);
  assert.equal(fewer.elapsed, 1);
  const usd = budgetStatus(history, [EUR, USD], saved, {
    month: '2026-10',
    currency: 'USD',
    rates: RATES,
    today: '2026-10-15',
  });
  assert.equal(usd.items.find(i => i.category === 'Travel').limit, 500, 'limits convert to the reporting currency');
});

test('suggestions: the last three months’ average, rounded up', () => {
  const s = budgetStatus(
    history,
    [EUR],
    { currency: 'EUR', limits: {} },
    { month: '2026-10', currency: 'EUR', today: '2026-10-15' },
  );
  assert.deepEqual(s.suggested, { Housing: 850, Groceries: 300 });
  const none = budgetStatus(
    history,
    [EUR],
    { currency: 'EUR', limits: {} },
    { month: '2026-07', currency: 'EUR', today: '2026-10-15' },
  );
  assert.deepEqual(none.suggested, {});
});

test('budgets save, clear and reject bad input', async () => {
  await withStore(store => {
    store.save(emptyWorkspace());
    const budgets = createBudgets(store);
    assert.equal(budgets.save({ currency: 'EUR', limits: { Groceries: '300', Travel: '', Housing: '0' } }).saved, 1);
    const status = budgets.status({ month: '2026-10', currency: 'EUR' });
    assert.deepEqual(
      status.items.map(i => [i.category, i.limit]),
      [['Groceries', 300]],
    );
    assert.ok(
      status.categories.includes('Groceries') &&
        !status.categories.includes('Salary') &&
        !status.categories.includes('Internal transfer'),
    );
    assert.throws(() => budgets.save({ currency: 'EUR', limits: { Salary: '10' } }), /listed categories/);
    assert.throws(() => budgets.save({ currency: 'EUR', limits: { Groceries: 'lots' } }), /Enter an amount/);
    assert.throws(() => budgets.save({ currency: 'NOPE', limits: {} }), /currency/);
  });
});

test('flexible budget: bills are set aside, nothing is left unbudgeted, and switching keeps category limits', async () => {
  const account = { id: 'a', currency: 'EUR', fx: '1' };
  const row = (id, date, category, amount) => ({
    id,
    accountId: 'a',
    date,
    description: id,
    amount,
    kind: 'Expense',
    category,
  });
  const rows = [
    row('bill3', '2026-03-02', 'Housing', '800.00'),
    row('bill4', '2026-04-02', 'Housing', '800.00'),
    row('shop3', '2026-03-10', 'Groceries', '300.00'),
    row('shop4', '2026-04-10', 'Groceries', '500.00'),
    row('odd4', '2026-04-11', 'Uncategorized', '50.00'),
  ];
  const bills = { ids: new Set(['bill3', 'bill4']), monthly: 800 };
  const saved = { currency: 'EUR', limits: { Groceries: '100' }, model: 'flexible', flexible: '400' };
  const options = { month: '2026-04', currency: 'EUR', today: '2026-04-20', bills };
  const status = budgetStatus(rows, [account], saved, options);
  assert.equal(status.model, 'flexible');
  assert.equal(status.items.length, 1);
  assert.deepEqual([status.spent, status.left ?? status.items[0].left, status.items[0].state], [550, -150, 'over']);
  assert.equal(status.unbudgeted, 0);
  assert.equal(status.billsMonthly, 800);
  assert.equal(status.flexibleSuggested, 300, 'usual spending without bills');
  assert.deepEqual(
    status.history.map(h => h.month),
    ['2026-03'],
    'complete months only',
  );
  assert.equal(status.history[0].spent, 300);
  const byCategory = budgetStatus(rows, [account], { ...saved, model: 'categories' }, options);
  assert.equal(byCategory.items[0].category, 'Groceries');
  assert.equal(byCategory.history[0].spent, 300);
  assert.deepEqual(
    byCategory.saved,
    { limits: { Groceries: 100 }, flexible: 400, rollovers: {}, flexibleRollover: { rollover: false } },
    'the one not in use is kept',
  );
});

test('budgets count the purchases with no exchange rate that their spending leaves out', async () => {
  await withStore(store => {
    const cash = (id, currency, fx) => ({
      id,
      name: id,
      institution: 'Manual',
      kind: 'Cash',
      currency,
      amount: '0',
      fx,
      asOf: '2026-10-01',
      fxDate: '2026-10-01',
    });
    const row = (id, accountId, amount) => ({
      id,
      accountId,
      date: '2026-10-05',
      description: 'Shop',
      amount,
      kind: 'Expense',
      category: 'Groceries',
    });
    store.save({
      ...emptyWorkspace(),
      accounts: [cash('usd', 'USD', '0.9'), cash('isk', 'ISK', '0.0066')],
      transactions: [row('1', 'usd', '40.00'), row('2', 'isk', '9000')],
    });
    const budgets = createBudgets(store);
    budgets.save({ currency: 'USD', limits: { Groceries: '300' } });
    const status = budgets.status({ month: '2026-10', currency: 'USD', rates: { EUR: '1', USD: '1.1' } });
    assert.deepEqual([status.spent, status.unconverted], [40, 1]);
  });
});

test('budgets no rate converts are said to exist, in their own currency, never read as none', () => {
  const options = { month: '2026-10', currency: 'EUR', today: '2026-10-20', rates: { EUR: 1 } };
  const limits = { currency: 'USD', limits: { Groceries: '300' } };
  const status = budgetStatus([], [], limits, options);
  assert.deepEqual([status.items.length, status.unrated], [0, 'USD']);
  const flexible = budgetStatus([], [], { currency: 'USD', limits: {}, model: 'flexible', flexible: '900' }, options);
  assert.equal(flexible.unrated, 'USD');
  assert.equal(budgetStatus([], [], { currency: 'EUR', limits: {} }, options).unrated, null);
  assert.equal(budgetStatus([], [], limits, { ...options, rates: { EUR: 1, USD: 1.1 } }).unrated, null);
});

test('a payment with no exchange rate leaves what is left of its budget unknown; the other budgets keep theirs', () => {
  const krona = { id: 'isk', currency: 'ISK' };
  const list = [
    t('2026-10-05', 'Groceries', '100.00'),
    t('2026-10-06', 'Groceries', '9000', { accountId: 'isk' }),
    t('2026-10-07', 'Travel', '50.00'),
    t('2026-10-08', 'Shopping', '600.00'),
    t('2026-10-09', 'Shopping', '9000', { accountId: 'isk' }),
  ];
  const limits = { Groceries: '500.00', Travel: '400.00', Shopping: '500.00' };
  const s = budgetStatus(
    list,
    [EUR, krona],
    { currency: 'EUR', limits },
    {
      month: '2026-10',
      currency: 'EUR',
      rates: RATES,
      today: '2026-10-15',
    },
  );
  const of = name => s.items.find(i => i.category === name);
  assert.deepEqual([of('Groceries').left, of('Groceries').lacking, of('Groceries').spent], [null, true, 100]);
  assert.deepEqual([of('Travel').left, of('Travel').lacking], [350, undefined]);
  assert.deepEqual([of('Shopping').left, of('Shopping').state], [null, 'over'], 'already over by what is known');
});
