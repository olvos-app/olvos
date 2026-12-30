// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Transfers and refunds paired across accounts, once each, and what confirming them changes.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { budgetStatus } from '../../../server/cashflow/budgets.mjs';
import { createCategorization } from '../../../server/cashflow/categorization.mjs';
import { findRefunds, findTransfers } from '../../../server/cashflow/matching.mjs';
import { categoryChanges } from '../../../server/cashflow/spending.mjs';
import { metrics } from '../../../shared/core/domain.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

const accounts = [
  { id: 'a', currency: 'EUR' },
  { id: 'b', currency: 'EUR' },
  { id: 'u', currency: 'USD' },
];
let n = 0;
const t = (accountId, date, description, amount, kind, extra = {}) => ({
  id: `t${n++}`,
  accountId,
  date,
  description,
  amount,
  kind,
  category: 'Uncategorized',
  ...extra,
});

test('transfers: a bank-side card repayment pairs with the card’s Transfer in, once', () => {
  const withCard = [...accounts, { id: 'card', currency: 'EUR', kind: 'Debt' }, { id: 'c2', currency: 'EUR' }];
  const paid = t('a', '2026-06-03', 'VISA 4321 PAYMENT', '500.00', 'Expense');
  const onCard = t('card', '2026-06-04', 'Payment received', '500.00', 'Transfer');
  const pairs = findTransfers([paid, onCard], withCard);
  assert.deepEqual([pairs.length, pairs[0].in.id], [1, onCard.id]);
  // Already linked, or a Transfer on an account that isn't a debt: no pair.
  assert.equal(findTransfers([paid, { ...onCard, linkedTo: 'x' }], withCard).length, 0);
  assert.equal(findTransfers([paid, { ...onCard, accountId: 'c2' }], withCard).length, 0);
  // A shop purchase next to a refund onto the card is a purchase; so is another card's.
  const shop = t('a', '2026-06-03', 'CORNER SHOP', '500.00', 'Expense', { category: 'Groceries' });
  assert.equal(findTransfers([shop, onCard], withCard).length, 0);
  const other = { id: 'card2', currency: 'EUR', kind: 'Debt' };
  const onOther = t('card2', '2026-06-03', 'SHOP', '500.00', 'Expense');
  assert.equal(findTransfers([onOther, onCard], [...withCard, other]).length, 0);
  // A repayment the bank already shows as a Transfer is answered: no spending pairs with it.
  const bankTransfer = t('a', '2026-06-03', 'CARD REPAYMENT', '500.00', 'Transfer');
  assert.equal(findTransfers([bankTransfer, paid, onCard], withCard).length, 0);
  // Money back from a shop onto the card is a refund, not a repayment.
  assert.equal(findTransfers([paid, { ...onCard, description: 'REFUND CORNER SHOP' }], withCard).length, 0);
  assert.equal(findTransfers([paid, { ...onCard, description: 'GUTSCHRIFT ECKLADEN' }], withCard).length, 0);
  // Amounts written differently are the same money.
  assert.equal(findTransfers([{ ...paid, amount: '500' }, onCard], withCard).length, 1);
});

test('transfers: same amount, other account, within days, each used once', () => {
  const out = t('a', '2026-05-01', 'To savings', '500.00', 'Expense');
  const good = t('b', '2026-05-02', 'From checking', '500.00', 'Income');
  const late = t('b', '2026-05-20', 'Later', '500.00', 'Income');
  const same = t('a', '2026-05-02', 'Same account', '500.00', 'Income');
  const pairs = findTransfers([out, good, late, same], accounts);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].in.id, good.id);
  const twoOut = [out, t('a', '2026-05-01', 'Again', '500.00', 'Expense'), good];
  assert.equal(findTransfers(twoOut, accounts).length, 1);
  assert.equal(
    findTransfers([t('a', '2026-05-01', 'X', '5.00', 'Expense'), t('u', '2026-05-01', 'Y', '5.00', 'Income')], accounts)
      .length,
    0,
    'different currencies',
  );
});

test('refunds need the same merchant, not just the same amount', () => {
  const buy = t('a', '2026-05-01', 'QORVEX STORE 123', '40.00', 'Expense');
  const back = t('a', '2026-05-10', 'REFUND QORVEX STORE', '40.00', 'Income');
  assert.equal(findRefunds([buy, back]).length, 1);
  for (const [spent, returned] of [
    ['40.00', '40'],
    ['40', '40.00'],
  ]) {
    assert.equal(
      findRefunds([
        { ...buy, amount: spent },
        { ...back, amount: returned },
      ]).length,
      1,
      'the same money',
    );
  }
  assert.equal(findRefunds([buy, { ...back, amount: '40.01' }]).length, 0);
  assert.equal(findRefunds([buy, back], new Set([buy.id])).length, 0, 'already paid back');
  const friend = t('a', '2026-05-10', 'Maria Example', '40.00', 'Income');
  assert.equal(findRefunds([buy, friend]).length, 0, 'a friend paying the same amount is not a refund');
  const person = t('a', '2026-05-01', 'Maria Example', '40.00', 'Expense', { category: 'Payments to people' });
  assert.equal(findRefunds([person, friend]).length, 0, 'people settling up are not refunds');
  assert.equal(
    findRefunds([t('a', '2026-05-01', 'QORVEX', '40.00', 'Expense'), t('a', '2026-09-01', 'QORVEX', '40.00', 'Income')])
      .length,
    0,
    'too long after',
  );
  assert.equal(
    findRefunds([t('a', '2026-05-10', 'QORVEX', '40.00', 'Expense'), t('a', '2026-05-01', 'QORVEX', '40.00', 'Income')])
      .length,
    0,
    'money back comes after',
  );
});

test('confirming changes the totals, dismissing remembers, undo restores', async () => {
  await withStore(store => {
    const account = (id, currency = 'EUR') => ({
      id,
      name: id,
      institution: 'X',
      kind: 'Cash',
      currency,
      amount: '100.00',
      asOf: '2026-01-01',
      fx: '1',
      fxDate: '2026-01-01',
    });
    const rows = [
      {
        id: 'o',
        accountId: 'a',
        date: '2026-05-01',
        description: 'To savings',
        amount: '500.00',
        kind: 'Expense',
        category: 'Uncategorized',
      },
      {
        id: 'i',
        accountId: 'b',
        date: '2026-05-02',
        description: 'From checking',
        amount: '500.00',
        kind: 'Income',
        category: 'Other income',
      },
      {
        id: 'buy',
        accountId: 'a',
        date: '2026-05-05',
        description: 'QORVEX STORE',
        amount: '40.00',
        kind: 'Expense',
        category: 'Shopping',
      },
      {
        id: 'back',
        accountId: 'a',
        date: '2026-05-09',
        description: 'QORVEX REFUND',
        amount: '40.00',
        kind: 'Income',
        category: 'Other income',
      },
    ];
    store.save({ ...emptyWorkspace(), accounts: [account('a'), account('b')], transactions: rows });
    const categories = createCategorization(store);
    categories.apply();
    const summary = () =>
      metrics(
        { ...store.accounts(), transactions: store.transactions.all() },
        { start: '2026-05-01', end: '2026-05-31' },
      );
    assert.equal(summary().spending, 540);
    assert.equal(summary().income, 540);
    assert.equal(categories.matches().count, 2);

    const [transfer, refund] = categories.matches().items;
    assert.deepEqual([transfer.type, refund.type], ['transfer', 'refund']);
    categories.confirmMatch(refund);
    assert.deepEqual([summary().spending, summary().income], [500, 500], 'a refund reduces spending, and isn’t income');
    assert.equal(
      summary().categories.find(c => c.name === 'Shopping'),
      undefined,
      'and its category nets to zero',
    );

    categories.confirmMatch(transfer);
    assert.deepEqual([summary().spending, summary().income], [0, 0]);
    assert.equal(store.transactions.get('o').category, 'Internal transfer');
    assert.equal(categories.matches().count, 0);
    categories.apply();
    assert.deepEqual([summary().spending, summary().income], [0, 0], 'stays confirmed when categories are re-applied');

    categories.undoMatch(refund);
    categories.undoMatch(transfer);
    assert.deepEqual([summary().spending, summary().income], [540, 540]);
    assert.equal(categories.matches().count, 2);

    categories.dismissMatch(transfer);
    assert.equal(categories.matches().count, 1, 'a rejected match stays gone');
  });
});

test('budgets and comparisons see refunds as less spending', () => {
  const list = [{ id: 'a', currency: 'EUR', fx: '1' }];
  const rows = [
    t('a', '2026-05-05', 'X', '100.00', 'Expense', { category: 'Shopping' }),
    t('a', '2026-05-09', 'X', '40.00', 'Income', { category: 'Shopping', refundOf: 'x' }),
  ];
  const budget = budgetStatus(
    rows,
    list,
    { currency: 'EUR', limits: { Shopping: '200' } },
    { month: '2026-05', currency: 'EUR', today: '2026-05-20' },
  );
  assert.equal(budget.items[0].spent, 60);
  assert.equal(categoryChanges(rows, list, { from: '2026-05-01', to: '2026-05-31', today: '2026-06-15' }).total, 60);
});

test('refunds: each takes the latest purchase its words name, and a purchase answers once', () => {
  const buy = (date, description, extra) => t('a', date, description, '40.00', 'Expense', extra);
  const back = (date, description, extra) => t('a', date, description, '40.00', 'Income', extra);
  const early = buy('2026-05-01', 'QORVEX STORE');
  const late = buy('2026-05-08', 'QORVEX STORE');
  const other = buy('2026-05-09', 'VELDA BOOKS');
  const named = buy('2026-05-10', 'CARD 1234', { counterparty: 'Norvik Garden' });
  const first = back('2026-05-12', 'QORVEX REFUND');
  const second = back('2026-05-13', 'QORVEX REFUND');
  const third = back('2026-05-14', 'QORVEX REFUND');
  const garden = back('2026-05-15', 'NORVIK RETURN');
  const pairs = findRefunds([early, late, other, named, first, second, third, garden]);
  assert.deepEqual(
    pairs.map(p => [p.in.id, p.out.id]),
    [
      [first.id, late.id],
      [second.id, early.id],
      [garden.id, named.id],
    ],
  );
});

test('a purchase already paid back takes no second refund, suggested or confirmed', async () => {
  await withStore(store => {
    const buy = t('a', '2026-05-01', 'QORVEX STORE', '40.00', 'Expense', { category: 'Shopping' });
    const backs = ['2026-05-08', '2026-05-09'].map(date => t('a', date, 'QORVEX REFUND', '40.00', 'Income'));
    const account = {
      id: 'a',
      name: 'A',
      institution: 'Example Bank',
      kind: 'Cash',
      currency: 'EUR',
      amount: '100.00',
      asOf: '2026-05-31',
      fx: '1',
      fxDate: '2026-05-31',
    };
    const start = rows => store.save({ version: 1, demo: false, accounts: [account], transactions: rows });
    const categories = createCategorization(store);
    const suggested = () => categories.matches().items.filter(m => m.type === 'refund');
    start([buy, ...backs]);
    const [first] = suggested();
    categories.confirmMatch(first);
    assert.deepEqual(suggested(), [], 'the purchase has its refund');
    const other = backs.find(b => b.id !== first.inId);
    const before = store.transactions.get(other.id);
    assert.throws(() => categories.confirmMatch({ ...first, inId: other.id }), /more than the purchase cost/);
    assert.deepEqual(store.transactions.get(other.id), before);
    // Partly paid back by hand: a refund of the whole price would be too much.
    const part = t('a', '2026-05-03', 'Maria Example', '10.00', 'Income');
    start([buy, part, backs[0]]);
    categories.payBack({ id: part.id, purchaseId: buy.id });
    assert.deepEqual(suggested(), []);
    assert.throws(
      () => categories.confirmMatch({ type: 'refund', outId: buy.id, inId: backs[0].id }),
      /more than the purchase cost/,
    );
  });
});

test('refunds in a long history are found in a moment', () => {
  const transactions = Array.from({ length: 60_000 }, (_, i) => ({
    id: `t${i}`,
    accountId: 'a',
    date: '2026-06-01',
    kind: i % 10 ? 'Expense' : 'Income',
    category: 'Shopping',
    amount: `${Math.floor(i / 10) % 5000}.10`,
    description: `Synthetic shop ${i}`,
  }));
  // Counted, not timed: a busy computer must not fail it.
  let read = 0;
  const counted = transactions.map(row => {
    const { description, ...rest } = row;
    return Object.defineProperty(rest, 'description', { enumerable: true, get: () => (read++, description) });
  });
  const pairs = findRefunds(counted);
  assert.equal(pairs.length, 6000);
  assert.ok(read <= transactions.length, `each row's words are worked out once at most (${read} reads)`);
});
