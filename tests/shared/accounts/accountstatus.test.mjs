// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Hidden and archived accounts: when they stop counting, and which lists leave them out.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCategorization } from '../../../server/cashflow/categorization.mjs';
import { cashRunway } from '../../../server/cashflow/forecast.mjs';
import { moneyFlow } from '../../../server/cashflow/reports.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { comingFree, countedOn, countedTransactions, counts, locked } from '../../../shared/accounts/accountstatus.mjs';
import { metrics, validateWorkspace } from '../../../shared/core/domain.mjs';
import { client } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const account = (id, extra = {}) => ({
  id,
  name: id,
  institution: 'Manual',
  kind: 'Cash',
  currency: 'EUR',
  amount: '100.00',
  fx: '1',
  asOf: '2026-10-01',
  fxDate: '2026-10-01',
  ...extra,
});
const workspace = accounts => ({ version: 1, demo: false, accounts, transactions: [] });

test('a hidden account never counts; an archived one counts only before its archive date', () => {
  assert.equal(counts(account('a'), '2026-11-09'), true);
  assert.equal(counts(account('a', { status: 'hidden' }), '2000-01-01'), false);
  const closed = account('a', { status: 'archived', archivedOn: '2026-06-01' });
  assert.equal(counts(closed, '2026-05-31'), true);
  assert.equal(counts(closed, '2026-06-01'), false);
  assert.equal(counts(closed, '2026-11-09'), false);
});

test('only counted accounts and their transactions are kept', () => {
  const accounts = [
    account('open'),
    account('hidden', { status: 'hidden' }),
    account('closed', { status: 'archived', archivedOn: '2026-06-01' }),
  ];
  assert.deepEqual(
    countedOn(accounts, '2026-05-01').map(a => a.id),
    ['open', 'closed'],
  );
  assert.deepEqual(
    countedOn(accounts, '2026-11-09').map(a => a.id),
    ['open'],
  );
  const transactions = [
    { id: 1, accountId: 'open', date: '2026-07-01' },
    { id: 2, accountId: 'hidden', date: '2026-07-01' },
    { id: 3, accountId: 'closed', date: '2026-05-01' },
    { id: 4, accountId: 'closed', date: '2026-06-01' },
    { id: 5, accountId: 'gone', date: '2026-07-01' },
  ];
  assert.deepEqual(
    countedTransactions(transactions, accounts).map(t => t.id),
    [1, 3, 5],
  );
});

test('status and archive date are checked together', () => {
  assert.doesNotThrow(() => validateWorkspace(workspace([account('a', { status: 'hidden' })])));
  assert.doesNotThrow(() =>
    validateWorkspace(workspace([account('a', { status: 'archived', archivedOn: '2026-06-01' })])),
  );
  assert.throws(() => validateWorkspace(workspace([account('a', { status: 'closed' })])), /valid account status/);
  assert.throws(() => validateWorkspace(workspace([account('a', { status: 'archived' })])), /archived/);
  assert.throws(() => validateWorkspace(workspace([account('a', { archivedOn: '2026-06-01' })])), /archived/);
  assert.throws(
    () => validateWorkspace(workspace([account('a', { status: 'hidden', archivedOn: '2026-06-01' })])),
    /archived/,
  );
  assert.throws(
    () => validateWorkspace(workspace([account('a', { status: 'archived', archivedOn: '2026-02-30' })])),
    /archived/,
  );
});

// Open everyday account, a hidden one and one closed on 15 May: income and spending in each.
const mixed = () => {
  const accounts = [
    account('open', { amount: '1000.00' }),
    account('hidden', { amount: '5000.00', status: 'hidden' }),
    account('closed', { amount: '300.00', status: 'archived', archivedOn: '2026-05-15' }),
  ];
  const row = (id, accountId, date, kind, amount) => ({
    id,
    accountId,
    date,
    kind,
    amount,
    description: id,
    category: 'Groceries',
  });
  const transactions = [
    row('o1', 'open', '2026-05-02', 'Expense', '10.00'),
    row('h1', 'hidden', '2026-05-03', 'Expense', '400.00'),
    row('c1', 'closed', '2026-05-04', 'Expense', '20.00'),
    row('c2', 'closed', '2026-05-20', 'Expense', '80.00'),
    row('o2', 'open', '2026-05-05', 'Income', '100.00'),
    row('h2', 'hidden', '2026-05-06', 'Income', '900.00'),
  ];
  return { ...workspace(accounts), transactions };
};

test('cash flow leaves out a hidden account, and a closed one from its archive date', () => {
  const m = metrics(mixed(), '2026-05');
  assert.equal(m.spending, 30, 'open 10 + closed 20 before closing');
  assert.equal(m.income, 100);
  assert.equal(m.assets, 1000, 'only the open account is owned today');
  const { accounts, transactions } = mixed();
  const flow = moneyFlow(transactions, accounts, { from: '2026-05-01', to: '2026-05-31' });
  assert.deepEqual([flow.income, flow.spending], [100, 30]);
});

test('runway counts only cash that counts today', () => {
  const { accounts, transactions } = mixed();
  const meta = { version: 1, demo: false, accounts };
  const result = cashRunway({ meta, transactions, recurring: { items: [] }, currency: 'EUR', today: '2026-06-10' });
  assert.equal(result.cash, 1000);
  assert.equal(result.monthly, 30);
});

test('the transaction list leaves out a hidden account unless that account is asked for', async () => {
  await withStore(async store => {
    store.save(mixed());
    const call = client(createHandler(store));
    const ids = async body => {
      const result = await call('/api/transactions', { body, host: '127.0.0.1:5173', ip: '127.0.0.1' });
      assert.equal(result.status, 200, JSON.stringify(result.json));
      return result.json.rows.map(row => row.id).sort();
    };
    assert.deepEqual(await ids({}), ['c1', 'c2', 'o1', 'o2']);
    // A category from a chart or a budget is exact: a row in another category that only mentions its name stays out.
    store.transactions.insert([
      {
        id: 't1',
        accountId: 'open',
        date: '2026-05-07',
        kind: 'Transfer',
        amount: '5.00',
        description: 'Groceries pot',
        category: 'Transfer',
      },
    ]);
    assert.ok((await ids({ query: 'groceries' })).includes('t1'));
    assert.ok(!(await ids({ category: 'Groceries' })).includes('t1'));
    assert.ok((await ids({ category: 'Groceries' })).includes('o1'));
    assert.deepEqual(await ids({ category: 'Not a category' }), await ids({}));
    assert.deepEqual(await ids({ accountId: 'hidden' }), ['h1', 'h2']);
    store.saveAccounts({
      ...store.accounts(),
      accounts: store.accounts().accounts.map(a => ({ ...a, status: 'hidden', archivedOn: undefined })),
    });
    assert.deepEqual(await ids({}), [], 'every account hidden: an empty list, not every row');
  });
});

test('queues that ask about transactions leave out a hidden account', async () => {
  await withStore(store => {
    const w = mixed();
    w.transactions = w.transactions.map(t => ({ ...t, category: 'Uncategorized', description: `SHOP ${t.accountId}` }));
    store.save(w);
    const categories = createCategorization(store);
    const open = store.transactions.all().filter(t => t.category === 'Uncategorized').length;
    const hiddenRows = w.transactions.filter(t => t.accountId === 'hidden').length;
    assert.equal(categories.openCount(), open - hiddenRows);
    assert.equal(categories.review().uncategorized, open - hiddenRows);
    assert.equal(categories.groups().total, open - hiddenRows);
  });
});

test('locked money: out of reach until its year begins, whatever the day', () => {
  // The lock is a year, as accounts keep it; a date beside it must not make it compare as text.
  assert.equal(locked({ lockedUntil: 2030 }, '2026-10-10'), true);
  assert.equal(locked({ lockedUntil: 2030 }, '2029-12-31'), true);
  assert.equal(locked({ lockedUntil: 2030 }, '2030-01-01'), false);
  assert.equal(locked({ lockedUntil: 2026 }, '2026-10-10'), false);
  assert.equal(locked({}, '2026-10-10'), false);
});

test('locked money with an exact day: out of reach until that day, and listed soonest first', () => {
  const deposit = { id: 'd', name: 'Deposit', kind: 'Cash', lockedUntil: 2026, availableOn: '2026-11-05' };
  // The year alone would call it reachable all through 2026; the day says when.
  assert.equal(locked(deposit, '2026-10-10'), true);
  assert.equal(locked(deposit, '2026-11-04'), true);
  assert.equal(locked(deposit, '2026-11-05'), false);
  const pension = { id: 'p', name: 'Pension', kind: 'Investments', lockedUntil: 2046 };
  const bond = { id: 'b', name: 'Bond', kind: 'Investments', lockedUntil: 2028 };
  const list = comingFree(
    [
      pension,
      bond,
      deposit,
      { id: 'e', name: 'Everyday', kind: 'Cash' },
      { id: 'o', name: 'Opened', kind: 'Cash', lockedUntil: 2026 },
      { id: 'h', name: 'Hidden', kind: 'Cash', lockedUntil: 2040, status: 'hidden' },
      { id: 'l', name: 'Loan', kind: 'Debt', lockedUntil: 2040 },
    ],
    '2026-10-10',
  );
  assert.deepEqual(
    list.map(row => [row.account.id, row.year, row.date]),
    [
      ['d', 2026, '2026-11-05'],
      ['b', 2028, null],
      ['p', 2046, null],
    ],
  );
  assert.deepEqual(comingFree([deposit], '2026-11-05'), []);
});
