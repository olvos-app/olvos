// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The queue of newly sorted payments to look over: what joins it, and undoing an answer.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCategorization } from '../../../server/cashflow/categorization.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore as inStore } from '../../lib/store.mjs';
import { until } from '../../lib/until.mjs';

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
const recent = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
const row = (id, extra = {}) => ({
  id,
  accountId: 'a',
  date: recent,
  description: `Shop ${id}`,
  amount: '20.00',
  kind: 'Expense',
  category: 'Groceries',
  ...extra,
});

async function withStore(run) {
  await inStore(async store => {
    store.save({ ...emptyWorkspace(), accounts: [account], transactions: [row('old')] });
    await run(store, createCategorization(store));
  });
}

test('only fresh, categorised, recent rows join the queue', () =>
  withStore((store, categories) => {
    assert.equal(categories.review().fresh, 0, 'existing rows never flood the inbox');
    store.transactions.insert(
      [
        row('new'),
        row('card', { pending: true }),
        row('moved', { kind: 'Transfer' }),
        row('open', { category: 'Uncategorized' }),
        row('past', { date: '2020-01-01' }),
      ],
      { fresh: true },
    );
    const inbox = categories.review();
    assert.deepEqual(
      inbox.items.map(t => t.id),
      ['new'],
    );
    assert.equal(inbox.uncategorized, 1);
    assert.equal(inbox.count, 2);
    store.transactions.insert([row('backlog', { category: 'Uncategorized', date: '2020-02-01' })]);
    assert.equal(categories.review().uncategorized, 2, 'an old backlog stays reachable');
    assert.equal(categories.review().count, 2, 'but isn’t counted as needing attention');
    assert.equal(inbox.items[0].account, 'Bank');
    categories.set({ id: 'new', category: 'Transport' });
    assert.equal(categories.review().fresh, 0, 'a choice by hand is an answer');
  }));

test('confirming one or all can be undone, and later arrivals still show', () =>
  withStore(async (store, categories) => {
    store.transactions.insert([row('x'), row('y')], { fresh: true });
    categories.confirm({ id: 'x' });
    assert.deepEqual(
      categories.review().items.map(t => t.id),
      ['y'],
    );
    categories.confirm({ id: 'x', undo: true });
    assert.equal(categories.review().fresh, 2);

    const { before } = categories.confirmAll();
    assert.equal(categories.review().fresh, 0);
    assert.throws(() => categories.restoreConfirmed({ before: '9999' }), /Nothing to restore/);
    categories.restoreConfirmed({ before });
    assert.equal(categories.review().fresh, 2);

    categories.confirmAll();
    assert.equal(categories.review().fresh, 0);
    const confirmed = Date.now();
    await until(() => Date.now() > confirmed, 'the clock moving on');
    store.transactions.insert([row('z')], { fresh: true });
    assert.deepEqual(
      categories.review().items.map(t => t.id),
      ['z'],
    );
  }));

test('reset undoes a choice by hand', () =>
  withStore((store, categories) => {
    store.transactions.insert([row('q', { category: 'Uncategorized' })], { fresh: true });
    categories.apply();
    categories.set({ id: 'q', category: 'Transport' });
    categories.reset({ id: 'q' });
    const t = store.transactions.get('q');
    assert.equal(t.category, 'Uncategorized');
    assert.equal(t.categoryManual, undefined);
    assert.throws(() => categories.reset({ id: 'none' }), /not found/);
  }));

test('“all look right” confirms what was shown, never a payment that arrived since', () =>
  withStore((store, categories) => {
    const fresh = () => categories.review().items.map(t => t.id);
    store.transactions.insert([row('seen1'), row('seen2')], { fresh: true });
    const shown = categories.review().items;
    assert.equal(new Set(shown.map(t => t.addedAt)).size, 1, 'one sync gives its rows one stamp');
    // Straight after, within the same millisecond or not: a stamp of its own, so the two never tie.
    store.transactions.insert([row('later')], { fresh: true });
    const { before } = categories.confirmAll({ upTo: shown[0].addedAt });
    assert.deepEqual(fresh(), ['later']);

    // Undone, all three wait again.
    categories.restoreConfirmed({ before });
    assert.equal(fresh().length, 3);

    // A moment past everything here confirms what exists and no more: the next arrival still shows.
    categories.confirmAll({ upTo: '2999-01-01T00:00:00.000Z' });
    assert.deepEqual(fresh(), []);
    store.transactions.insert([row('next')], { fresh: true });
    assert.deepEqual(fresh(), ['next']);

    // An older list answered late never puts back what was confirmed meanwhile.
    categories.confirmAll({ upTo: shown[0].addedAt });
    assert.deepEqual(fresh(), ['next']);
    for (const upTo of ['', 'yesterday', 5, null]) {
      assert.throws(() => categories.confirmAll({ upTo }), /which transactions were shown/);
    }
    assert.deepEqual(fresh(), ['next']);
  }));
