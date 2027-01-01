// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Money paid back counts where its purchase counts, also after the purchase is sorted again, split or moved.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { budgetStatus } from '../../../server/cashflow/budgets.mjs';
import { createCategorization } from '../../../server/cashflow/categorization.mjs';
import { metrics } from '../../../shared/core/domain.mjs';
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
const row = (id, kind, amount, category, description, day) => ({
  id,
  accountId: 'a',
  date: `2026-05-${day}`,
  description,
  amount,
  kind,
  category,
});
/** A purchase of 100 paid back in full, beside 60 of other shopping; `totals` gives spending and each category. */
const setup = (fn, back = '100.00') =>
  withStore(async store => {
    store.save({
      ...emptyWorkspace(),
      accounts: [account],
      transactions: [
        row('buy', 'Expense', '100.00', 'Shopping', 'QORVEX STORE', '05'),
        row('other', 'Expense', '60.00', 'Shopping', 'NOVO STORE', '06'),
        row('back', 'Income', back, 'Gifts', 'Transfer from Alex', '07'),
      ],
    });
    const categories = createCategorization(store);
    categories.apply();
    for (const id of ['buy', 'other']) categories.set({ id, category: 'Shopping' });
    const totals = () => {
      const w = { ...store.accounts(), transactions: store.transactions.all() };
      const sums = metrics(w, { start: '2026-05-01', end: '2026-05-31' });
      const budgets = budgetStatus(
        w.transactions,
        w.accounts,
        { Shopping: '500', Travel: '500', Groceries: '500' },
        {
          currency: 'EUR',
          month: '2026-05',
        },
      );
      for (const { category, spent } of budgets.items) {
        assert.equal(spent, sums.categories.find(c => c.name === category)?.value ?? 0, `${category} in its budget`);
      }
      return { total: sums.spending, ...Object.fromEntries(sums.categories.map(c => [c.name, c.value])) };
    };
    await fn({ store, categories, totals });
  });
const linked = { id: 'back', purchaseId: 'buy' };
const halves = [
  { category: 'Groceries', amount: '50.00' },
  { category: 'Travel', amount: '50.00' },
];

test('a purchase sorted again takes its money back along: by hand, by a rule, and back', () =>
  setup(async ({ categories, totals }) => {
    categories.payBack(linked);
    assert.deepEqual(totals(), { total: 60, Shopping: 60 });
    categories.set({ id: 'buy', category: 'Travel' });
    assert.deepEqual(totals(), { total: 60, Shopping: 60 });
    categories.reset({ id: 'buy' });
    categories.set({ id: 'other', category: 'Groceries', match: 'qorvex' });
    assert.deepEqual(totals(), { total: 60, Groceries: 60 });
  }));

test('a split purchase gets money back on every part, whichever came first', async () => {
  for (const splitFirst of [true, false]) {
    await setup(async ({ store, categories, totals }) => {
      const steps = [() => categories.details({ id: 'buy', splits: halves }), () => categories.payBack(linked)];
      for (const step of splitFirst ? steps : steps.reverse()) step();
      assert.deepEqual(totals(), { total: 127, Shopping: 60, Groceries: 33.5, Travel: 33.5 });
      // A note on the money back leaves its parts alone; unlinked, it is whole again.
      categories.details({ id: 'back', note: 'Thanks', splits: [] });
      assert.equal(totals().Travel, 33.5);
      categories.unpayBack({ id: 'back' });
      assert.equal(store.transactions.get('back').splits, undefined);
      assert.equal(totals().total, 160);
    }, '33.00');
  }
});

test('a purchase that was a move between own accounts takes its money back out of spending, until undone', () =>
  setup(async ({ store, categories, totals }) => {
    categories.payBack(linked);
    categories.decideOneOff({ id: 'buy', decision: 'moved' });
    assert.deepEqual(totals(), { total: 60, Shopping: 60 });
    assert.equal(store.transactions.get('back').kind, 'Transfer');
    categories.decideOneOff({ id: 'buy', decision: null });
    assert.deepEqual(totals(), { total: 60, Shopping: 60 });
    const back = store.transactions.get('back');
    assert.deepEqual([back.kind, back.refundOf, back.refundWas], ['Income', 'buy', undefined]);
    categories.unpayBack({ id: 'back' });
    assert.equal(store.transactions.get('back').category, 'Gifts');
  }));

test('a transfer confirmed twice is undone to what it was, and never joined to a third payment', () =>
  setup(async ({ store, categories }) => {
    const match = { type: 'transfer', outId: 'buy', inId: 'back' };
    categories.confirmMatch(match);
    categories.confirmMatch(match);
    assert.throws(() => categories.confirmMatch({ ...match, outId: 'other' }), /already matched/);
    categories.undoMatch(match);
    assert.deepEqual(
      ['buy', 'back'].map(id => [store.transactions.get(id).kind, store.transactions.get(id).category]),
      [
        ['Expense', 'Shopping'],
        ['Income', 'Gifts'],
      ],
    );
  }));
