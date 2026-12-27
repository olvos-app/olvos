// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settled transactions only: every figure the app shows counts booked rows, the same with pending rows as without,
// and pending money is shown beside a figure, never in it. Synthetic data only.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { asViewer } from '../../../server/access/viewer.mjs';
import { createReadTools } from '../../../server/assistant/readtools.mjs';
import { budgetStatus, createBudgets } from '../../../server/cashflow/budgets.mjs';
import { cardRepayments } from '../../../server/cashflow/cards.mjs';
import { createMonthReview, monthDigest } from '../../../server/cashflow/monthreview.mjs';
import { findOneOffs } from '../../../server/cashflow/oneoffs.mjs';
import { createRecurring } from '../../../server/cashflow/recurring.mjs';
import { buildReport, moneyFlow, yearInReview } from '../../../server/cashflow/reports.mjs';
import { recurringPayments } from '../../../server/cashflow/spending.mjs';
import { balanceBasis, pickBalance } from '../../../server/connectors/enablebanking/index.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { alertInputs, createAlerts, householdAlerts } from '../../../server/operations/alerts.mjs';
import { averageKept } from '../../../server/planning/goals.mjs';
import { readFile } from '../../../server/sources/fileformats.mjs';
import { transactionsCsv } from '../../../server/storage/export.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { billDates, monthPace } from '../../../shared/cashflow/pace.mjs';
import { metrics, ownedTransactions, pendingTransactions, settled, shareOut } from '../../../shared/core/domain.mjs';
import { addDays, localDate, shiftMonth } from '../../../shared/core/period.mjs';
import { localClient } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const today = localDate();
const thisMonth = today.slice(0, 7);
const lastMonth = shiftMonth(thisMonth, -1);
const home = { country: 'PT', city: 'Example City', lat: 10, lon: 20 };
// Rows a bank has sent but not booked yet: this month and last, money out and in, a bill, a place and an event's tag.
const PENDING = [
  {
    id: 'p-market',
    accountId: 'rev',
    date: today,
    description: 'Corner market',
    amount: '64.20',
    kind: 'Expense',
    category: 'Groceries',
    place: home,
  },
  { id: 'p-rent', accountId: 'cash', date: today, description: 'Landlord deposit', amount: '850.00', kind: 'Expense' },
  { id: 'p-in', accountId: 'cash', date: today, description: 'Paid back', amount: '40.00', kind: 'Income' },
  {
    id: 'p-hotel',
    accountId: 'rev',
    date: `${lastMonth}-15`,
    description: 'Harbour hotel',
    amount: '900.00',
    kind: 'Expense',
    category: 'Travel',
    place: home,
  },
  {
    id: 'p-ferry',
    accountId: 'rev',
    date: `${shiftMonth(thisMonth, -3)}-20`,
    description: 'Island ferry',
    amount: '120.00',
    kind: 'Expense',
    category: 'Travel',
    tags: ['Island week'],
  },
].map(row => ({ category: 'Housing', ...row, pending: true }));

async function server(transactions, workspace = demoWorkspace()) {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-settled-'));
  const store = createStore(dir);
  const handler = createHandler(store);
  const send = localClient(handler);
  async function call(path, body) {
    const { status, json, text } = await send(path, body ?? undefined);
    assert.equal(status, 200, `${path}: ${text}`);
    return json;
  }
  await call('workspace/replace', {
    confirm: 'REPLACE',
    workspace: { ...workspace, transactions: [...workspace.transactions, ...transactions] },
  });
  await call('budgets/save', { currency: 'EUR', limits: { Groceries: '450', Travel: '200', Housing: '900' } });
  await call('events/save', { name: 'Island week', start: `${lastMonth}-10`, end: `${lastMonth}-20` });
  await call('goals/save', { name: 'Trip', target: '5000', currency: 'EUR', date: '2030-01-01', accountIds: ['cash'] });
  return {
    store,
    call,
    close: async () => {
      store.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

// Not figures: the pending shown beside a figure, and saved ids.
const BESIDE = ['pending', 'pendingIds', 'id'];
const figures = (value, skip) =>
  Array.isArray(value)
    ? value.map(v => figures(v, skip))
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([key]) => !skip.has(key))
            .map(([key, v]) => [key, figures(v, skip)]),
        )
      : value;
// Lists rather than figures: rows in the period and the sorting inbox, which show pending rows too.
const LISTS = { cashflow: ['count', 'uncategorized', 'toReview'], 'review/month': ['rows', 'digest', 'uncategorized'] };

// Every page figure the app reads, by the place that computes it.
const READS = {
  'cash flow totals and categories': ['cashflow', { from: `${thisMonth}-01`, to: today, currency: 'EUR' }],
  'cash flow last month': ['cashflow', { from: `${lastMonth}-01`, to: `${lastMonth}-28`, currency: 'EUR' }],
  'months, the pace and Planning averages': ['cashflow/months', { currency: 'EUR', months: 12 }],
  'monthly review of last month': ['review/month', { month: lastMonth, currency: 'EUR' }],
  'monthly review of this month': ['review/month', { month: thisMonth, currency: 'EUR' }],
  'budgets this month': ['budgets', { month: thisMonth, currency: 'EUR' }],
  'budgets last month': ['budgets', { month: lastMonth, currency: 'EUR' }],
  'categories against usual, recurring payments': ['spending', { currency: 'EUR' }],
  'category trends': ['spending/months', { currency: 'EUR' }],
  'spending map this month': ['spending/places', { currency: 'EUR' }],
  'spending map last month': ['spending/places', { currency: 'EUR', from: `${lastMonth}-01`, to: `${lastMonth}-28` }],
  'spending events': ['events', { currency: 'EUR' }],
  'cash forecast and card usage': ['forecast', { currency: 'EUR' }],
  'runway at usual spending': ['runway', { currency: 'EUR' }],
  'emergency fund': ['risk', { currency: 'EUR' }],
  'goals from what is kept each month': ['goals', {}],
  'one-offs against a usual month': ['oneoffs', { currency: 'EUR' }],
  'custom report': ['reports/run', { from: `${shiftMonth(thisMonth, -5)}-01`, to: today, currency: 'EUR' }],
  'money flow': ['reports/flow', { from: `${shiftMonth(thisMonth, -5)}-01`, to: today, currency: 'EUR' }],
  'year in review': ['reports/year', { year: Number(lastMonth.slice(0, 4)), currency: 'EUR' }],
  'saved each month beside net worth': ['reports/months', { currency: 'EUR' }],
  alerts: ['alerts', null],
};

test('every figure the app shows is the same with pending rows as without: settled transactions only', async t => {
  // No network: both servers convert at the same known rates, never at whatever a rate service answers in between.
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    throw Error('No network allowed');
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  const plain = await server([]);
  const waiting = await server(PENDING);
  try {
    for (const [place, [path, body]] of Object.entries(READS)) {
      await t.test(place, async () => {
        const skip = new Set([...BESIDE, ...(LISTS[path] ?? [])]);
        assert.deepEqual(figures(await waiting.call(path, body), skip), figures(await plain.call(path, body), skip));
      });
    }
    // The REST API and the assistant's tools read the same projections; the list of transactions shows pending rows.
    const tools = [createReadTools(plain.store), createReadTools(waiting.store)];
    for (const { name } of tools[0].list.filter(tool => tool.name !== 'transactions')) {
      await t.test(`API and MCP: ${name}`, () => {
        const [without, withPending] = tools.map(read => read.call(name, { currency: 'EUR' }));
        assert.deepEqual(figures(withPending, new Set(BESIDE)), figures(without, new Set(BESIDE)));
      });
    }
  } finally {
    await plain.close();
    await waiting.close();
  }
});

test('pending money is shown beside the month, each budget and the bill it pays, never in them', async () => {
  const { call, store, close } = await server(PENDING);
  try {
    const flow = await call('cashflow', { from: `${thisMonth}-01`, to: today, currency: 'EUR' });
    assert.deepEqual(flow.pending, { income: 40, spending: 914.2 });
    const months = await call('cashflow/months', { currency: 'EUR', months: 2 });
    assert.deepEqual(
      months.map(m => m.pending.spending),
      [900, 914.2],
    );
    const budgets = await call('budgets', { month: thisMonth, currency: 'EUR' });
    const pendingOf = name => budgets.items.find(item => item.category === name).pending;
    assert.deepEqual([pendingOf('Groceries'), pendingOf('Housing'), pendingOf('Travel')], [64.2, 850, 0]);
    // A deposit to the landlord is no bill's payment: flexible spending has it pending.
    await call('budgets/save', { currency: 'EUR', model: 'flexible', flexible: '2000' });
    const flexible = await call('budgets', { month: thisMonth, currency: 'EUR' });
    assert.deepEqual(
      flexible.items.map(item => [item.category, item.pending]),
      [['Flexible spending', 914.2]],
    );
    // The API lists a pending row as pending; it counts in no figure.
    const listed = createReadTools(store).call('transactions', { currency: 'EUR', from: today, to: today });
    assert.equal(listed.rows.find(row => row.id === 'p-market').pending, true);
    assert.ok(listed.rows.filter(row => !row.id.startsWith('p-')).every(row => row.pending === false));
  } finally {
    await close();
  }
});

test('a budget card and its alert agree: pending spending never tips a budget over', async () => {
  const { call, close } = await server(PENDING);
  try {
    await call('budgets/save', { currency: 'EUR', limits: { Housing: '900' } });
    const card = await call('budgets', { month: thisMonth, currency: 'EUR' });
    const housing = card.items.find(item => item.category === 'Housing');
    assert.equal(housing.spent, 850, 'the settled rent only');
    assert.equal(housing.state, 'near');
    assert.equal(housing.pending, 850);
    const alerts = await call('alerts');
    assert.equal(alerts.items.filter(alert => alert.kind === 'budget').length, 0);
  } finally {
    await close();
  }
});

const account = { id: 'cash', name: 'Everyday', kind: 'Cash', currency: 'EUR', amount: '1000.00', fx: '1' };
const row = (id, date, amount, extra = {}) => ({
  id,
  accountId: 'cash',
  date,
  description: 'Synthetic shop',
  amount,
  kind: 'Expense',
  category: 'Groceries',
  ...extra,
});

test('the shared rule: settled rows count, pending rows are kept apart at the same share', () => {
  const joint = { ...account, share: 50 };
  const rows = [row('a', '2026-10-02', '10.00'), row('b', '2026-10-03', '30.00', { pending: true })];
  assert.deepEqual(rows.map(settled), [true, false]);
  assert.deepEqual(
    ownedTransactions(rows, [joint]).map(t => [t.id, t.amount]),
    [['a', '5.00']],
  );
  assert.deepEqual(
    pendingTransactions(rows, [joint]).map(t => [t.id, t.amount]),
    [['b', '15.00']],
  );
  const month = metrics({ accounts: [joint], transactions: rows }, '2026-10', { currency: 'EUR' });
  assert.equal(month.spending, 5);
  assert.deepEqual(month.categories, [{ name: 'Groceries', value: 5 }]);
  assert.deepEqual(month.pending, { income: 0, spending: 15 });
  assert.deepEqual(
    month.transactions.map(t => t.id),
    ['a'],
  );
});

test('rollover stays unknown while a month has pending rows', () => {
  const rent = month => row(`rent-${month}`, `${month}-02`, '800.00', { description: 'Synthetic rent' });
  const rows = [rent('2026-07'), rent('2026-08'), rent('2026-09'), row('w', '2026-09-20', '20.00', { pending: true })];
  const coverage = new Map([['cash', [{ from: '2026-07-01', to: '2026-10-19' }]]]);
  const saved = {
    currency: 'EUR',
    model: 'flexible',
    flexible: '500',
    flexibleRollover: { rollover: true, rolloverFrom: '2026-08' },
  };
  const status = bills =>
    budgetStatus(rows, [account], saved, { month: '2026-10', currency: 'EUR', today: '2026-10-20', coverage, bills });
  assert.equal(status({ ids: new Set(), monthly: 0 }).items[0].carry, null);
  rows.pop();
  assert.notEqual(status({ ids: new Set(), monthly: 0 }).items[0].carry, null, 'settled months carry');
});

test('a pending row without an exchange rate makes only the pending amount unknown', () => {
  const pounds = { ...account, id: 'gbp', currency: 'GBP', fx: undefined };
  const dollars = {
    ...account,
    id: 'usd',
    currency: 'USD',
    fx: undefined,
    status: 'archived',
    archivedOn: '2026-10-15',
  };
  const rows = [
    row('booked', '2026-10-02', '20.00', { accountId: 'gbp' }),
    row('wait', '2026-10-03', '30.00', { accountId: 'usd', pending: true }),
  ];
  const month = metrics({ accounts: [pounds, dollars], transactions: rows }, '2026-10', {
    currency: 'GBP',
    rates: { GBP: 0.85, EUR: 1 },
  });
  assert.equal(month.spending, 20);
  assert.deepEqual(month.pending, { income: 0, spending: null });
  const budget = budgetStatus(
    rows,
    [pounds, dollars],
    { currency: 'GBP', limits: { Groceries: '100' } },
    {
      month: '2026-10',
      currency: 'GBP',
      rates: { GBP: 0.85, EUR: 1 },
      today: '2026-10-20',
    },
  );
  assert.deepEqual([budget.items[0].spent, budget.items[0].pending], [20, null]);
});

test('money paid back already is booked money; pending money in shows beside it', async () => {
  const cash = { ...account, institution: 'Synthetic Bank', asOf: '2026-10-01', fxDate: '2026-10-01' };
  const { call, close } = await server([], {
    version: 1,
    demo: false,
    accounts: [cash],
    transactions: [
      row('dinner', '2026-10-02', '120.00', { category: 'Food & drink' }),
      row('first', '2026-10-03', '40.00', {
        kind: 'Income',
        category: 'Food & drink',
        refundOf: 'dinner',
        pending: true,
      }),
      row('second', '2026-10-04', '40.00', { kind: 'Income', category: 'Money from people' }),
    ],
  });
  try {
    const { items } = await call('transactions/payback/options', { id: 'second' });
    const dinner = items.find(item => item.id === 'dinner');
    assert.deepEqual([dinner.paidBack, dinner.pendingBack], ['0.00', '40.00']);
  } finally {
    await close();
  }
});

test('card usage, one-offs and what is kept each month leave pending rows out', () => {
  const card = { ...account, id: 'card', kind: 'Debt', amount: '300.00', repaymentDay: 5 };
  const cardRows = ['2026-07', '2026-08', '2026-09'].map(m =>
    row(`c-${m}`, `${m}-12`, '100.00', { accountId: 'card' }),
  );
  const { cards } = cardRepayments({
    meta: { accounts: [card] },
    transactions: [...cardRows, row('c-wait', '2026-09-28', '300.00', { accountId: 'card', pending: true })],
    currency: 'EUR',
    today: '2026-10-20',
    until: '2026-11-30',
  });
  assert.equal(cards[0].monthly, 100);
  // Repayments still pending teach no repayment day.
  const unpaid = { ...card, repaymentDay: undefined };
  const learned = cardRepayments({
    meta: { accounts: [unpaid] },
    transactions: ['2026-08-05', '2026-09-05', '2026-10-05'].map(date =>
      row(`pay-${date}`, date, '100.00', {
        accountId: 'card',
        kind: 'Transfer',
        category: 'Internal transfer',
        pending: true,
      }),
    ),
    currency: 'EUR',
    today: '2026-10-20',
    until: '2026-11-30',
  });
  assert.deepEqual([learned.cards.length, learned.unknown.length], [0, 0]);

  const usual = ['2026-07', '2026-08', '2026-09'].map(m => row(`u-${m}`, `${m}-03`, '100.00'));
  const big = row('big', '2026-10-10', '350.00', { description: 'Synthetic sofa' });
  const huge = row('huge', '2026-08-10', '10000.00', { description: 'Synthetic deposit', pending: true });
  const found = findOneOffs([...usual, big, huge], [account], { currency: 'EUR' });
  assert.deepEqual(
    found.items.map(i => i.t.id),
    ['big'],
  );

  const salary = month => row(`s-${month}`, `${month}-01`, '1000.00', { kind: 'Income', category: 'Salary' });
  const kept = averageKept(
    [salary('2026-08'), salary('2026-09'), row('in-wait', '2026-09-20', '600.00', { kind: 'Income', pending: true })],
    [account],
    { currency: 'EUR', now: '2026-10-20' },
  );
  assert.equal(kept, 1000);
});

test('the budget alert reads budgets as the card does: a pending row keeps a carry unknown, and needs no exchange rate', () => {
  const day = '2026-10-20';
  const saved = {
    currency: 'EUR',
    limits: { Groceries: '100' },
    rollovers: { Groceries: { rollover: true, rolloverFrom: '2026-08' } },
  };
  const rows = [
    row('aug', '2026-08-04', '90.00'),
    row('sep', '2026-09-04', '90.00'),
    row('wait', '2026-09-30', '20.00', { pending: true }),
    row('oct', '2026-10-04', '150.00'),
  ];
  const store = transactions => ({
    cache: { get: key => (key === 'budgets' ? saved : null) },
    accounts: () => ({ accounts: [account, { ...account, id: 'away', currency: 'SEK', fx: undefined }] }),
    transactions: { all: () => transactions },
    sources: { list: () => [] },
  });
  const coverage = new Map([['cash', [{ from: '2026-08-01', to: day }]]]);
  const budgets = transactions => ({
    status: options =>
      budgetStatus(options.transactions ?? transactions, [account], saved, { ...options, today: day, coverage }),
  });
  const read = transactions =>
    alertInputs(store(transactions), {
      budgets: budgets(transactions),
      recurring: { current: () => ({ items: [] }) },
      limits: { list: () => ({ limits: [] }) },
      analytics: { fundingHistory: () => null },
      sources: { dailyPrices: () => [] },
    })({ today: day, enabled: { budget: true }, billDays: 7 }).budgets;
  const card = budgets(rows).status({ month: '2026-10', currency: 'EUR' }).items[0];
  const alert = read(rows).items[0];
  assert.deepEqual([alert.spent, alert.carry, alert.state], [card.spent, card.carry, card.state]);
  assert.deepEqual([alert.carry, alert.state], [null, 'unknown']);
  // A pending row on an account without an exchange rate counts nowhere, so it can't make the budget unknown.
  const away = row('away', '2026-10-05', '10.00', { accountId: 'away', pending: true });
  assert.notEqual(read([...rows.filter(t => !t.pending), away]), null);
});

test('a month with only pending rows has nothing saved to show beside its net worth', async () => {
  const cash = { ...account, institution: 'Synthetic Bank', asOf: `${lastMonth}-01`, fxDate: `${lastMonth}-01` };
  const settledRows = [shiftMonth(thisMonth, -2), lastMonth].map(m => row(`s-${m}`, `${m}-05`, '25.00'));
  const hidden = { ...cash, id: 'hidden', name: 'Old account', status: 'hidden' };
  const { call, close } = await server([row('w', today, '30.00', { pending: true })], {
    version: 1,
    demo: false,
    accounts: [cash, hidden],
    // A booked row on a hidden account counts nowhere, so it can't make the month's savings known.
    transactions: [...settledRows, row('h', today, '15.00', { accountId: 'hidden' })],
  });
  try {
    const { rows } = await call('reports/months', { currency: 'EUR' });
    assert.deepEqual(rows.map(m => [m.month, m.saved]).slice(-2), [
      [lastMonth, -25],
      [thisMonth, null],
    ]);
  } finally {
    await close();
  }
});

test('a budget card and its alert read the same days and the same shares, scheduled alerts too', async () => {
  // A booked row dated later in the month counts for its month, on the card as in the alert.
  const rows = [row('now', '2026-10-10', '90.00'), row('later', '2026-10-25', '40.00')];
  const card = budgetStatus(
    rows,
    [account],
    { currency: 'EUR', limits: { Groceries: '100' } },
    {
      month: '2026-10',
      currency: 'EUR',
      today: '2026-10-20',
    },
  );
  assert.deepEqual([card.items[0].spent, card.items[0].state], [130, 'over']);
  // The household owns 60% of the account: its cards and its scheduled alerts both count 60.
  await withStore(store => {
    const joint = { ...account, institution: 'Synthetic Bank', owners: { admin: 60 }, asOf: today, fxDate: today };
    store.save({
      version: 1,
      demo: false,
      accounts: [joint],
      transactions: [row('shop', today, '100.00')],
    });
    store.cache.put('budgets', { currency: 'EUR', limits: { Groceries: '80' } });
    const budgets = createBudgets(store);
    const alerts = createAlerts(store, {
      inputs: alertInputs(store, {
        budgets,
        recurring: { current: () => ({ items: [] }) },
        limits: { list: () => ({ limits: [] }) },
        analytics: { fundingHistory: () => null },
        sources: { dailyPrices: () => [] },
      }),
    });
    const scheduled = householdAlerts(alerts).list({ enabled: { budget: true } });
    assert.equal(scheduled.items.filter(alert => alert.kind === 'budget').length, 0, 'household: 60 of 80');
    assert.equal(alerts.list({ enabled: { budget: true } }).items.filter(a => a.kind === 'budget').length, 1);
  });
});

test('a pending refund shows as less pending, signed, never clamped', () => {
  const joint = { ...account, share: 30 };
  const rows = [
    row('meal', '2026-10-02', '100.00'),
    row('back', '2026-10-05', '40.00', { kind: 'Income', refundOf: 'meal', pending: true }),
  ];
  const month = metrics({ accounts: [joint], transactions: rows }, '2026-10', { currency: 'EUR' });
  assert.deepEqual([month.spending, month.pending.spending], [30, -12]);
  const pace = monthPace({ today: '2026-10-20', spentSoFar: 30, pending: -12, usualMonthly: 30, bills: [] });
  assert.equal(pace.pending, -12);
});

test('the transaction CSV says which rows are booked and which pending, on every part of a split', () => {
  const lines = transactionsCsv(
    [
      row('booked', '2026-10-02', '10.00'),
      row('split', '2026-10-03', '10.00', {
        pending: true,
        splits: [
          { category: 'Groceries', amount: '6.00' },
          { category: 'Health', amount: '4.00' },
        ],
      }),
    ],
    [account],
  ).split('\n');
  const status = lines[0].split(',').indexOf('status');
  assert.deepEqual(
    lines.slice(1).map(line => line.split(',')[status]),
    ['pending', 'pending', 'booked'],
  );
});

test('the API, MCP and a custom report carry pending beside their figures, unknown without a rate', async () => {
  const rows = [
    row('a', '2026-10-02', '100.00'),
    row('b', '2026-10-03', '40.00', { pending: true }),
    row('c', '2026-10-04', '9.00', { pending: true, category: 'Health' }),
  ];
  const report = buildReport(rows, [account], { from: '2026-10-01', to: '2026-10-31', currency: 'EUR' });
  assert.deepEqual([report.total, report.pending], [100, 49]);
  const dollars = { ...account, id: 'usd', currency: 'USD', fx: undefined };
  const unknown = buildReport(
    [...rows, row('d', '2026-10-05', '5.00', { accountId: 'usd', pending: true })],
    [account, dollars],
    { from: '2026-10-01', to: '2026-10-31', currency: 'EUR', rates: { EUR: 1 } },
  );
  assert.deepEqual([unknown.total, unknown.pending], [100, null]);

  const cash = { ...account, institution: 'Synthetic Bank', asOf: today, fxDate: today };
  const { store, call, close } = await server([], {
    version: 1,
    demo: false,
    accounts: [cash],
    transactions: [
      row('a', today, '100.00'),
      row('b', today, '40.00', { pending: true }),
      row('c', today, '9.00', { pending: true, category: 'Health' }),
    ],
  });
  try {
    await call('budgets/save', { currency: 'EUR', limits: { Groceries: '450' } });
    const tools = createReadTools(store);
    const spending = tools.call('spending', { currency: 'EUR' });
    assert.deepEqual(spending.categories, [{ category: 'Groceries', amount: '100.00', currency: 'EUR' }]);
    assert.deepEqual(spending.pending, [
      { category: 'Groceries', amount: '40.00', currency: 'EUR' },
      { category: 'Health', amount: '9.00', currency: 'EUR' },
    ]);
    const budgets = tools.call('budgets', { currency: 'EUR' });
    assert.deepEqual(
      budgets.items.map(item => [item.category, item.spent, item.pending]),
      [['Groceries', '100.00', '40.00']],
    );
  } finally {
    await close();
  }
});

test('a pending charge does not make a savings account look spent from', async () => {
  const cash = { ...account, institution: 'Synthetic Bank', asOf: today, fxDate: today };
  const savings = { ...cash, id: 'savings', name: 'Savings' };
  // The shared fixture's goal saves in `cash`; `savings` is the one left to suggest.
  const { call, close } = await server([row('w', today, '20.00', { accountId: 'savings', pending: true })], {
    version: 1,
    demo: false,
    accounts: [cash, savings],
    transactions: [],
  });
  try {
    const likely = await call('goals/likely', { currency: 'EUR' });
    assert.deepEqual(likely.accountIds, ['savings']);
  } finally {
    await close();
  }
});

test('the month pace projects booked spending and the bills still due; pending is only beside it', () => {
  const power = month => row(`r-${month}`, `${month}-25`, '100.00', { description: 'Synthetic power' });
  const rows = [
    ...['2026-07', '2026-08', '2026-09'].map(power),
    row('due', '2026-10-24', '100.00', { description: 'Synthetic power', pending: true }),
    row('shop', '2026-10-19', '30.00', { pending: true }),
  ];
  const { items } = recurringPayments(rows, [account], { currency: 'EUR', today: '2026-10-24' });
  const month = metrics({ accounts: [account], transactions: rows }, '2026-10', { currency: 'EUR' });
  const pace = monthPace({
    today: '2026-10-24',
    spentSoFar: month.spending,
    pending: month.pending.spending,
    usualMonthly: 100,
    bills: items,
  });
  // The bill paid but still pending is due and in the note: shown twice, summed nowhere.
  assert.deepEqual([pace.spentSoFar, pace.billsLeft, pace.pending], [0, 100, 130]);
  assert.equal(pace.projected, pace.spentSoFar + pace.billsLeft + pace.dayToDay);
  const without = monthPace({ today: '2026-10-24', spentSoFar: 0, usualMonthly: 100, bills: items });
  assert.equal(pace.projected, without.projected, 'pending is never added to the projection');
});

test('a budget card in another currency says over, near or within as its alert does, in the budget currency', () => {
  const rows = ['3.33', '3.33', '3.34'].map((amount, i) => row(`s${i}`, `2026-10-0${i + 2}`, amount));
  const saved = { currency: 'EUR', limits: { Groceries: '10.00' } };
  const options = { month: '2026-10', today: '2026-10-20', rates: { EUR: 1, USD: 1.5 } };
  const card = budgetStatus(rows, [account], saved, { ...options, currency: 'USD' }).items[0];
  const alert = budgetStatus(rows, [account], saved, { ...options, currency: 'EUR' }).items[0];
  assert.deepEqual([card.state, alert.state], ['near', 'near']);
});

test('a split converts once and shares the rounding out, pending and booked alike', () => {
  assert.deepEqual(shareOut(9n, [{ amount: '0.03' }, { amount: '0.03' }], 2), [5n, 4n]);
  const split = extra =>
    row('split', '2026-10-05', '0.06', {
      splits: [
        { category: 'Groceries', amount: '0.03' },
        { category: 'Health', amount: '0.03' },
      ],
      ...extra,
    });
  const options = { currency: 'USD', rates: { EUR: 1, USD: 1.5 } };
  const booked = metrics({ accounts: [account], transactions: [split()] }, '2026-10', options);
  assert.equal(booked.spending, 0.09);
  assert.equal(Math.round(booked.categories.reduce((sum, c) => sum + c.value, 0) * 100), 9);
  const waiting = [split({ pending: true })];
  assert.equal(metrics({ accounts: [account], transactions: waiting }, '2026-10', options).pending.spending, 0.09);
  const report = buildReport(waiting, [account], { from: '2026-10-01', to: '2026-10-31', ...options });
  assert.equal(report.pending, 0.09);
  const flexible = budgetStatus(
    waiting,
    [account],
    { currency: 'EUR', model: 'flexible', flexible: '100' },
    {
      month: '2026-10',
      today: '2026-10-20',
      ...options,
    },
  );
  assert.equal(Math.round(flexible.items[0].pending * 100), 9);
});

test('a bank’s booked balance is kept, so a pending hold on the available one never reads as a loss', () => {
  const balances = [
    { balance_type: 'ITAV', balance_amount: { amount: '950.00', currency: 'EUR' } },
    { balance_type: 'CLBD', balance_amount: { amount: '1000.00', currency: 'EUR' } },
  ];
  assert.equal(pickBalance(balances).balance_type, 'CLBD');
  assert.equal(pickBalance([balances[0]]).balance_type, 'ITAV', 'available only when nothing booked is sent');
  assert.deepEqual(['CLBD', 'ITAV', 'XPCD'].map(balanceBasis), ['booked', 'available', 'other']);
  const expected = { balance_type: 'XPCD', balance_amount: { amount: '940.00', currency: 'EUR' } };
  const opening = { balance_type: 'OPBD', balance_amount: { amount: '1000.00', currency: 'EUR' } };
  assert.equal(
    pickBalance([expected, opening]).balance_type,
    'OPBD',
    'expected counts pending: after every booked one',
  );
});

test('a month’s pending spending without an exchange rate stays unknown in its pace', () => {
  const base = { today: '2026-10-15', spentSoFar: 100, usualMonthly: 300, bills: [] };
  assert.equal(monthPace({ ...base, pending: null }).pending, null);
  assert.equal(monthPace({ ...base, pending: undefined }).pending, 0, 'no pending reported counts as none');
});

test('importing an Olvos CSV again leaves its pending rows out', () => {
  const csv = transactionsCsv(
    [
      row('booked', '2026-10-02', '10.00'),
      row('waiting', '2026-10-03', '7.00', { description: 'Corner', pending: true }),
    ],
    [{ ...account, institution: 'Synthetic Bank' }],
  );
  const file = readFile('list.csv', csv);
  assert.deepEqual(
    file.read(file.mapping).map(r => r.description),
    ['Synthetic shop'],
  );
});

test('money flow, the year in review and the monthly review carry pending beside their figures', async () => {
  const rows = [
    row('a', '2026-10-02', '100.00'),
    row('b', '2026-10-03', '40.00', { pending: true }),
    row('c', '2026-10-04', '25.00', { kind: 'Income', category: 'Salary', pending: true }),
    row('d', '2025-12-04', '5.00', { pending: true }),
  ];
  const range = { from: '2026-10-01', to: '2026-10-31', currency: 'EUR' };
  assert.deepEqual(moneyFlow(rows, [account], range).pending, { income: 25, spending: 40 });
  const year = yearInReview(rows, [account], { year: 2026, currency: 'EUR', today: '2026-10-20' });
  assert.deepEqual([year.spending, year.pending], [100, { income: 25, spending: 40 }]);
  const cash = { ...account, institution: 'Synthetic Bank', asOf: today, fxDate: today };
  const { call, close } = await server([], {
    version: 1,
    demo: false,
    accounts: [cash],
    transactions: [row('a', today, '100.00'), row('b', today, '40.00', { pending: true })],
  });
  try {
    const review = await call('review/month', { month: thisMonth, currency: 'EUR' });
    assert.deepEqual([review.figures.spending, review.pending], [100, { income: 0, spending: 40 }]);
  } finally {
    await close();
  }
});

test('a confirmed bill stays due in its alert while its payment is pending', () => {
  const power = month => row(`r-${month}`, `${month}-25`, '100.00', { description: 'Synthetic power' });
  const transactions = [
    ...['2026-07', '2026-08', '2026-09'].map(power),
    row('wait', '2026-10-24', '100.00', { description: 'Synthetic power', pending: true }),
  ];
  const edits = { edits: { 'cash:synthetic power:2026-07-25': { status: 'confirmed' } }, manual: [] };
  const store = {
    cache: { get: key => (key === 'recurringEdits' ? edits : key === 'budgets' ? { currency: 'EUR' } : null) },
    accounts: () => ({ accounts: [account] }),
    transactions: { all: () => transactions },
    sources: { list: () => [] },
  };
  const { bills } = alertInputs(store, {
    budgets: { status: () => null },
    recurring: createRecurring(store),
    limits: { list: () => ({ limits: [] }) },
    analytics: { fundingHistory: () => null },
    sources: { dailyPrices: () => [] },
  })({ today: '2026-10-24', enabled: { bill: true }, billDays: 7 });
  assert.deepEqual(
    bills.map(bill => bill.date),
    ['2026-10-25'],
  );
});

test('the month pace keeps a bill due from its date until a booked payment for it, a pending one included', () => {
  const power = month => row(`r-${month}`, `${month}-25`, '100.00', { description: 'Synthetic power' });
  const rows = [
    ...['2026-07', '2026-08', '2026-09'].map(power),
    row('due', '2026-10-25', '100.00', { description: 'Synthetic power', pending: true }),
  ];
  for (const today of ['2026-10-25', '2026-10-26']) {
    const { items } = recurringPayments(rows, [account], { currency: 'EUR', today });
    const pace = monthPace({ today, spentSoFar: 0, usualMonthly: 100, bills: items });
    assert.equal(pace.billsLeft, 100, today);
  }
  // Booked on its date, it is spent and no longer due.
  const booked = [...rows.slice(0, 3), power('2026-10')];
  const { items } = recurringPayments(booked, [account], { currency: 'EUR', today: '2026-10-26' });
  assert.equal(monthPace({ today: '2026-10-26', spentSoFar: 100, usualMonthly: 100, bills: items }).billsLeft, 0);
  // Weekly: booked through 4 October, so the 11th, 18th and 25th are all still due on the 20th.
  const weekly = ['2026-09-13', '2026-09-20', '2026-09-27', '2026-10-04'].map((date, i) =>
    row(`w${i}`, date, '10.00', { description: 'Synthetic paper' }),
  );
  const paper = recurringPayments(weekly, [account], { currency: 'EUR', today: '2026-10-20' }).items[0];
  assert.deepEqual(billDates(paper, '2026-10-20', '2026-10-31'), ['2026-10-11', '2026-10-18', '2026-10-25']);
});

test('a budget is decided in its own currency from what is known; a missing rate leaves it unknown, never within', () => {
  const dollars = { ...account, id: 'usd', currency: 'USD', fx: '1' };
  const saved = { currency: 'GBP', limits: { Groceries: '100.00' } };
  const options = { month: '2026-10', currency: 'EUR', today: '2026-10-20', rates: { EUR: 1, GBP: 1 } };
  const accounts = [account, dollars];
  const unknown = budgetStatus([row('d', '2026-10-02', '120.00', { accountId: 'usd' })], accounts, saved, options);
  assert.deepEqual([unknown.items[0].spent, unknown.items[0].state], [120, 'unknown']);
  // Known spending already over the limit is over, whatever the missing rate would add.
  const over = budgetStatus(
    [row('e', '2026-10-01', '150.00'), row('d', '2026-10-02', '120.00', { accountId: 'usd' })],
    accounts,
    saved,
    options,
  );
  assert.equal(over.items[0].state, 'over');
});

test('net worth growth is unknown in the month an account’s balance basis changes', async () => {
  const cash = { ...account, institution: 'Synthetic Bank', asOf: today, fxDate: today, balanceBasis: 'booked' };
  const [two, one] = [shiftMonth(thisMonth, -2), lastMonth];
  const { store, call, close } = await server([], {
    version: 1,
    demo: false,
    accounts: [cash],
    transactions: [
      row('in', `${one}-05`, '100.00', { kind: 'Income', category: 'Salary' }),
      row('out', `${one}-06`, '100.00'),
      row('in2', `${two}-05`, '100.00', { kind: 'Income', category: 'Salary' }),
      row('out2', `${two}-06`, '100.00'),
    ],
  });
  const snapshot = (month, amount, balanceBasis) => ({
    month,
    date: `${month}-28`,
    accounts: [{ id: 'cash', name: 'Everyday', kind: 'Cash', currency: 'EUR', amount, fx: '1', balanceBasis }],
  });
  try {
    const growthIn = async bases => {
      store.cache.put('snapshots', [snapshot(two, '950.00', bases[0]), snapshot(one, '1000.00', bases[1])]);
      const { rows } = await call('reports/months', { currency: 'EUR' });
      return rows.find(r => r.month === one).growth;
    };
    assert.equal(await growthIn(['available', 'booked']), null, 'a hold released by the basis is no gain');
    assert.equal(await growthIn(['booked', 'booked']), 50);
    // This month's own record keeps what its balance counted.
    const kept = store.cache.get('snapshots').find(entry => entry.month === thisMonth);
    assert.equal(kept.accounts[0].balanceBasis, 'booked');
  } finally {
    await close();
  }
});

test('a monthly review closed before only booked payments counted says so when its figures moved', async () => {
  const records = [
    {
      month: '2026-09',
      closedAt: '2026-10-01T09:00:00.000Z',
      note: '',
      currency: 'EUR',
      figures: { income: 0, spending: 140, saved: -140, count: 2 },
      digest: monthDigest([]),
    },
  ];
  const review = createMonthReview(
    { cache: { get: () => records, put: (_key, value) => records.splice(0, records.length, ...value) } },
    {
      month: () => ({ figures: { income: 0, spending: 100, saved: -100, count: 1 }, uncategorized: 0, rows: [] }),
      health: () => ({ issues: [] }),
      now: () => new Date('2026-10-20T12:00:00.000Z'),
    },
  );
  const old = await review.get({ month: '2026-09', currency: 'EUR' });
  assert.equal(old.changed.oldRule, true);
  const closed = await review.close({ month: '2026-09', currency: 'EUR' });
  assert.equal(closed.changed, null);
  assert.equal(records[0].rule, 'settled');
});

test('a bill on a joint account is counted at the share once, on its card, in its alert and in the read tools', async () => {
  const power = back => {
    const date = addDays(today, -back);
    return row(`p-${back}`, date, '100.00', { description: 'Synthetic power', counterparty: 'Synthetic power' });
  };
  await withStore(store => {
    const joint = {
      ...account,
      institution: 'Synthetic Bank',
      owners: { admin: 50 },
      asOf: today,
      fxDate: today,
    };
    store.save({ version: 1, demo: false, accounts: [joint], transactions: [85, 55, 25].map(power) });
    asViewer({ id: 'admin', role: 'admin', mode: 'mine' }, () => {
      const recurring = createRecurring(store);
      const { accounts } = store.accounts();
      assert.equal(accounts[0].share, 50);
      const options = { accounts, currency: 'EUR', today };
      const found = recurring.current({ transactions: store.transactions.all(), ...options });
      assert.equal(found.upcoming.items[0].value, 50, 'the card');
      recurring.edit({ id: found.items[0].id, status: 'confirmed' });
      const { bills } = alertInputs(store, {
        budgets: { status: () => null },
        recurring,
        limits: { list: () => ({ limits: [] }) },
        analytics: { fundingHistory: () => null },
        sources: { dailyPrices: () => [] },
      })({ today, enabled: { bill: true }, billDays: 30 });
      assert.equal(bills[0].value, 50, 'the alert');
      const tool = createReadTools(store).call('upcoming_bills', { currency: 'EUR' });
      assert.deepEqual([tool.items[0].reportingValue, tool.items[0].amount], ['50.00', '50.00'], 'the read tool');
    });
  });
});
