// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One month's parts against a usual month, and what a finished month says about itself.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createHandler } from '../../../server/http/handler.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { keptSplit, usualOf } from '../../../shared/cashflow/monthplan.mjs';
import { localClient } from '../../lib/http.mjs';

test('the parts add up to the difference from a usual month', () => {
  const split = keptSplit({
    all: { income: 3000, spending: 2600 },
    regular: { income: 3000, spending: 2100 },
    usual: { income: 2800, spending: 2000 },
  });
  assert.deepEqual(split, {
    kept: 400,
    usual: 800,
    difference: -400,
    parts: { income: 200, spending: -100, oneOffs: -500 },
  });
  const { parts, difference } = split;
  assert.equal(parts.income + parts.spending + parts.oneOffs, difference);
});

test('without a usual month the difference stays unknown, never partial', () => {
  assert.deepEqual(keptSplit({ all: { income: 10, spending: 4 }, regular: null, usual: null }), {
    kept: 6,
    usual: null,
    difference: null,
    parts: null,
  });
  assert.equal(keptSplit({ all: {}, regular: null, usual: null }), null);
  const month = (income, spending, count = 5) => ({ income, spending, count });
  assert.deepEqual(usualOf([month(100, 50), month(200, 70), month(300, 90)]), { income: 200, spending: 70 });
  assert.equal(usualOf([month(100, 50), month(200, 70)]), null, 'too few months');
  assert.equal(usualOf([month(100, 50), null, month(300, 90)]), null, 'a month with a missing rate');
  assert.equal(usualOf([month(100, 50), month(0, 0, 0), month(300, 90)]), null, 'a month before any history');
});

test('a finished month says how it went against usual, its budgets and its plan; a running one says nothing yet', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-monthplan-'));
  const store = createStore(dir);
  const handler = createHandler(store);
  const send = localClient(handler);
  async function call(path, body) {
    const { status, json, text } = await send(path, body);
    assert.equal(status, 200, `${path}: ${text}`);
    return json;
  }
  const now = new Date();
  const monthAgo = n => {
    const d = new Date(Date.UTC(now.getFullYear(), now.getMonth() - n, 1));
    return d.toISOString().slice(0, 7);
  };
  const row = (id, month, amount, kind, extra = {}) => ({
    id,
    accountId: 'bank',
    date: `${month}-01`,
    description: `Synthetic ${id}`,
    amount,
    kind,
    category: kind === 'Income' ? 'Salary' : 'Groceries',
    ...extra,
  });
  const transactions = [1, 2, 3, 4].flatMap(n => [
    row(`in${n}`, monthAgo(n), '2000.00', 'Income'),
    row(`out${n}`, monthAgo(n), '1500.00', 'Expense'),
  ]);
  // Last month: a one-off and a little more income.
  transactions.push(row('big', monthAgo(1), '600.00', 'Expense', { category: 'Shopping', reviewed: 'oneoff' }));
  transactions.push(row('bonus', monthAgo(1), '100.00', 'Income'));
  // Half of the one-off came back: the refund goes with the one-off, not with regular spending.
  transactions.push(row('back', monthAgo(1), '200.00', 'Income', { category: 'Shopping', refundOf: 'big' }));
  try {
    await call('workspace/replace', {
      confirm: 'REPLACE',
      workspace: {
        version: 1,
        demo: false,
        accounts: [
          {
            id: 'bank',
            name: 'Synthetic bank',
            institution: 'Manual',
            kind: 'Cash',
            currency: 'EUR',
            amount: '1000.00',
            asOf: `${monthAgo(0)}-01`,
            fx: '1',
            fxDate: `${monthAgo(0)}-01`,
          },
        ],
        transactions,
      },
    });
    await call('budgets/save', { currency: 'EUR', limits: { Groceries: '1400', Shopping: '700' } });
    const last = await call('review/month', { month: monthAgo(1), currency: 'EUR' });
    assert.deepEqual(last.plan.kept, {
      kept: 200,
      usual: 500,
      difference: -300,
      parts: { income: 100, spending: 0, oneOffs: -400 },
    });
    assert.deepEqual(last.plan.budgets, { limit: 2100, spent: 1900, over: ['Groceries'] });
    assert.equal(last.plan.investing, null, 'no investment plan saved');
    // Two months back, the three before it reach past the first transaction: no usual month to set it against.
    const earlier = await call('review/month', { month: monthAgo(2), currency: 'EUR' });
    assert.equal(earlier.plan.kept.usual, null);
    assert.equal(earlier.plan.kept.parts, null);
    const running = await call('review/month', { month: monthAgo(0), currency: 'EUR' });
    assert.equal(running.plan, null);
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});
