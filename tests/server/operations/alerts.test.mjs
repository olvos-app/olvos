// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Synthetic alert rules, expiring responses, API validation and backup compatibility.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { budgetStatus } from '../../../server/cashflow/budgets.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { heldListing } from '../../../server/markets/markets.mjs';
import {
  alertInputs,
  ALERTS_KEY,
  alertWanted,
  createAlerts,
  followedListings,
  heldItems,
  newsWanted,
  resolveHeld,
} from '../../../server/operations/alerts.mjs';
import { createSignalWatch, SIGNALS_KEY } from '../../../server/operations/signalwatch.mjs';
import { wording } from '../../../server/operations/wording.mjs';
import { createBackups } from '../../../server/storage/backup.mjs';
import { fullExport } from '../../../server/storage/export.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { ALERT_DEFAULTS, currentAlerts as alertsOf } from '../../../shared/app/alerts.mjs';
import { alertText } from '../../../shared/app/alerttext.mjs';
import { addDays, localDate } from '../../../shared/core/period.mjs';
import { contributionLimit } from '../../../shared/investments/limits.mjs';
import alertWords from '../../../src/i18n/en/alerts.json' with { type: 'json' };
import { localClient } from '../../lib/http.mjs';

// Every alert made here is also worded from the catalogues and must match its own English.
const english = wording('en', 'alerts');
const currentAlerts = input => {
  const items = alertsOf(input);
  for (const alert of items) {
    assert.ok(alert.key, `${alert.id} has a key`);
    assert.deepEqual(alertText(alert, english), {
      title: alert.title,
      detail: alert.detail,
      notification: alert.notificationDetail,
      action: alert.action.label,
    });
  }
  return items;
};

const today = '2026-11-05';
const enabled = Object.fromEntries(Object.keys(ALERT_DEFAULTS).map(kind => [kind, true]));
const calculate = input => currentAlerts({ today, enabled, ...input });
const account = { id: 'cash', currency: 'EUR', kind: 'Cash', fx: '1' };
const expense = (amount, extra = {}) => ({
  id: 'rent',
  accountId: 'cash',
  description: 'Synthetic rent',
  date: '2026-11-02',
  kind: 'Expense',
  category: 'Housing',
  amount,
  ...extra,
});
const budget = (transactions, saved = {}) =>
  budgetStatus(
    transactions,
    [account],
    { currency: 'EUR', limits: { Housing: '850' }, ...saved },
    { month: '2026-11', currency: 'EUR', today },
  );

test('budget alerts use the full monthly limit, never a pace projection or transfers', () => {
  assert.deepEqual(calculate({ budgets: budget([expense('850')]) }), []);
  assert.deepEqual(calculate({ budgets: budget([expense('2000', { kind: 'Transfer' })]) }), []);
  const smallPayments = [expense('0.10'), expense('0.20', { id: 'second' })];
  assert.deepEqual(calculate({ budgets: budget(smallPayments, { limits: { Housing: '0.30' } }) }), []);
  assert.equal(
    calculate({
      budgets: budget([...smallPayments, expense('0.01', { id: 'third' })], { limits: { Housing: '0.30' } }),
    }).length,
    1,
  );
  const alerts = calculate({ budgets: budget([expense('851')]) });
  assert.equal(alerts[0].kind, 'budget');
  assert.equal(alerts[0].id, calculate({ today: '2026-11-20', budgets: budget([expense('900')]) })[0].id);
  assert.notEqual(
    alerts[0].id,
    calculate({ today: '2026-12-01', budgets: { ...budget([expense('851')]), month: '2026-12' } })[0].id,
  );
  assert.deepEqual(calculate({ budgets: { ...budget([expense('851')]), month: '2026-10' } }), []);
  assert.deepEqual(
    calculate({
      budgets: budget([expense('900'), expense('100', { id: 'refund', kind: 'Income', refundOf: 'rent' })]),
    }),
    [],
  );
});

test('rollover, missing coverage and flexible budgets retain the existing budget decisions', () => {
  const saved = { rollovers: { Housing: { rollover: true, rolloverFrom: '2026-10' } } };
  assert.deepEqual(calculate({ budgets: budget([expense('900')], saved) }), [], 'unknown carry is not overspending');
  const status = budgetStatus(
    [expense('900')],
    [account],
    { currency: 'EUR', limits: { Housing: '850' }, ...saved },
    {
      month: '2026-11',
      currency: 'EUR',
      today,
      coverage: new Map([['cash', [{ from: '2026-10-01', to: '2026-10-31' }]]]),
    },
  );
  assert.equal(status.items[0].limit, 1700);
  assert.deepEqual(calculate({ budgets: status }), []);
  const flexible = transactions =>
    budgetStatus(
      transactions,
      [account],
      { currency: 'EUR', model: 'flexible', flexible: '100' },
      { month: '2026-11', currency: 'EUR', today, bills: { ids: new Set(['rent']), monthly: 850 } },
    );
  assert.deepEqual(calculate({ budgets: flexible([expense('850')]) }), [], 'rent is set aside from flexible spending');
  assert.equal(calculate({ budgets: flexible([expense('850'), expense('101', { id: 'shopping' })]) }).length, 1);
});

test('only failed or expired connected sources alert, without provider error bodies', () => {
  const sources = ['ready', 'configured', 'disconnected', 'authorizing', 'error', 'expired'].map(status => ({
    id: status,
    status,
    label: 'Sample source',
    lastError: 'SECRET RESPONSE',
  }));
  const alerts = calculate({ sources });
  assert.equal(alerts.length, 2);
  assert.ok(!JSON.stringify(alerts).includes('SECRET'));
  assert.equal(
    calculate({ sources: [{ id: 'bank', status: 'ready', consentExpiresAt: '2026-11-04T00:00:00Z' }] }).length,
    1,
  );
  assert.equal(
    calculate({ sources: [{ id: 'bank', status: 'disconnected', consentExpiresAt: '2026-11-04T00:00:00Z' }] }).length,
    0,
  );
});

test('bills include confirmed due dates within the window, not guesses, paid dates or overdue bills', () => {
  const bills = ['2026-11-04', today, '2026-11-12', '2026-11-13'].map(date => ({
    id: `bill:${date}`,
    name: 'Sample bill',
    date,
    confirmed: true,
  }));
  assert.equal(calculate({ bills }).length, 2);
  assert.equal(calculate({ bills, billDays: 1 }).length, 1);
  assert.deepEqual(calculate({ bills: [{ ...bills[1], confirmed: false }] }), []);
  assert.deepEqual(calculate({ bills: [{ ...bills[1], paid: true }] }), []);
});

test('price alerts require fresh consecutive adjusted closes and a currently held position', () => {
  const holding = {
    symbol: 'SAMPLE',
    currency: 'EUR',
    quantity: '2',
    name: 'Sample holding',
    prices: [
      { date: '2026-11-04', close: '100', adjClose: '100' },
      { date: today, close: '108', adjClose: '108' },
    ],
  };
  assert.equal(calculate({ holdings: [holding, holding] }).length, 1, 'one alert across accounts');
  for (const quantity of ['0', '-1']) assert.deepEqual(calculate({ holdings: [{ ...holding, quantity }] }), []);
  assert.deepEqual(
    calculate({
      holdings: [
        {
          ...holding,
          prices: [
            { date: '2026-11-04', close: '200', adjClose: '100' },
            { date: today, close: '100', adjClose: '100' },
          ],
        },
      ],
    }),
    [],
    'a split is not a fall',
  );
  assert.deepEqual(
    calculate({
      holdings: [
        {
          ...holding,
          prices: [
            { date: '2026-10-01', adjClose: '100' },
            { date: '2026-10-02', adjClose: '150' },
          ],
        },
      ],
    }),
    [],
  );
  assert.deepEqual(
    calculate({
      holdings: [
        {
          ...holding,
          prices: [
            { date: '2026-11-02', adjClose: '100' },
            { date: today, adjClose: '150' },
          ],
        },
      ],
    }),
    [],
    'missing daily prices',
  );
  assert.deepEqual(
    calculate({
      holdings: [
        {
          ...holding,
          prices: [
            { date: '2026-11-04', close: '100' },
            { date: today, close: '150' },
          ],
        },
      ],
    }),
    [],
    'unadjusted is unknown',
  );
  assert.equal(
    calculate({ holdings: [{ ...holding, prices: [holding.prices[0], { date: today, adjClose: '92' }] }] })[0].kind,
    'price',
  );
});

test('contribution alerts require known covered room and follow the configured tax year', () => {
  const limit = {
    id: 'allowance',
    name: 'Sample allowance',
    yearStart: '04-06',
    amount: '1000',
    currency: 'EUR',
    accountIds: ['cash'],
  };
  const status = contributionLimit(
    limit,
    [{ accountId: 'cash', date: today, kind: 'Deposit', currency: 'EUR', amount: '900' }],
    {
      now: today,
    },
  );
  const alerts = calculate({ limits: [{ ...limit, ...status }] });
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].expiresOn, '2027-04-05');
  // Nearly used and used up each say their own share of the allowance.
  assert.match(alerts[0].detail, /^At least 90% of a yearly allowance/);
  const [used] = calculate({ limits: [{ ...limit, ...status, percent: 100, remaining: '0.00' }] });
  assert.match(used.detail, /^The whole yearly allowance is used/);
  assert.deepEqual(calculate({ limits: [{ ...limit, ...status, percent: null, remaining: null }] }), []);
  assert.deepEqual(calculate({ limits: [{ ...limit, ...status, percent: 89.99 }] }), []);
  assert.deepEqual(calculate({ limits: [{ ...limit, ...status, yearTo: '2026-11-04' }] }), []);
});

test('per-kind switches are respected and optional notices are quiet by default', () => {
  assert.equal(ALERT_DEFAULTS.bill, false);
  assert.equal(ALERT_DEFAULTS.price, false);
  assert.deepEqual(calculate({ enabled: { ...enabled, budget: false }, budgets: budget([expense('900')]) }), []);
});

test('dismissals expire with their period and snoozes reappear tomorrow without repeating ids', () => {
  let date = today;
  const cache = new Map();
  const store = { cache: { get: key => cache.get(key), put: (key, value) => cache.set(key, value) } };
  const service = createAlerts(store, {
    today: () => date,
    inputs: () => ({ sources: [{ id: 'example', label: 'Example', status: 'error' }] }),
  });
  const first = service.list().items[0];
  service.respond({ id: first.id, mode: 'snooze', days: 1 });
  assert.deepEqual(service.list().items, []);
  date = '2026-11-06';
  assert.equal(service.list().items[0].id, first.id);
  service.respond({ id: first.id, mode: 'dismiss' });
  date = '2026-11-30';
  assert.deepEqual(service.list().items, []);
  date = '2026-12-01';
  assert.notEqual(service.list().items[0].id, first.id);
  assert.deepEqual(cache.get(ALERTS_KEY).responses, []);
  service.save({ enabled: { source: false } });
  assert.deepEqual(service.list().items, []);
});

test('input adapter uses settled transactions, cached prices and only confirmed active bills', () => {
  const transactions = [expense('851'), expense('1000', { pending: true }), expense('1000', { date: '2026-12-01' })];
  let observed;
  const store = {
    cache: { get: key => (key === 'budgets' ? { currency: 'EUR' } : null) },
    accounts: () => ({ accounts: [account] }),
    transactions: { all: () => transactions },
    sources: { list: () => [] },
  };
  const inputs = alertInputs(store, {
    budgets: {
      status: options => {
        observed = options.transactions;
        return budget(options.transactions);
      },
    },
    recurring: {
      current: () => ({
        items: [
          { id: 'confirmed', confirmed: true, active: true, next: today, cadence: 'monthly' },
          { id: 'guess', active: true, next: today, cadence: 'monthly' },
          { id: 'paid', confirmed: true, active: true, next: '2026-12-02', cadence: 'monthly' },
        ],
      }),
    },
    limits: { list: () => ({ limits: [] }) },
    analytics: { fundingHistory: () => ({ positions: [{ symbol: 'SAMPLE', quantity: '1' }] }) },
    sources: {
      dailyPrices: () => [
        { date: '2026-11-04', adjClose: '100' },
        { date: today, adjClose: '108' },
      ],
    },
  });
  const result = inputs({ today, enabled, billDays: 7 });
  // The budget reads what its card reads, and leaves the pending row out of what's spent by the shared rule.
  assert.deepEqual(observed, transactions);
  assert.deepEqual([result.budgets.items[0].spent, result.budgets.items[0].pending], [851, 1000]);
  assert.equal(result.bills.length, 1);
  assert.equal(calculate(result).filter(alert => alert.kind === 'price').length, 1);
  transactions.push(expense('100', { accountId: 'unknown', refundOf: 'rent' }));
  const unknownRefund = inputs({ today, enabled, billDays: 7 });
  assert.equal(unknownRefund.budgets.items[0].state, 'unknown', 'missing refund FX must not inflate spending');
  assert.equal(calculate(unknownRefund).filter(alert => alert.kind === 'budget').length, 0);
});

test('alerts API validates settings and responses; encrypted restore and full export retain them', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'olvos-alerts-'));
  const targetDirectory = await mkdtemp(join(tmpdir(), 'olvos-alerts-restore-'));
  let store = createStore(directory);
  const target = createStore(targetDirectory);
  const fx = {
    latest: async () => {
      throw Error('Alerts must not fetch FX');
    },
  };
  const call = (path, body) => localClient(createHandler(store, null, undefined, fx))(path, body);
  try {
    store.save({
      version: 1,
      demo: false,
      accounts: [
        {
          ...account,
          name: 'Synthetic cash',
          institution: 'Example',
          amount: '1000',
          asOf: localDate(),
          fxDate: localDate(),
        },
      ],
      transactions: [expense('851', { date: localDate() })],
    });
    store.cache.put('budgets', { currency: 'EUR', limits: { Housing: '850' } });
    const initial = await call('alerts');
    assert.equal(initial.status, 200);
    const alert = initial.json.items[0];
    assert.equal(alert.kind, 'budget');
    for (const input of [
      null,
      [],
      { enabled: null },
      { enabled: { bill: 'yes' } },
      { enabled: { bogus: true } },
      { billDays: 0 },
      { billDays: 31 },
      { billDays: 1.5 },
      { responses: [] },
    ]) {
      assert.equal((await call('alerts/settings', input)).status, 400, JSON.stringify(input));
    }
    for (const input of [
      null,
      {},
      { id: 'unknown', mode: 'dismiss' },
      { id: alert.id, mode: 'other' },
      { id: alert.id, mode: 'snooze', days: 0 },
      { id: alert.id, mode: 'snooze', days: 31 },
      { id: alert.id, mode: 'dismiss', days: 1 },
      { id: alert.id, mode: 'dismiss', expiresOn: '2099-01-01' },
    ]) {
      assert.equal((await call('alerts/respond', input)).status, 400, JSON.stringify(input));
    }
    assert.equal((await call('alerts/settings', { enabled: { bill: true }, billDays: 3 })).status, 200);
    assert.equal((await call('alerts/respond', { id: alert.id, mode: 'dismiss' })).status, 200);
    assert.deepEqual((await call('alerts')).json.items, []);
    const settings = store.cache.get(ALERTS_KEY);
    assert.deepEqual(fullExport(store).alerts, settings);
    store.close();
    store = createStore(directory);
    assert.deepEqual((await call('alerts')).json.items, []);
    assert.equal((await call('alerts/settings')).json.billDays, 3);
    const password = 'synthetic-alert-backup-password';
    const backup = await createBackups(store).export({ password, includeCredentials: false });
    const restore = createBackups(target);
    const review = await restore.inspect({ backup, password });
    await restore.restore({ backup, password, ...review });
    assert.deepEqual(target.cache.get(ALERTS_KEY), settings);
    store.cache.put(ALERTS_KEY, { ...settings, responses: [{ id: alert.id, expiresOn: 'not-a-date' }] });
    const unreadable = await restore.inspect({ backup: await createBackups(store).export({ password }), password });
    assert.deepEqual(
      unreadable.summary.unread,
      [{ kind: 'alerts', member: false }],
      'one that breaks the rules is never restored, and stops nothing else',
    );
  } finally {
    store.close();
    target.close();
    await rm(directory, { recursive: true, force: true });
    await rm(targetDirectory, { recursive: true, force: true });
  }
});

test('a news alert is an observation: a week’s scored headlines leaning one way, fresh, once per listing, lean and week', () => {
  const tone = (extra = {}) => ({
    symbol: 'SYN',
    name: 'Synthetic Corp',
    lean: 'negative',
    score: -0.42,
    count: 4,
    date: '2026-11-05',
    ...extra,
  });
  const [alert] = calculate({ tones: [tone()] });
  assert.equal(alert.kind, 'news');
  assert.equal(alert.severity, 'info');
  assert.equal(alert.title, 'News about Synthetic Corp leans negative');
  assert.match(alert.detail, /This week’s 4 scored headlines average −0\.42 on a scale from −1 to 1\./);
  assert.match(alert.detail, /not a forecast, and not financial advice/);
  assert.deepEqual(alert.action, { label: 'View news', route: '#/markets/SYN' });
  // Its dismissal holds to the end of the week it is named for (Sunday), however old the reading gets.
  assert.equal(alert.expiresOn, '2026-11-08');
  // 5 November 2026 is a Thursday: the week began on Monday the 2nd.
  assert.equal(alert.id, 'news:SYN:negative%3A2026-11-02');
  assert.match(calculate({ tones: [tone({ lean: 'positive', score: 0.3 })] })[0].detail, /average \+0\.30/);
  assert.equal(currentAlerts({ today: '2026-11-07', enabled, tones: [tone({ date: '2026-11-07' })] })[0].id, alert.id);
  assert.notEqual(calculate({ tones: [tone({ lean: 'positive', score: 0.3 })] })[0].id, alert.id);
  for (const quiet of [
    tone({ lean: 'mixed', score: 0.05 }),
    tone({ count: 2 }),
    tone({ date: '2026-11-02' }),
    tone({ date: 'recently' }),
    tone({ score: Number.NaN }),
    tone({ symbol: '' }),
    null,
  ]) {
    assert.deepEqual(calculate({ tones: [quiet] }), []);
  }
  assert.deepEqual(currentAlerts({ today, tones: [tone()] }), []);
  assert.equal(ALERT_DEFAULTS.news, false);
});

test('news tones reach alerts only for listings held or watched, found by their market listing, and only while the alert is on', () => {
  const kept = {
    'watchlist-v1': {
      items: [
        { symbol: 'WATCH', name: 'Watched Synthetic' },
        { symbol: 'HELD.DE', name: 'Also watched' },
      ],
    },
    budgets: { currency: 'EUR' },
    // What the listing lookup found for each holding (kept by markets.held): the broker's symbol is not the listing's.
    [heldListing({ symbol: 'HELD', name: 'Held Synthetic', exchange: 'XETR', currency: 'EUR' }).key]: {
      symbol: 'HELD.DE',
      fetchedAt: '2026-11-05T08:00:00.000Z',
    },
    [heldListing({ symbol: 'BTC', name: 'Synthetic coin', currency: 'EUR', crypto: true }).key]: {
      symbol: 'BTC-EUR',
      fetchedAt: '2026-11-05T08:00:00.000Z',
    },
    [heldListing({ symbol: 'FUND', name: 'A fund with no listing', currency: 'EUR' }).key]: {
      symbol: null,
      fetchedAt: '2026-11-05T08:00:00.000Z',
    },
  };
  const store = {
    cache: { get: key => kept[key] ?? null },
    accounts: () => ({ accounts: [account] }),
    transactions: { all: () => [] },
    sources: { list: () => [] },
  };
  const analytics = {
    fundingHistory: () => ({
      positions: [
        { symbol: 'HELD', name: 'Held Synthetic', quantity: '2', exchange: 'XETR', currency: 'EUR' },
        { symbol: 'BTC', name: 'Synthetic coin', quantity: '0.5', assetClass: 'Crypto' },
        { symbol: 'FUND', name: 'A fund with no listing', quantity: '3' },
        { symbol: 'NEW', name: 'Not looked up yet', quantity: '1' },
        { symbol: 'SOLD', name: 'Sold Synthetic', quantity: '0' },
      ],
    }),
  };
  assert.deepEqual(
    heldItems(store, analytics, today).map(item => [item.symbol, item.exchange, item.currency, item.crypto]),
    [
      ['HELD', 'XETR', 'EUR', false],
      ['BTC', null, 'EUR', true],
      ['FUND', null, 'EUR', false],
      ['NEW', null, 'EUR', false],
    ],
  );
  assert.deepEqual(followedListings(store, analytics, today), [
    { symbol: 'HELD.DE', name: 'Held Synthetic' },
    { symbol: 'BTC-EUR', name: 'Synthetic coin' },
    { symbol: 'WATCH', name: 'Watched Synthetic' },
  ]);
  const tone = symbol => ({ symbol, lean: 'negative', score: -0.4, count: 3, date: today });
  let asked = 0;
  const inputs = alertInputs(store, {
    budgets: { status: () => null },
    recurring: { current: () => ({ items: [] }) },
    limits: { list: () => ({ limits: [] }) },
    analytics,
    sources: {},
    tones: () => {
      asked++;
      // A tone kept under a broker's bare symbol, or for something not followed, reaches nobody.
      return [tone('HELD.DE'), tone('BTC-EUR'), tone('WATCH'), tone('HELD'), tone('BTC'), tone('STRANGER')];
    },
  });
  const quiet = Object.fromEntries(Object.keys(ALERT_DEFAULTS).map(kind => [kind, false]));
  assert.deepEqual(inputs({ today, enabled: quiet, billDays: 7 }).tones, []);
  assert.equal(asked, 0);
  const tones = inputs({ today, enabled: { ...quiet, news: true }, billDays: 7 }).tones;
  assert.deepEqual(
    tones.map(t => [t.symbol, t.name]),
    [
      ['HELD.DE', 'Held Synthetic'],
      ['BTC-EUR', 'Synthetic coin'],
      ['WATCH', 'Watched Synthetic'],
    ],
  );
  assert.deepEqual(
    currentAlerts({ today, enabled, tones })
      .map(alert => alert.action.route)
      .sort(),
    ['#/markets/BTC-EUR', '#/markets/HELD.DE', '#/markets/WATCH'],
  );
});

test('news is read in the background when its alert is on in the app or for notifications alone; every holding is looked up', async () => {
  const off = { enabled: { ...ALERT_DEFAULTS } };
  assert.equal(newsWanted(off, { enabled: false, kinds: {} }), false);
  assert.equal(newsWanted({ enabled: { ...ALERT_DEFAULTS, news: true } }, { enabled: false, kinds: {} }), true);
  assert.equal(newsWanted(off, { enabled: true, kinds: { news: true } }), true);
  assert.equal(newsWanted(off, { enabled: false, kinds: { news: true } }), false);
  assert.equal(newsWanted(off, { enabled: true, kinds: { news: false } }), false);
  assert.equal(newsWanted(off, { enabled: true, kinds: {} }), false);
  assert.equal(newsWanted(undefined, undefined), false);
  // A portfolio larger than one lookup takes is looked up in turns, nothing left out.
  const calls = [];
  const items = Array.from({ length: 95 }, (_, i) => ({ symbol: `S${i}` }));
  await resolveHeld(async input => void calls.push(input.items.map(item => item.symbol)), items);
  assert.deepEqual(
    calls.map(call => call.length),
    [40, 40, 15],
  );
  assert.deepEqual(
    calls.flat(),
    items.map(item => item.symbol),
  );
  // The same broker symbol on two exchanges is two listings: each gets a turn of its own.
  const twins = [];
  await resolveHeld(
    async input => void twins.push(input.items.map(item => `${item.symbol}:${item.exchange ?? ''}:${item.currency}`)),
    [
      { symbol: 'SAP', exchange: null, currency: 'USD' },
      { symbol: 'sap', exchange: 'XETR', currency: 'EUR' },
      { symbol: 'OTHER', exchange: null, currency: 'EUR' },
    ],
  );
  assert.deepEqual(twins, [['SAP::USD', 'OTHER::EUR'], ['sap:XETR:EUR']]);
  // A workspace replaced between turns ends the lookups: nothing more is asked.
  let turns = 0;
  await resolveHeld(
    async () => void turns++,
    items,
    () => turns < 1,
  );
  assert.equal(turns, 1);
});

test('a signals alert: a settled crossing of the 200-day average, or a further tenth off the year’s high, just happened', () => {
  const enough = { cases: 5, after: 'quarter', enough: true, higher: 4, average: 7.2 };
  const few = { cases: 1, after: 'quarter', enough: false };
  const signal = (extra = {}) => ({
    symbol: 'SYN',
    name: 'Synthetic Corp',
    asOf: '2026-11-04',
    trend: { side: 'below', since: '2026-11-03', settled: true, record: enough },
    fall: { depth: 20, reached: '2026-11-04', record: few },
    ...extra,
  });
  const found = calculate({ signals: [signal()] });
  assert.equal(found.length, 2);
  const crossed = found.find(alert => alert.title.includes('crossed'));
  assert.equal(crossed.kind, 'signal');
  assert.equal(crossed.severity, 'info');
  assert.equal(crossed.title, 'Synthetic Corp crossed below its 200-day average');
  assert.match(
    crossed.detail,
    /on 2026-11-03\. The last 5 times this happened, the price was higher three months later in 4 of them\./,
  );
  assert.match(crossed.detail, /not a forecast, and not financial advice\.$/);
  assert.deepEqual(crossed.action, { label: 'View signals', route: '#/markets/SYN' });
  assert.equal(crossed.id, 'signal:SYN:trend%3Abelow%3A2026-11-03');
  assert.equal(crossed.expiresOn, '2026-11-17');
  const fell = found.find(alert => alert.title.includes('below its year’s high'));
  assert.equal(fell.title, 'Synthetic Corp is 20% below its year’s high');
  assert.match(fell.detail, /on 2026-11-04\. Too few earlier times on record to say what followed\./);
  assert.equal(fell.id, 'signal:SYN:fall%3A20%3A2026-11-04');
  assert.equal(
    currentAlerts({ today: '2026-11-06', enabled, signals: [signal({ asOf: '2026-11-05' })] }).find(a =>
      a.title.includes('crossed'),
    ).id,
    crossed.id,
  );
  assert.notEqual(
    calculate({ signals: [signal({ fall: { depth: 30, reached: '2026-11-05', record: few } })] })[1].id,
    fell.id,
  );
  for (const quiet of [
    signal({ trend: { side: 'below', since: '2026-11-03', settled: false, record: few }, fall: null }),
    signal({
      trend: { side: 'below', since: '2026-10-20', settled: true, record: few },
      fall: { depth: 20, reached: '2026-10-01', record: few },
    }),
    signal({ trend: { side: 'below', since: '2026-11-09', settled: true, record: few }, fall: null }),
    signal({ asOf: '2026-10-30' }),
    signal({ trend: null, fall: null }),
    signal({
      trend: { side: 'sideways', since: '2026-11-03', settled: true },
      fall: { depth: 5, reached: '2026-11-04' },
    }),
    signal({ symbol: '' }),
    signal({ asOf: 'recently' }),
    null,
  ]) {
    assert.deepEqual(calculate({ signals: [quiet] }), []);
  }
  assert.deepEqual(currentAlerts({ today, signals: [signal()] }), []);
  assert.equal(ALERT_DEFAULTS.signal, false);
});

test('kept signals reach alerts only for listings held or watched, and are worked out in the background while wanted', async () => {
  const off = { enabled: { ...ALERT_DEFAULTS } };
  assert.equal(alertWanted('signal', off, { enabled: true, kinds: {} }), false);
  assert.equal(
    alertWanted('signal', { enabled: { ...ALERT_DEFAULTS, signal: true } }, { enabled: false, kinds: {} }),
    true,
  );
  assert.equal(alertWanted('signal', off, { enabled: true, kinds: { signal: true } }), true);
  assert.equal(alertWanted('signal', off, { enabled: true, kinds: { news: true } }), false);
  let generation = 0;
  const cache = new Map();
  const store = {
    cache: { get: key => cache.get(key) ?? null, put: (key, value) => cache.set(key, value) },
    generation: () => generation,
  };
  let clock = Date.parse('2026-11-05T09:00:00Z');
  let on = true;
  const watch = createSignalWatch(store, { now: () => new Date(clock), enabled: () => on });
  // Five hundred daily closes up to 5 November: a steady rise from 100 to 148.9, then 115 for the last ten days. That
  // is a settled crossing below the 200-day average on 27 October, and a fall of a fifth from the year's high that day.
  const points = Array.from({ length: 500 }, (_, i) => ({
    date: addDays('2026-11-05', i - 499),
    close: i < 490 ? 100 + i * 0.1 : 115,
  }));
  // The session of 5 November had ended when these prices were read.
  const session = { day: '2026-11-05', ends: '2026-11-05T08:00:00.000Z' };
  const fetchedAt = '2026-11-05T08:30:00.000Z';
  const asked = [];
  const chart = async ({ symbol, range }) => {
    asked.push([symbol, range]);
    if (symbol === 'BOND') throw Error('No prices for this asset.');
    if (symbol === 'ALIAS') return { symbol: 'OTHER.DE', points, session, fetchedAt };
    // A coin's session runs all day: at nine in the morning its last bar is a price in passing, not a close.
    if (symbol === 'S5') {
      return { symbol, points, session: { day: '2026-11-05', ends: '2026-11-05T23:59:00.000Z' }, fetchedAt };
    }
    return { symbol, points, session, fetchedAt };
  };
  const listings = [
    ...Array.from({ length: 22 }, (_, i) => ({ symbol: `S${i}`, name: `Synthetic ${i}` })),
    { symbol: 'BOND' },
    { symbol: 'ALIAS' },
  ];
  assert.deepEqual(await watch.refresh(listings, chart, '2026-11-05'), { read: 20 });
  assert.deepEqual(asked[0], ['S0', 'daily5y']);
  assert.deepEqual(await watch.refresh(listings, chart, '2026-11-05'), { read: 4 });
  assert.deepEqual(await watch.refresh(listings, chart, '2026-11-05'), { read: 0 });
  // A listing without prices, or found under another symbol, has nothing kept under its name.
  const kept = watch.kept();
  assert.equal(kept.length, 22);
  assert.deepEqual(kept[0], {
    symbol: 'S0',
    asOf: '2026-11-05',
    trend: { side: 'below', since: '2026-10-27', settled: true, record: { cases: 0, after: 'quarter', enough: false } },
    fall: { depth: 20, reached: '2026-10-27', record: { cases: 0, after: 'quarter', enough: false } },
  });
  assert.equal(kept.find(entry => entry.symbol === 'S5').asOf, '2026-11-04');
  // Prices that can't be had now leave what was last read, under its own date.
  clock += 2 * 86_400_000;
  const outage = async () => {
    throw Error('synthetic outage');
  };
  assert.deepEqual(await watch.refresh([{ symbol: 'S0', name: 'Synthetic 0' }], outage, '2026-11-07'), { read: 1 });
  assert.deepEqual(
    watch.kept().find(entry => entry.symbol === 'S0'),
    kept[0],
  );
  clock -= 2 * 86_400_000;
  const view = watch.overview(
    [
      { symbol: 'S1', name: 'Zeta Synthetic' },
      { symbol: 'S2', name: 'Alpha Synthetic' },
      { symbol: 'BOND', name: 'A bond' },
      { symbol: 'NEVER', name: 'Never read' },
    ],
    '2026-11-05',
  );
  assert.deepEqual([view.followed, view.unread, view.rows.length], [4, 1, 2]);
  assert.deepEqual(
    view.rows.map(row => row.name),
    ['Alpha Synthetic', 'Zeta Synthetic'],
  );
  const { long, short, reading, line, range, month, ...rest } = view.rows[0];
  assert.deepEqual(rest, {
    symbol: 'S2',
    name: 'Alpha Synthetic',
    asOf: '2026-11-05',
    stale: false,
    below: -22.8,
    depth: 20,
    changed: [],
  });
  assert.deepEqual([reading.label, reading.buy + reading.sell + reading.neutral], ['sell', 6]);
  assert.ok(month < -20);
  // (The year's 365 closes begin at the 136th of the five hundred: 113.5.)
  assert.deepEqual(range, { low: 113.5, high: 148.9, close: 115 });
  assert.ok(line.length >= 30 && line.length <= 40, String(line.length));
  assert.equal(line.at(-1), 115);
  assert.deepEqual(
    [long.side, long.since, long.settled, short.side, short.since],
    ['below', '2026-10-27', true, 'below', '2026-10-27'],
  );
  assert.ok(long.distance < 0 && short.distance < 0);
  // Read a week earlier, the same crossings and fall were this week's: named, and put first.
  const early = createSignalWatch(store, { now: () => new Date('2026-10-29T09:00:00Z') });
  early.remember('WEEK', {
    asOf: '2026-10-29',
    signals: {
      trend200: { available: true, side: 'below', since: '2026-10-27', settled: true, distance: -5, record: {} },
      trend50: { available: true, side: 'below', since: '2026-10-10', settled: true, distance: -9 },
      drawdown: { available: true, below: -22.8, depth: 20, deepest: true, reached: '2026-10-27', record: {} },
    },
  });
  early.remember('QUIET', {
    asOf: '2026-10-29',
    signals: {
      trend200: { available: true, side: 'above', since: '2026-10-28', settled: false, distance: 1, record: {} },
      trend50: { available: false },
      drawdown: { available: true, below: 0, depth: null },
    },
  });
  const pair = [
    { symbol: 'QUIET', name: 'Aaa quiet' },
    { symbol: 'WEEK', name: 'Zzz changed' },
  ];
  const week = watch.overview(pair, '2026-10-29');
  assert.deepEqual(
    week.rows.map(row => [row.name, row.changed, row.stale]),
    [
      ['Zzz changed', ['long', 'fall'], false],
      ['Aaa quiet', [], false],
    ],
  );
  assert.deepEqual(
    watch.overview(pair, '2026-11-18').rows.map(row => [row.name, row.changed, row.stale, row.asOf]),
    [
      ['Aaa quiet', [], true, '2026-10-29'],
      ['Zzz changed', [], true, '2026-10-29'],
    ],
  );
  // A week counts from today, not from the day of the closes: on 5 November that crossing is nine days old.
  assert.deepEqual(
    watch.overview(pair, '2026-11-05').rows.map(row => [row.changed, row.stale]),
    [
      [[], false],
      [[], false],
    ],
  );
  assert.deepEqual([week.rows[1].short, week.rows[1].below, week.rows[1].depth], [null, 0, null]);
  // Twelve hours on they're due again; with prices off, or the workspace replaced mid-run, nothing more is read.
  clock += 12 * 3_600_000 + 1;
  on = false;
  assert.deepEqual(await watch.refresh(listings, chart, '2026-11-05'), { read: 0 });
  on = true;
  const before = asked.length;
  const replaced = await watch.refresh(listings, async input => (generation++, chart(input)), '2026-11-05');
  assert.deepEqual(replaced, { read: 0 });
  assert.equal(asked.length, before + 1);
  assert.equal(Object.keys(store.cache.get(SIGNALS_KEY)).length, 26);
  const account = { id: 'cash', currency: 'EUR', kind: 'Cash', fx: '1' };
  const data = {
    cache: {
      get: key =>
        key === 'watchlist-v1'
          ? { items: [{ symbol: 'S3', name: 'Watched three' }] }
          : key === 'budgets'
            ? { currency: 'EUR' }
            : null,
    },
    accounts: () => ({ accounts: [account] }),
    transactions: { all: () => [] },
    sources: { list: () => [] },
  };
  const inputs = alertInputs(data, {
    budgets: { status: () => null },
    recurring: { current: () => ({ items: [] }) },
    limits: { list: () => ({ limits: [] }) },
    analytics: { fundingHistory: () => ({ positions: [] }) },
    sources: {},
    signals: () => watch.kept(),
  });
  const quiet = Object.fromEntries(Object.keys(ALERT_DEFAULTS).map(kind => [kind, false]));
  assert.deepEqual(inputs({ today: '2026-11-05', enabled: quiet, billDays: 7 }).signals, []);
  const wanted = inputs({ today: '2026-11-05', enabled: { ...quiet, signal: true }, billDays: 7 }).signals;
  assert.deepEqual(
    wanted.map(s => [s.symbol, s.name]),
    [['S3', 'Watched three']],
  );
  // The crossing was nine days ago: read fresh, but no longer news. The fall the same.
  assert.deepEqual(currentAlerts({ today: '2026-11-05', enabled: { ...quiet, signal: true }, signals: wanted }), []);
  assert.equal(
    currentAlerts({
      today: '2026-10-29',
      enabled: { ...quiet, signal: true },
      signals: wanted.map(s => ({ ...s, asOf: '2026-10-29' })),
    }).length,
    2,
  );
});

test('alerts are worded in the page language from their key: German has every kind the rules made', () => {
  const german = wording('de', 'alerts');
  const few = { cases: 2, higher: 1, enough: false };
  const enough = { cases: 12, higher: 8, enough: true };
  const priced = (symbol, close) => ({
    symbol,
    currency: 'EUR',
    quantity: '1',
    prices: [
      { date: '2026-11-04', adjClose: '100' },
      { date: today, adjClose: close },
    ],
  });
  const lean = (symbol, side, score) => ({ symbol, lean: side, date: today, score, count: 5 });
  const crossed = (symbol, side, record) => ({
    symbol,
    asOf: today,
    trend: { settled: true, side, since: '2026-11-03', record },
    fall: side === 'below' ? { depth: 20, reached: '2026-11-04', record } : null,
  });
  const year = { yearFrom: '2026-01-01', yearTo: '2026-12-31', currency: 'EUR' };
  const alerts = calculate({
    budgets: budget([expense('851')]),
    sources: [
      { id: 'failed', status: 'error', label: 'Sample source' },
      { id: 'expired', status: 'expired', label: 'Sample source' },
    ],
    bills: [{ id: 'bill', name: 'Sample bill', date: today, confirmed: true, amount: '20.00', currency: 'EUR' }],
    holdings: [priced('UP', '110'), priced('DOWN', '90')],
    limits: [
      { id: 'nearly', name: 'Sample limit', percent: 95, used: '950.00', remaining: '50.00', ...year },
      { id: 'full', name: 'Sample limit', percent: 100, used: '1000.00', remaining: '0.00', ...year },
    ],
    tones: [lean('GOOD', 'positive', 0.4), lean('POOR', 'negative', -0.4)],
    signals: [crossed('ABOVE', 'above', enough), crossed('BELOW', 'below', few)],
  });
  assert.deepEqual(
    alerts.map(alert => alert.key).sort(),
    Object.keys(alertWords.items).sort(),
    'every kind the catalogue words is made here',
  );
  for (const alert of alerts) {
    const words = alertText(alert, german);
    for (const [part, text] of Object.entries(words)) {
      assert.doesNotMatch(text, /\{\{/, `${alert.key} ${part} fills every value`);
      if (part !== 'notification' || !alert.params?.figures) {
        assert.notEqual(text, alertText(alert, english)[part], `${alert.key} ${part} is German`);
      }
    }
  }
  const unnamed = alertText(
    { key: 'sourceFailed', params: { name: null }, title: '', detail: '', action: { label: '' } },
    german,
  );
  assert.equal(unnamed.title, 'Eine Quelle konnte nicht synchronisiert werden');
  const old = { title: 'Old English', detail: 'Kept.', action: { label: 'View' } };
  assert.deepEqual(alertText(old, german), {
    title: 'Old English',
    detail: 'Kept.',
    notification: 'Kept.',
    action: 'View',
  });
});

test('a source that is read again by itself raises no alert until its values are a week old', () => {
  const today = '2026-11-20';
  const failed = (id, lastAppliedAt) => ({
    id,
    label: id,
    status: 'error',
    lastAppliedAt: `${lastAppliedAt}T08:00:00Z`,
  });
  const store = {
    cache: { get: () => null },
    accounts: () => ({ accounts: [] }),
    transactions: { all: () => [] },
    sources: {
      list: () => [failed('retrying', '2026-11-18'), failed('refused', '2026-11-18'), failed('long', '2026-11-12')],
    },
  };
  const inputs = alertInputs(store, {
    budgets: { status: () => null },
    recurring: { current: () => ({ items: [] }) },
    limits: { list: () => ({ limits: [] }) },
    analytics: { fundingHistory: () => null },
    sources: {},
    nextSync: c => (c.id === 'refused' ? null : '2026-11-20T10:00:00Z'),
  });
  assert.deepEqual(
    inputs({ today, enabled: { source: true }, billDays: 7 }).sources.map(c => c.id),
    ['refused', 'long'],
  );
});
