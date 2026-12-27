// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Spending on an account you own part of counts at your share, as its balance does; whole accounts are untouched,
// and rows passed through twice are scaled once. Synthetic accounts and payments.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cardRepayments } from '../../../server/cashflow/cards.mjs';
import { recurringPayments } from '../../../server/cashflow/spending.mjs';
import { metrics, ownedTransactions } from '../../../shared/core/domain.mjs';

const base = { institution: 'Synthetic bank', currency: 'EUR', fx: '1', asOf: '2026-11-01', fxDate: '2026-11-01' };
const accounts = [
  { ...base, id: 'joint', name: 'Joint', kind: 'Cash', amount: '1000.00', share: 40 },
  { ...base, id: 'mine', name: 'Mine', kind: 'Cash', amount: '500.00' },
];
const row = (id, accountId, date, amount, extra = {}) => ({
  id,
  accountId,
  date,
  description: 'Synthetic grocer',
  amount,
  kind: 'Expense',
  category: 'Groceries',
  ...extra,
});

test('a joint account’s payments, and their split parts, are your share; your own stay whole', () => {
  const split = row('s', 'joint', '2026-11-03', '50.00', {
    splits: [
      { category: 'Groceries', amount: '30.00' },
      { category: 'Housing', amount: '20.00' },
    ],
  });
  const own = row('o', 'mine', '2026-11-04', '10.00');
  const [joint, whole] = ownedTransactions([split, own], accounts);
  assert.equal(joint.amount, '20.00');
  assert.deepEqual(
    joint.splits.map(part => part.amount),
    ['12.00', '8.00'],
  );
  assert.equal(whole, own);
  // Through twice, scaled once.
  assert.deepEqual(ownedTransactions([joint, whole], accounts), [joint, whole]);
  // The stored rows are left as they were.
  assert.equal(split.amount, '50.00');
});

test('cash flow and bills count your share of a joint account', () => {
  const transactions = [
    row('a', 'joint', '2026-11-03', '100.00'),
    row('b', 'mine', '2026-11-04', '10.00'),
    { ...row('c', 'joint', '2026-11-05', '200.00'), kind: 'Income', category: 'Salary' },
  ];
  const month = metrics({ accounts, transactions }, '2026-11', { currency: 'EUR' });
  assert.equal(month.spending, 50);
  assert.equal(month.income, 80);
  const bills = ['2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01'].map((date, i) =>
    row(`bill${i}`, 'joint', date, '25.00', { description: 'Synthetic streaming' }),
  );
  const found = recurringPayments(bills, accounts, { currency: 'EUR', today: '2026-11-10' });
  const item = found.items.find(bill => bill.accountId === 'joint');
  assert.equal(item.amount, '10.00');
  assert.equal(item.value, 10);
});

test('a refund counts at the share of the purchase it pays back, whichever account it arrives on', () => {
  const purchase = row('p', 'joint', '2026-11-03', '100.00');
  const back = { ...row('r', 'mine', '2026-11-06', '100.00'), kind: 'Income', refundOf: 'p' };
  assert.equal(metrics({ accounts, transactions: [purchase, back] }, '2026-11', { currency: 'EUR' }).spending, 0);
  const own = row('q', 'mine', '2026-11-03', '100.00');
  const intoJoint = { ...row('s', 'joint', '2026-11-06', '100.00'), kind: 'Income', refundOf: 'q' };
  assert.equal(metrics({ accounts, transactions: [own, intoJoint] }, '2026-11', { currency: 'EUR' }).spending, 0);
});

test('split parts still add up to the payment at your share', () => {
  const rows = Array.from({ length: 100 }, (_, i) =>
    row(`s${i}`, 'joint', '2026-11-03', '20.02', {
      splits: [
        { category: 'Groceries', amount: '10.01' },
        { category: 'Housing', amount: '10.01' },
      ],
    }),
  );
  const half = [{ ...accounts[0], share: 50 }];
  for (const t of ownedTransactions(rows, half)) {
    assert.equal(
      t.splits.reduce((sum, part) => sum + Math.round(Number(part.amount) * 100), 0),
      Math.round(Number(t.amount) * 100),
    );
  }
  const month = metrics({ accounts: half, transactions: rows }, '2026-11', { currency: 'EUR' });
  assert.equal(
    Math.round(month.categories.reduce((sum, c) => sum + c.value, 0) * 100),
    Math.round(month.spending * 100),
  );
});

test('card repayments are learned from whole payments; yours is your share of them', () => {
  const card = { ...base, id: 'card', name: 'Joint card', kind: 'Debt', amount: '800.00', share: 50 };
  const all = [card, accounts[1]];
  const transactions = ['2026-08-10', '2026-09-10', '2026-10-10', '2026-11-10'].flatMap((date, i) => [
    { ...row(`bank${i}`, 'mine', date, '400.00'), kind: 'Transfer', category: 'Card repayment' },
    { ...row(`card${i}`, 'card', date, '400.00'), kind: 'Transfer', category: 'Internal transfer' },
  ]);
  const { cards } = cardRepayments({
    meta: { accounts: all },
    transactions,
    currency: 'EUR',
    today: '2026-11-20',
    until: '2027-01-31',
  });
  assert.equal(cards[0].pays, 'fixed');
  assert.equal(cards[0].payer?.id, 'mine');
  assert.equal(cards[0].due.at(-1).amount, 200);
});

test('small split parts at a share never go below zero', () => {
  const half = [{ ...accounts[0], share: 50 }];
  const five = row('f', 'joint', '2026-11-03', '0.05', {
    splits: Array.from({ length: 5 }, (_, i) => ({ category: `C${i}`, amount: '0.01' })),
  });
  const [scaled] = ownedTransactions([five], half);
  assert.ok(scaled.splits.every(part => Number(part.amount) >= 0));
  assert.equal(
    scaled.splits.reduce((sum, part) => sum + Math.round(Number(part.amount) * 100), 0),
    3,
  );
});

test('a refund in a later month counts at its purchase’s share when only that month is read', () => {
  const purchase = row('p', 'joint', '2026-10-03', '100.00');
  const back = { ...row('r', 'mine', '2026-11-06', '100.00'), kind: 'Income', refundOf: 'p' };
  const november = metrics({ accounts, transactions: [back] }, '2026-11', {
    currency: 'EUR',
    purchaseOf: id => (id === 'p' ? purchase : null),
  });
  assert.equal(november.spending, -40);
});
