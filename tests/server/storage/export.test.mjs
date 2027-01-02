// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The transactions CSV and the full export: safe in a spreadsheet, complete, and without secrets.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCategorization } from '../../../server/cashflow/categorization.mjs';
import { readFile } from '../../../server/sources/fileformats.mjs';
import { createImporter } from '../../../server/sources/fileimport.mjs';
import { fullExport, transactionsCsv } from '../../../server/storage/export.mjs';
import { listFilter } from '../../../server/storage/transactions.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

const account = {
  id: 'a',
  name: 'Bank, main',
  institution: 'X',
  kind: 'Cash',
  currency: 'EUR',
  amount: '100.00',
  asOf: '2026-01-01',
  fx: '1',
  fxDate: '2026-01-01',
};
const row = (id, extra = {}) => ({
  id,
  accountId: 'a',
  date: '2026-03-01',
  description: id,
  amount: '10.00',
  kind: 'Expense',
  category: 'Groceries',
  ...extra,
});

test('csv: quotes text, newest first, tags and notes included', () => {
  const lines = transactionsCsv(
    [row('old', { date: '2026-01-01' }), row('New "shop", town', { tags: ['a', 'b'], note: 'line\nbreak' })],
    [account],
  ).split('\n');
  assert.equal(
    lines[0],
    'date,description,amount,type,category,external_id,account,currency,tags,note,status,split_id,split_part',
  );
  assert.ok(
    lines[1].startsWith('2026-03-01,"New ""shop"", town",10.00,Expense,Groceries,,"Bank, main",EUR,a; b,"line'),
  );
  assert.ok(lines.at(-1).startsWith('2026-01-01,old'));
});

test('csv: a description can’t run as a spreadsheet formula', () => {
  const csv = transactionsCsv([row('=HYPERLINK("http://x")'), row('@SUM(A1)'), row('+1'), row('-1+1')], [account]);
  const [, link, ...rest] = csv.trim().split('\n');
  assert.match(link, /,"'=HYPERLINK/);
  // Opened where a semicolon parts the columns, the text after one is a cell too.
  assert.match(transactionsCsv([row('Shop;=1+1')], [account]), /Shop;'=1\+1/);
  assert.deepEqual(
    rest.map(line => line.split(',')[1]),
    ["'@SUM(A1)", "'+1", "'-1+1"],
  );
});

test('csv: a split is one row per part, so the total still adds up', () => {
  const splits = [
    { category: 'Groceries', amount: '6.00' },
    { category: 'Transport', amount: '4.00' },
  ];
  const lines = transactionsCsv([row('mixed', { splits })], [account])
    .split('\n')
    .slice(1);
  assert.deepEqual(
    lines.map(l => l.split(',').slice(2, 5).join()),
    ['6.00,Expense,Groceries', '4.00,Expense,Transport'],
  );
});

test('csv: can be imported again', () => {
  const csv = transactionsCsv([row('Coffee', { externalId: 'x1' })], [account]);
  const file = readFile('list.csv', csv);
  assert.equal(file.format, 'olvos');
  const [read] = file.read(file.mapping);
  assert.deepEqual([read.description, read.externalId, read.amount], ['Coffee', 'x1', -10]);
});

test('full export: everything entered, documented fields, and no secrets', async () => {
  await withStore(store => {
    store.save({ ...emptyWorkspace(), accounts: [account], transactions: [row('t')] });
    store.cache.put('budgets', { currency: 'EUR', limits: { Groceries: '100' } });
    store.cache.put('some-internal-key', { token: 'synthetic-do-not-export' });
    const data = fullExport(store, '2026-10-30T00:00:00.000Z');
    assert.deepEqual(Object.keys(data), [
      'format',
      'version',
      'exportedAt',
      'accounts',
      'transactions',
      'rules',
      'budgets',
      'goals',
      'allocation',
      'holdingTargets',
      'strategies',
      'savedPlan',
      'lifeEvents',
      'planningScenarios',
      'decisions',
      'timelineNotes',
      'monthReviews',
      'plannedTransfers',
      'contributionLimits',
      'alerts',
      'inbox',
      'notifications',
      'portfolioRules',
      'watchlist',
      'chartDrawings',
      'holdingNotes',
      'monthlyPlan',
      'recurring',
      'reports',
      'taxReportSettings',
      'snapshots',
      'instrumentFacts',
      'classifications',
      'householdAgreement',
      'changes',
      'priceFeeds',
      'investments',
      'classificationTargets',
    ]);
    assert.equal(data.transactions.length, 1);
    assert.equal(data.budgets.limits.Groceries, '100');
    assert.equal(data.goals, null);
    assert.equal(data.contributionLimits, null);
    assert.equal(data.alerts, null);
    assert.equal(data.notifications, null);
    assert.ok(!JSON.stringify(data).includes('synthetic-do-not-export'));
  });
});

test('a transactions export holds the rows the list shows: its category, without hidden accounts', () => {
  const accounts = [{ id: 'seen' }, { id: 'away', status: 'hidden' }];
  assert.deepEqual(listFilter({ category: 'Groceries', query: 'shop' }, accounts), {
    from: undefined,
    to: undefined,
    accountIds: ['seen'],
    query: 'shop',
    category: 'Groceries',
  });
  assert.equal(listFilter({ category: 'Not a category' }, accounts).category, undefined);
  assert.equal(listFilter({}, [{ id: 'seen' }]).accountIds, null);
  assert.deepEqual(listFilter({}, [{ id: 'away', status: 'hidden' }]).accountIds, ['']);
  assert.deepEqual(listFilter({ accountId: 'away' }, accounts).accountIds, ['away']);
});

const splits = [
  { category: 'Groceries', amount: '6.10' },
  { category: 'Transport', amount: '3.90' },
];
/** An empty account to import into, as another install would have. */
const intoEmpty = run =>
  withStore(async store => {
    store.save({ ...emptyWorkspace(), accounts: [account], transactions: [] });
    await run(createImporter(store, createCategorization(store)), store);
  });
/** The list as it was exported before a split's parts were marked. */
const unmarked = csv =>
  csv
    .split('\n')
    .map(line => line.split(',').slice(0, -2).join(','))
    .join('\n');

for (const [name, extra, file] of [
  ['with the bank’s id', { externalId: 'bank-1' }, csv => csv],
  ['without an id', {}, csv => csv],
  ['from a file made before parts were marked', { externalId: 'bank-1' }, unmarked],
]) {
  test(`csv: a split comes back as one payment, whole, ${name}`, () =>
    intoEmpty((importer, store) => {
      const twins = ['b', 'c'].map(id => row(id, { description: 'Coffee', externalId: `cup-${id}` }));
      const text = file(
        transactionsCsv([row('mixed', { category: 'Groceries', splits, ...extra }), ...twins], [account]),
      );
      const input = { name: 'list.csv', text, accountId: 'a' };
      assert.equal(importer.commit(input).added, 3);
      const mixed = store.transactions.all().find(t => t.description === 'mixed');
      assert.deepEqual([mixed.amount, mixed.category, mixed.externalId], ['10.00', 'Groceries', extra.externalId]);
      assert.deepEqual(mixed.splits, splits);
      assert.equal(mixed.categoryManual, true, 'a rule never takes the split apart');
      assert.equal(importer.commit(input).added, 0, 'the same file again adds nothing');
    }));
}

test('csv: a split imported beside the original adds nothing', () =>
  withStore(store => {
    const original = row('mixed', { category: 'Groceries', categoryManual: true, splits });
    store.save({ ...emptyWorkspace(), accounts: [account], transactions: [original] });
    const importer = createImporter(store, createCategorization(store));
    const text = transactionsCsv(store.transactions.all(), [account]);
    assert.equal(importer.commit({ name: 'list.csv', text, accountId: 'a' }).added, 0);
    assert.equal(store.transactions.count(), 1);
  }));
