// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Taking back a suggested rule: the rule goes, the one it replaced returns to its place, and what it sorted follows.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCategorization } from '../../../server/cashflow/categorization.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

async function setup(run) {
  await withStore(async store => {
    const account = {
      id: 'bank',
      name: 'Bank',
      institution: 'Bank',
      kind: 'Cash',
      currency: 'EUR',
      amount: '100.00',
      asOf: '2026-10-01',
      fx: '1',
      fxDate: '2026-10-01',
    };
    const spend = (id, description) => ({
      id,
      accountId: 'bank',
      date: '2026-10-02',
      description,
      amount: '5.00',
      kind: 'Expense',
      category: 'Uncategorized',
    });
    store.save({
      ...emptyWorkspace(),
      accounts: [account],
      transactions: [spend('a', 'ZORVA MARKET 1'), spend('b', 'ZORVA MARKET 2'), spend('c', 'PELKO CAFE')],
    });
    const categories = createCategorization(store);
    categories.apply();
    await run({ store, categories });
  });
}

const rules = store => store.cache.get('categoryRules') ?? [];
const category = (store, id) => store.transactions.get(id).category;

test('a new rule taken back: gone, and what it sorted goes back', () =>
  setup(async ({ store, categories }) => {
    store.cache.put('categoryRules', [{ text: 'pelko', category: 'Food & drink' }]);
    categories.apply();
    const done = categories.rule({ match: 'zorva', category: 'Groceries' });
    assert.deepEqual([done.updated, done.replaced], [2, null]);
    assert.equal(category(store, 'a'), 'Groceries');
    assert.equal(categories.unrule({ match: 'zorva', category: 'Groceries', replaced: null }).updated, 2);
    assert.deepEqual(rules(store), [{ text: 'pelko', category: 'Food & drink' }]);
    assert.equal(category(store, 'a'), 'Uncategorized');
    assert.equal(category(store, 'c'), 'Food & drink');
  }));

test('a rule that replaced one: the earlier one returns to its place; a rule changed since is left alone', () =>
  setup(async ({ store, categories }) => {
    const earlier = { text: 'zorva', category: 'Shopping', kind: 'Expense' };
    store.cache.put('categoryRules', [{ text: 'pelko', category: 'Food & drink' }, earlier]);
    categories.apply();
    assert.equal(category(store, 'a'), 'Shopping');
    const done = categories.rule({ match: 'Zorva', category: 'Groceries' });
    assert.deepEqual(done.replaced, { rule: earlier, at: 1 });
    assert.equal(category(store, 'a'), 'Groceries');
    categories.unrule({ match: 'Zorva', category: 'Groceries', replaced: done.replaced });
    assert.deepEqual(rules(store), [{ text: 'pelko', category: 'Food & drink' }, earlier]);
    assert.equal(category(store, 'a'), 'Shopping');
    // Changed in Settings after it was applied: not undone from the conversation.
    const again = categories.rule({ match: 'zorva', category: 'Groceries' });
    store.cache.put(
      'categoryRules',
      rules(store).map(r => (r.text === 'zorva' ? { ...r, category: 'Bills' } : r)),
    );
    assert.throws(
      () => categories.unrule({ match: 'zorva', category: 'Groceries', replaced: again.replaced }),
      /changed since/,
    );
    assert.equal(rules(store).find(r => r.text === 'zorva').category, 'Bills');
  }));

test('a member’s sorting taken back: only what is still in that category, by hand, goes back to the rules', () =>
  setup(async ({ store, categories }) => {
    const sorted = ['a', 'b'];
    store.transactions.update(
      sorted.map(id => ({ ...store.transactions.get(id), category: 'Groceries', categoryManual: true })),
    );
    // Sorted again by hand since: left as it is.
    store.transactions.update([{ ...store.transactions.get('b'), category: 'Shopping', categoryManual: true }]);
    assert.equal(categories.unrule({ match: 'zorva', category: 'Groceries', ids: sorted }).updated, 1);
    assert.equal(category(store, 'a'), 'Uncategorized');
    assert.equal(store.transactions.get('a').categoryManual, undefined);
    assert.equal(category(store, 'b'), 'Shopping');
  }));

test('at the limit of rules, the one a new rule pushed off comes back with the undo', () =>
  setup(async ({ store, categories }) => {
    const full = Array.from({ length: 500 }, (_, i) => ({ text: `merchant ${i}`, category: 'Shopping' }));
    store.cache.put('categoryRules', full);
    const done = categories.rule({ match: 'zorva', category: 'Groceries' });
    assert.equal(rules(store).length, 500);
    assert.deepEqual(done.fell, [{ text: 'merchant 499', category: 'Shopping' }]);
    categories.unrule({ match: 'zorva', category: 'Groceries', replaced: done.replaced, fell: done.fell });
    assert.deepEqual(rules(store), full);
  }));
