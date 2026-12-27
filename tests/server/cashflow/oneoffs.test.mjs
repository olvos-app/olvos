// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Unusually large payments: which are asked about, and what moving or marking them does to totals.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { budgetStatus } from '../../../server/cashflow/budgets.mjs';
import { createCategorization } from '../../../server/cashflow/categorization.mjs';
import { findOneOffs } from '../../../server/cashflow/oneoffs.mjs';
import { categoryChanges } from '../../../server/cashflow/spending.mjs';
import { averageKept } from '../../../server/planning/goals.mjs';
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
// Ordinary months of 1,000 spending, including rent, then the unusual ones.
const months = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05'];
const ordinary = months.flatMap(m => [
  t(`${m}-02`, 'RENT HOLVA', '800.00', 'Expense', 'Housing'),
  t(`${m}-10`, 'QORVEX', '200.00'),
  t(`${m}-25`, 'ACME PAY', '5000.00', 'Income', 'Salary'),
]);
const car = t('2026-03-15', 'AUTO SELLER', '20000.00', 'Expense', 'Payments to people');
const moved = t('2026-04-15', 'Withdrawal of deposit', '30000.00', 'Income', 'Other income');
const sample = [...ordinary, car, moved];

test('big means big for this person; salary and repeating bills are never flagged', () => {
  const { threshold, items } = findOneOffs(sample, [account]);
  assert.equal(threshold, 3000);
  assert.deepEqual(
    items.map(i => i.t.description),
    ['Withdrawal of deposit', 'AUTO SELLER'],
  );
  assert.ok(!items.some(i => ['RENT HOLVA', 'ACME PAY'].includes(i.t.description)));
  assert.equal(findOneOffs([], [account]).items.length, 0);
  const thrifty = [...months.map(m => t(`${m}-02`, 'SMALL', '100.00')), t('2026-05-20', 'BIG FOR ME', '500.00')];
  assert.equal(findOneOffs(thrifty, [account]).items[0].t.description, 'BIG FOR ME', 'scaled to the person');
  const bills = months.map(m => t(`${m}-03`, 'BIG RENT', '9000.00', 'Expense', 'Housing'));
  assert.equal(
    findOneOffs([...ordinary, ...bills], [account]).items.filter(i => i.t.description === 'BIG RENT').length,
    0,
    'large, but repeating',
  );
});

test('decisions: moved leaves the totals, one-off stays in them but leaves averages, and both undo', async () => {
  await withStore(store => {
    store.save({ ...emptyWorkspace(), accounts: [account], transactions: sample });
    const categories = createCategorization(store);
    categories.apply();
    const totals = () =>
      metrics(
        { ...store.accounts(), transactions: store.transactions.all() },
        { start: '2026-01-01', end: '2026-12-31' },
      );
    const before = totals();
    assert.equal(categories.oneOffs({ currency: 'EUR' }).count, 2);
    const rows = categories.oneOffs({ currency: 'EUR' }).items;
    const carRow = rows.find(r => r.description === 'AUTO SELLER');
    const movedRow = rows.find(r => r.description === 'Withdrawal of deposit');

    categories.decideOneOff({ id: movedRow.id, decision: 'moved' });
    assert.equal(totals().income, before.income - 30000, 'moved money isn’t income');
    assert.equal(store.transactions.get(movedRow.id).category, 'Internal transfer');
    categories.apply();
    assert.equal(totals().income, before.income - 30000, 'stays decided');

    categories.decideOneOff({ id: carRow.id, decision: 'oneoff' });
    assert.equal(totals().spending, before.spending, 'a one-off is still real spending');
    const all = store.transactions.all();
    const change = categoryChanges(all, [account], { from: '2026-05-01', to: '2026-05-31', today: '2026-06-15' });
    assert.equal(change.usual, 1000, 'usual ignores it');
    assert.deepEqual(
      budgetStatus(
        all,
        [account],
        { currency: 'EUR', limits: {} },
        { month: '2026-05', currency: 'EUR', today: '2026-05-20' },
      ).suggested['Payments to people'],
      undefined,
    );
    assert.equal(
      budgetStatus(
        all,
        [account],
        { currency: 'EUR', limits: { 'Payments to people': '100' } },
        { month: '2026-03', currency: 'EUR', today: '2026-03-20' },
      ).items[0].spent,
      20000,
      'but its month’s budget counts it',
    );
    assert.equal(averageKept(all, [account], { currency: 'EUR', now: '2026-06-15' }), 4000, 'what’s kept ignores it');

    const list = categories.oneOffs({ currency: 'EUR' });
    assert.equal(list.count, 0);
    assert.equal(list.decided.length, 2);

    categories.decideOneOff({ id: movedRow.id, decision: null });
    categories.decideOneOff({ id: carRow.id, decision: null });
    assert.deepEqual([totals().income, totals().spending], [before.income, before.spending]);
    assert.equal(store.transactions.get(movedRow.id).category, 'Other income');
    assert.equal(categories.oneOffs({ currency: 'EUR' }).count, 2);

    categories.decideOneOff({ id: carRow.id, decision: 'normal' });
    assert.equal(categories.oneOffs({ currency: 'EUR' }).count, 1, 'normal is remembered');
    assert.throws(() => categories.decideOneOff({ id: carRow.id, decision: 'maybe' }), /Choose/);
  });
});
