// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Purchases with no merchant: one choice categorises an account's lines, now and later. Last resort (rules, source and
// hand choices win), money out only, undone by taking it away. Synthetic transactions.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCategorization } from '../../../server/cashflow/categorization.mjs';
import { withStore } from '../../lib/store.mjs';

const account = (id, extra = {}) => ({
  id,
  name: id === 'card' ? 'Example card' : 'Everyday',
  institution: 'Example Bank',
  kind: id === 'card' ? 'Debt' : 'Cash',
  currency: 'EUR',
  amount: '100.00',
  fx: '1',
  asOf: '2026-10-01',
  fxDate: '2026-10-01',
  ...extra,
});
const tx = (id, description, extra = {}) => ({
  id,
  accountId: 'card',
  date: '2026-10-01',
  description,
  amount: '10.00',
  kind: 'Expense',
  category: 'Uncategorized',
  externalId: id,
  ...extra,
});

test('nameless card lines take the account’s category; rules, hand choices and other accounts are left alone', async () => {
  await withStore(store => {
    store.save({ version: 1, demo: false, accounts: [account('card'), account('cash')], transactions: [] });
    store.transactions.replaceAll([
      tx('a', 'Card purchase'),
      tx('b', 'Card purchase', { date: '2026-10-03', amount: '4.50' }),
      tx('c', 'Card purchase', { category: 'Travel', categoryManual: true }),
      tx('d', 'ZORBLAT STUDIO'),
      tx('e', 'Bank transaction', { accountId: 'cash' }),
      // Money in with no name is no spending to sort this way.
      tx('h', 'Bank transaction', { accountId: 'cash', kind: 'Income' }),
      tx('f', 'Card repayment', { kind: 'Transfer', category: 'Card repayment' }),
    ]);
    const categories = createCategorization(store);
    categories.apply();
    const byId = () => Object.fromEntries(store.transactions.all().map(t => [t.id, t.category]));

    // The sorting dialog offers them as one line per account, not one by one.
    const before = categories.groups();
    assert.deepEqual(
      before.unnamed.map(u => [u.accountId, u.name, u.count, u.total, u.latest]),
      [
        ['card', 'Example card', 2, '-14.50', '2026-10-03'],
        ['cash', 'Everyday', 1, '-10.00', '2026-10-01'],
      ],
    );
    assert.ok(!before.singles.some(s => s.description === 'Card purchase'), 'not also listed one by one');
    assert.ok(!before.groups.some(g => /bank transaction/i.test(g.name)), 'and no merchant called "Bank transaction"');

    assert.throws(
      () => categories.unnamedDefault({ accountId: 'card', category: 'Internal transfer' }),
      /spending categories/,
    );
    assert.throws(() => categories.unnamedDefault({ accountId: 'gone', category: 'Shopping' }), /no longer here/);
    const done = categories.unnamedDefault({ accountId: 'card', category: 'Shopping' });
    assert.equal(done.updated, 2);
    assert.deepEqual(
      [byId().a, byId().b, byId().c, byId().d, byId().e, byId().f],
      ['Shopping', 'Shopping', 'Travel', 'Uncategorized', 'Uncategorized', 'Card repayment'],
    );
    assert.equal(store.accounts().accounts.find(a => a.id === 'card').unnamedCategory, 'Shopping');
    assert.equal(categories.groups().unnamed.length, 1, 'only the other account’s line still waits');

    // A later line of the same kind follows on the next sort.
    store.transactions.replaceAll([...store.transactions.all(), tx('g', 'Card purchase', { date: '2026-10-09' })]);
    categories.apply();
    assert.equal(byId().g, 'Shopping');
    // A rule wins over the account's category, and money in is never touched.
    categories.unnamedDefault({ accountId: 'cash', category: 'Groceries' });
    assert.deepEqual([byId().e, byId().h === 'Groceries'], ['Groceries', false]);
    categories.saveRules([{ text: 'card purchase', category: 'Health' }]);
    assert.equal(byId().a, 'Health');
    categories.saveRules([]);
    assert.equal(byId().a, 'Shopping');

    // Taken away again, the lines wait to be sorted.
    categories.unnamedDefault({ accountId: 'card', category: null });
    assert.deepEqual([byId().a, byId().g, byId().c], ['Uncategorized', 'Uncategorized', 'Travel']);
    assert.equal(store.accounts().accounts.find(a => a.id === 'card').unnamedCategory, undefined);
  });
});
