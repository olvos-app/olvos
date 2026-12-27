// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One payment split over categories, with its tags and notes, wherever spending is added up.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { budgetStatus } from '../../../server/cashflow/budgets.mjs';
import { createCategorization } from '../../../server/cashflow/categorization.mjs';
import { categoryChanges } from '../../../server/cashflow/spending.mjs';
import { metrics, spendingParts } from '../../../shared/core/domain.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

const account = {
  id: 'a',
  name: 'Bank',
  institution: 'X',
  kind: 'Cash',
  currency: 'EUR',
  amount: '100.00',
  asOf: '2026-01-01',
  fx: '1',
  fxDate: '2026-01-01',
};
const shop = {
  id: 't',
  accountId: 'a',
  date: '2026-05-05',
  description: 'QORVEX MARKET',
  amount: '100.00',
  kind: 'Expense',
  category: 'Groceries',
};
async function setup(fn) {
  await withStore(async store => {
    store.save({
      ...emptyWorkspace(),
      accounts: [account],
      transactions: [
        shop,
        { ...shop, id: 'n', description: 'NOVO', amount: '10.00', category: 'Shopping' },
        { ...shop, id: 'i', kind: 'Income', category: 'Salary', description: 'Pay' },
      ],
    });
    await fn(store, createCategorization(store));
  });
}
const parts = [
  { category: 'Groceries', amount: '70.00' },
  { category: 'Health', amount: '30.00' },
];

test('a split counts in each category, everywhere spending is added up', async () =>
  setup(async (store, categories) => {
    categories.details({ id: 't', splits: parts });
    const rows = store.transactions.all();
    const summary = metrics({ ...store.accounts(), transactions: rows }, { start: '2026-05-01', end: '2026-05-31' });
    assert.equal(summary.spending, 110, 'the total is unchanged');
    assert.equal(summary.categories.find(c => c.name === 'Health').value, 30);
    assert.equal(summary.categories.find(c => c.name === 'Groceries').value, 70);
    const budget = budgetStatus(
      rows,
      [account],
      { currency: 'EUR', limits: { Health: '50' } },
      { month: '2026-05', currency: 'EUR', today: '2026-05-20' },
    );
    assert.equal(budget.items[0].spent, 30);
    const changes = categoryChanges(rows, [account], { from: '2026-05-01', to: '2026-05-31', today: '2026-06-15' });
    assert.equal(changes.categories.find(c => c.name === 'Health').current, 30);
    assert.deepEqual(spendingParts({ ...shop }), [{ category: 'Groceries', amount: '100.00' }]);
  }));

test('a split survives re-categorising; changing the category replaces it; clearing restores the automatic one', async () =>
  setup(async (store, categories) => {
    categories.details({ id: 't', splits: parts });
    categories.apply();
    assert.equal(store.transactions.get('t').splits.length, 2);
    categories.details({ id: 't', splits: [] });
    assert.equal(store.transactions.get('t').splits, undefined);
    assert.equal(store.transactions.get('t').categoryManual, undefined);
    categories.details({ id: 't', splits: parts });
    categories.set({ id: 't', category: 'Shopping' });
    assert.equal(store.transactions.get('t').splits, undefined);
  }));

test('splits must add up exactly and use spending categories', async () =>
  setup(async (store, categories) => {
    assert.throws(
      () =>
        categories.details({
          id: 't',
          splits: [
            { category: 'Groceries', amount: '70.00' },
            { category: 'Health', amount: '29.99' },
          ],
        }),
      /add up/,
    );
    assert.throws(() => categories.details({ id: 't', splits: [{ category: 'Groceries', amount: '100.00' }] }), /two/);
    assert.throws(
      () =>
        categories.details({
          id: 't',
          splits: [
            { category: 'Salary', amount: '70.00' },
            { category: 'Health', amount: '30.00' },
          ],
        }),
      /spending categor/,
    );
    assert.throws(
      () =>
        categories.details({
          id: 't',
          splits: [
            { category: 'Groceries', amount: '-10.00' },
            { category: 'Health', amount: '110.00' },
          ],
        }),
      /positive|amount/i,
    );
    assert.throws(() => categories.details({ id: 'i', splits: parts }), /spending/);
    assert.throws(() => categories.details({ id: 'nope', tags: [] }), /not found/i);
    assert.equal(store.transactions.get('t').splits, undefined, 'nothing saved');
  }));

test('tags and notes are saved, cleaned and searchable, without touching the category', async () =>
  setup(async (store, categories) => {
    categories.details({ id: 't', tags: [' Trip ', 'trip', 'Harbour', ''], note: '  Shared with Sam  ' });
    const t = store.transactions.get('t');
    assert.deepEqual([t.tags, t.note, t.category], [['Trip', 'Harbour'], 'Shared with Sam', 'Groceries']);
    assert.equal(store.transactions.count({ query: 'harbour' }), 1);
    assert.equal(store.transactions.count({ query: 'shared with' }), 1);
    categories.details({ id: 't', splits: parts });
    assert.equal(store.transactions.count({ query: 'health' }), 1, 'split categories are found too');
    assert.deepEqual(categories.list().tags, ['Harbour', 'Trip']);
    categories.details({ id: 't', tags: [], note: '' });
    assert.deepEqual([store.transactions.get('t').tags, store.transactions.get('t').note], [undefined, undefined]);
    assert.throws(() => categories.details({ id: 't', note: 'x'.repeat(501) }), /500/);
    assert.throws(
      () => categories.details({ id: 't', tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }),
      /10 tags/,
    );
  }));
