// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Money expected back: what is checked when it is kept, and what is still to come. Synthetic data only.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCategorization } from '../../../server/cashflow/categorization.mjs';
import { cleanExpectBack, owedBack } from '../../../server/cashflow/paybacks.mjs';
import { withStore } from '../../lib/store.mjs';

const purchase = { id: 'dinner', accountId: 'eur', date: '2026-11-10', amount: '80.00', kind: 'Expense' };

test('an expected pay-back is at most the purchase, after its day, and only for money that went out', () => {
  assert.deepEqual(cleanExpectBack({ amount: '40', by: '2026-11-30' }, purchase, 'EUR'), {
    amount: '40.00',
    by: '2026-11-30',
  });
  assert.deepEqual(cleanExpectBack({ amount: '80.00', by: '' }, purchase, 'EUR'), { amount: '80.00' });
  assert.equal(cleanExpectBack(null, purchase, 'EUR'), null);
  assert.throws(() => cleanExpectBack({ amount: '80.01' }, purchase, 'EUR'), /at most what the purchase cost/);
  assert.throws(() => cleanExpectBack({ amount: '0' }, purchase, 'EUR'), /amount you expect back/);
  assert.throws(() => cleanExpectBack({ amount: 'abc' }, purchase, 'EUR'), /amount you expect back/);
  assert.throws(() => cleanExpectBack({ amount: '10', by: '2026-11-01' }, purchase, 'EUR'), /on or after/);
  assert.throws(() => cleanExpectBack({ amount: '10', by: '2026-13-01' }, purchase, 'EUR'), /valid date/);
  assert.throws(() => cleanExpectBack({ amount: '10' }, { ...purchase, kind: 'Income' }, 'EUR'), /went out/);
  assert.throws(() => cleanExpectBack({ amount: '10' }, { ...purchase, pending: true }, 'EUR'), /has booked/);
  assert.deepEqual(cleanExpectBack({ amount: '1500' }, { ...purchase, amount: '2000' }, 'JPY'), { amount: '1500' });
});

test('what is still owed: booked money back counts, pending shows beside it, late when its day has passed', () => {
  const accounts = [
    { id: 'eur', name: 'Everyday', currency: 'EUR' },
    { id: 'usd', name: 'Travel', currency: 'USD' },
  ];
  const transactions = [
    { ...purchase, expectBack: { amount: '60.00', by: '2026-11-20' } },
    { id: 'back1', accountId: 'eur', date: '2026-11-12', amount: '20.00', kind: 'Income', refundOf: 'dinner' },
    {
      id: 'back2',
      accountId: 'eur',
      date: '2026-11-25',
      amount: '15.00',
      kind: 'Income',
      refundOf: 'dinner',
      pending: true,
    },
    {
      id: 'hotel',
      accountId: 'usd',
      date: '2026-11-15',
      amount: '300.00',
      kind: 'Expense',
      expectBack: { amount: '300.00' },
    },
    {
      id: 'done',
      accountId: 'eur',
      date: '2026-11-01',
      amount: '10.00',
      kind: 'Expense',
      expectBack: { amount: '10.00' },
    },
    { id: 'back3', accountId: 'eur', date: '2026-11-02', amount: '10.00', kind: 'Income', refundOf: 'done' },
    {
      id: 'hidden',
      accountId: 'away',
      date: '2026-11-01',
      amount: '5.00',
      kind: 'Expense',
      expectBack: { amount: '5.00' },
    },
  ];
  const owed = owedBack(transactions, accounts, '2026-11-26');
  assert.deepEqual(
    owed.items.map(i => [i.id, i.left, i.received, i.pending, i.late]),
    [
      ['dinner', '40.00', '20.00', '15.00', true],
      ['hotel', '300.00', '0.00', '0.00', false],
    ],
  );
  assert.deepEqual(owed.totals, [
    { currency: 'EUR', left: '40.00' },
    { currency: 'USD', left: '300.00' },
  ]);
  assert.equal(owedBack(transactions, accounts, '2026-11-20').items[0].late, false, 'due on its day is not late');
  // Money back into an account the viewer doesn't see still settles the purchase they see.
  const seen = transactions.filter(t => t.id !== 'back1');
  assert.equal(owedBack(seen, accounts, '2026-11-26').items[0].left, '60.00');
  assert.equal(owedBack(seen, accounts, '2026-11-26', transactions).items[0].left, '40.00');
  // A purchase later matched as a transfer is no longer owed.
  const moved = transactions.map(t => (t.id === 'hotel' ? { ...t, kind: 'Transfer' } : t));
  assert.deepEqual(
    owedBack(moved, accounts, '2026-11-26').items.map(i => i.id),
    ['dinner'],
  );
  assert.deepEqual(owedBack([], accounts, '2026-11-26'), { items: [], totals: [] });
});

test('money in another currency never pays a purchase back, so what is left is never worked out across currencies', () =>
  withStore(store => {
    const account = (id, currency) => ({
      ...{ id, name: id, institution: 'Synthetic', kind: 'Cash', currency, amount: '100.00', asOf: '2026-11-01' },
      ...{ fx: currency === 'EUR' ? '1' : '0.9', fxDate: '2026-11-01' },
    });
    const money = (id, accountId, date, amount, kind) => ({
      ...{ id, accountId, date, amount, kind, description: 'QORVEX STORE' },
      category: kind === 'Income' ? 'Other income' : 'Shopping',
    });
    store.save({
      version: 1,
      demo: false,
      accounts: [account('eur', 'EUR'), account('usd', 'USD')],
      transactions: [
        { ...money('dinner', 'eur', '2026-11-10', '80.00', 'Expense'), expectBack: { amount: '60.00' } },
        money('dollars', 'usd', '2026-11-12', '60.00', 'Income'),
        money('euros', 'eur', '2026-11-13', '20.00', 'Income'),
      ],
    });
    const categories = createCategorization(store);
    assert.deepEqual(categories.payBackOptions({ id: 'dollars' }).items, [], 'none is offered');
    assert.throws(() => categories.payBack({ id: 'dollars', purchaseId: 'dinner' }), /same currency/);
    assert.equal(categories.matches().items.filter(match => match.type === 'refund').length, 0, 'none is suggested');
    categories.payBack({ id: 'euros', purchaseId: 'dinner' });
    const { items, totals } = owedBack(store.transactions.all(), store.accounts().accounts, '2026-11-20');
    assert.deepEqual([items[0].received, items[0].left], ['20.00', '40.00']);
    assert.deepEqual(totals, [{ currency: 'EUR', left: '40.00' }]);
  }));
