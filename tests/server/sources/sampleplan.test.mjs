// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The sample workspace shows a monthly plan, so Planning isn't empty while exploring. The sample's buys follow it and
// are already recorded; it is never stored on its own, never kept as an earlier schedule, never shown to a member,
// and gone once the workspace starts with real data.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asViewer } from '../../../server/access/viewer.mjs';
import { createMonthlyPlan } from '../../../server/planning/monthlyplan.mjs';
import { createWorkspaceEdits } from '../../../server/storage/workspaceedits.mjs';
import { demoDetails, demoWorkspace } from '../../../shared/app/seed.mjs';
import { withStore } from '../../lib/store.mjs';

async function sample(fn) {
  await withStore(async store => {
    await fn(store);
  });
}
const planOn = (store, day) =>
  createMonthlyPlan(store, {
    today: () => day,
    history: account => (account.source ? demoDetails(account.source.connectionId, day) : null),
  });

test('the sample shows a plan its buys follow, already recorded, on any day of the month', () =>
  sample(store => {
    assert.equal(store.accounts().demo, true);
    for (const day of ['2026-11-01', '2026-11-02', '2026-11-18', '2026-11-30', '2026-12-01']) {
      const plan = planOn(store, day);
      const rows = plan.status({ currency: 'EUR', month: day.slice(0, 7) }).rows;
      assert.deepEqual(
        rows.map(row => row.name),
        ['S&P 500 index fund', 'Bitcoin'],
      );
      const months = plan.followed({}).months;
      assert.equal(months.length, 6, day);
      assert.ok(
        months.every(month => month.behind === 0),
        `${day}: ${JSON.stringify(months)}`,
      );
    }
    assert.equal(store.cache.get('monthlyPlan'), null);
  }));

test('a plan saved in the sample keeps no sample schedule behind it', () =>
  sample(store => {
    const plan = planOn(store, '2026-11-18');
    plan.save({ currency: 'EUR', lines: [{ name: 'Own line', perBuy: 50, accountIds: ['ibkr'] }] });
    assert.equal(store.cache.get('monthlyPlan').history, undefined);
  }));

test('a member sees no sample plan', () =>
  sample(store => {
    const plan = planOn(store, '2026-11-18');
    const rows = asViewer({ id: 'm1', role: 'member', mode: 'household' }, () => plan.status({ currency: 'EUR' }).rows);
    assert.deepEqual(rows, []);
  }));

test('starting with your own data leaves nothing of the sample plan, even once a month was logged', () =>
  sample(store => {
    const plan = planOn(store, '2026-11-18');
    plan.log({ lineId: 'sample-bitcoin', amount: 40, month: '2026-11' });
    assert.ok(store.cache.get('monthlyPlan'));
    // As "Start with my own data" does it.
    const edits = createWorkspaceEdits(store);
    edits.leaveSample({ accounts: edits.accounts(), rows: edits.rows() });
    assert.deepEqual(plan.status({ currency: 'EUR' }).rows, []);
    store.erase();
    assert.deepEqual(plan.status({ currency: 'EUR' }).rows, []);
  }));

test("the sample's buys are money out, as every source and a buy added by hand sign them", () => {
  for (const id of ['demo:broker', 'demo:wallet']) {
    const buys = demoDetails(id, '2026-10-20').activities.filter(a => a.kind === 'TradeOpen');
    assert.ok(buys.length > 0, id);
    for (const buy of buys) assert.ok(Number(buy.amount) < 0, `${buy.externalId} ${buy.amount}`);
  }
});

test('loading the sample again after leaving it brings its plan back, even once a line was changed', () =>
  sample(store => {
    const plan = planOn(store, '2026-11-18');
    // A plan changed by hand: no longer the sample's exactly, but only on the sample's accounts.
    plan.save({ currency: 'EUR', lines: [{ name: 'Index fund', perBuy: 450, accountIds: ['ibkr'] }] });
    const edits = createWorkspaceEdits(store);
    edits.leaveSample({ accounts: edits.accounts(), rows: edits.rows() });
    assert.deepEqual(plan.status({ currency: 'EUR' }).rows, []);
    edits.loadSample();
    assert.ok(plan.status({ currency: 'EUR', month: '2026-11' }).rows.length > 0);
  }));

test('sample data looks complete on any day of the month, and never reaches the future', () => {
  for (const day of [1, 2, 15, 28, 31]) {
    const now = new Date(2026, 9, day, 12);
    const rows = demoWorkspace(now).transactions.filter(t => t.date.startsWith('2026-10'));
    const today = `2026-10-${String(day).padStart(2, '0')}`;
    assert.ok(rows.length >= 16, `${day}: ${rows.length}`);
    assert.ok(
      rows.every(t => t.date <= today),
      `no future dates on day ${day}`,
    );
    assert.ok(rows.some(t => t.kind === 'Income') && rows.some(t => t.category === 'Groceries'), `day ${day}`);
  }
});
