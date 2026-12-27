// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Income in the explained change adds the same cents as the dividends card: each payment converted to the reporting
// currency and rounded once, then added. Synthetic data only.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { explainChange } from '../../../server/accounts/accountinsights.mjs';
import { createAnalytics } from '../../../server/investments/analytics.mjs';
import { combineChanges, scaleChange } from '../../../shared/accounts/combined.mjs';
import { convertMinor } from '../../../shared/core/currency.mjs';
import { currencies } from '../../../shared/core/domain.mjs';
import { withStore } from '../../lib/store.mjs';

const rates = { EUR: '1', USD: '1.2', JPY: '160' };
/** The browser's conversion for display: a float in the reporting currency. */
const display = report => (amount, code) => {
  try {
    return Number(convertMinor(String(amount), code, report, rates)) / 10 ** currencies[report];
  } catch {
    return null;
  }
};

const tiny = () => ({
  balances: [],
  trades: [],
  activities: [
    { date: '2026-12-02T10:00:00Z', kind: 'Dividend', amount: '0.02', currency: 'USD', description: 'A' },
    { date: '2026-12-03T10:00:00Z', kind: 'Dividend', amount: '0.02', currency: 'USD', description: 'A' },
  ],
});
const explain = (details, report) =>
  explainChange(details, { from: '2026-12-01', to: '2026-12-31', currency: 'USD', today: '2027-01-01', rates, report });

test('two tiny payments add 0.02 + 0.02 in euros, not their dollar total converted once', () => {
  const change = explain(tiny(), 'EUR');
  assert.equal(change.income, '0.04');
  assert.deepEqual(change.incomeIn, { currency: 'EUR', amount: '0.04' });
  // Converted once, 0.04 dollars are 0.03 euros: the total the dividends card would not show.
  assert.equal(combineChanges([change], display('EUR')).income, 0.04);
});

test('the reporting currency keeps its own decimals, and a share owned scales the reported sum', () => {
  const change = explain(tiny(), 'JPY');
  // 0.02 dollars are 2.67 yen, 3 once rounded to the yen, twice.
  assert.deepEqual(change.incomeIn, { currency: 'JPY', amount: '6' });
  const half = scaleChange({ currency: 'USD', share: 50 }, explain(tiny(), 'EUR'));
  assert.deepEqual(half.incomeIn, { currency: 'EUR', amount: '0.02' });
  assert.equal(half.income, '0.02');
});

test('a payment with no rate to the reporting currency leaves income unknown, never smaller', () => {
  const change = explain(tiny(), 'GBP');
  assert.deepEqual(change.incomeIn, { currency: 'GBP', amount: null });
  assert.equal(combineChanges([change], display('EUR')).income, null);
});

test('without a reporting currency the change keeps its own, and the combined income is converted once', () => {
  const change = explain(tiny(), null);
  assert.equal(change.incomeIn, undefined);
  // Converted once: 0.04 dollars are 0.03 euros.
  assert.equal(combineChanges([change], display('EUR')).income, 0.03);
});

test('on the sample, the explained income and the dividends card add the same cents', async () => {
  await withStore(store => {
    const fx = { EUR: '1', USD: '1.0837', GBP: '0.8571' };
    store.cache.put('fx-latest', { date: '2026-11-05', rates: fx });
    const analytics = createAnalytics(store);
    const period = { from: '2000-01-01', to: '2100-01-01' };
    for (const report of ['EUR', 'GBP']) {
      const card = analytics.dividends({ ...period, currency: report, rates: fx });
      assert.ok(card.received > 0, 'the sample needs dividends');
      const accounts = analytics.insights({ ...period, currency: report }).accounts;
      const convert = (amount, code) =>
        Number(convertMinor(String(amount), code, report, fx)) / 10 ** currencies[report];
      const changes = Object.values(accounts).map(a => a.change);
      const income = combineChanges(changes, convert).income;
      assert.equal(Math.round(income * 100), Math.round(card.received * 100), report);
    }
  });
});

test('two tiny closes add their cents in euros too, and a missing rate leaves realised unknown', () => {
  const details = {
    balances: [],
    activities: [],
    trades: [
      { closedAt: '2026-12-02T10:00:00Z', pnl: '0.02', currency: 'USD' },
      { closedAt: '2026-12-03T10:00:00Z', pnl: '-0.05', currency: 'USD' },
      { closedAt: '2026-12-04T10:00:00Z', pnl: '0.02', currency: 'USD' },
    ],
  };
  const change = explain(details, 'EUR');
  assert.equal(change.realized, '-0.01');
  // 0.02 + -0.04 + 0.02 euros, each rounded once: 0.00, where the dollar total converted once is -0.01.
  assert.deepEqual(change.realizedIn, { currency: 'EUR', amount: '0.00' });
  assert.equal(combineChanges([change], display('EUR')).realized, 0);
  assert.equal(combineChanges([explain(details, 'GBP')], display('EUR')).realized, null);
});

test('on the sample, the realised total and the journal add the same cents', async () => {
  await withStore(store => {
    const fx = { EUR: '1', USD: '1.0837', GBP: '0.8571' };
    store.cache.put('fx-latest', { date: '2026-11-05', rates: fx });
    const analytics = createAnalytics(store);
    const period = { from: '2000-01-01', to: '2100-01-01' };
    for (const report of ['EUR', 'GBP']) {
      const journal = analytics.journal({ ...period, currency: report, rates: fx });
      assert.ok(journal.known > 0, 'the sample needs closed positions');
      const accounts = analytics.insights({ ...period, currency: report }).accounts;
      const convert = (amount, code) =>
        Number(convertMinor(String(amount), code, report, fx)) / 10 ** currencies[report];
      const realized = combineChanges(
        Object.values(accounts).map(a => a.change),
        convert,
      ).realized;
      assert.equal(Math.round(realized * 100), Math.round(journal.total * 100), report);
    }
  });
});

test('a close in another currency than its account converts from its own, as the journal does', () => {
  const details = {
    balances: [],
    activities: [],
    trades: [{ closedAt: '2026-12-02T10:00:00Z', pnl: '12.00', currency: 'USD' }],
  };
  const change = explainChange(details, {
    from: '2026-12-01',
    to: '2026-12-31',
    currency: 'EUR',
    today: '2027-01-01',
    rates,
    report: 'JPY',
  });
  // 12 dollars are 1,600 yen; read as 12 euros they would be 1,920.
  assert.deepEqual(change.realizedIn, { currency: 'JPY', amount: '1600' });
});

test('a dividend with no rate to its account currency leaves reported income unknown, not smaller or zero', () => {
  const details = {
    balances: [],
    trades: [],
    activities: [
      { date: '2026-12-02T10:00:00Z', kind: 'Dividend', amount: '1200.00', currency: 'USD', description: 'A' },
    ],
  };
  // A GBP account, no GBP rate: the dollar dividend can't reach the account's currency.
  const change = explainChange(details, {
    from: '2026-12-01',
    to: '2026-12-31',
    currency: 'GBP',
    today: '2027-01-01',
    rates: { EUR: '1', USD: '1.2' },
    report: 'EUR',
  });
  assert.equal(change.unconverted, 1);
  assert.deepEqual(change.incomeIn, { currency: 'EUR', amount: null });
  const fee = explainChange(
    {
      balances: [],
      trades: [],
      activities: [{ date: '2026-12-02T10:00:00Z', kind: 'Fee', amount: '-1.00', currency: 'JPY' }],
    },
    {
      from: '2026-12-01',
      to: '2026-12-31',
      currency: 'USD',
      today: '2027-01-01',
      rates: { EUR: '1', USD: '1.2' },
      report: 'EUR',
    },
  );
  assert.deepEqual(fee.incomeIn, { currency: 'EUR', amount: '0.00' });
});

test('each source counts by itself: an unknown stays unknown beside a source without the reported part', () => {
  const current = explain(tiny(), 'GBP'); // incomeIn null: no GBP rate
  const legacy = { ...explain(tiny(), null), currency: 'USD' };
  for (const order of [
    [current, legacy],
    [legacy, current],
  ]) {
    assert.equal(combineChanges(order, display('EUR')).income, null);
  }
  // A known reported part keeps its per-payment cents beside a source that only has its native total.
  const known = explain(tiny(), 'EUR');
  const total = combineChanges([known, legacy], display('EUR')).income;
  // 0.04 from the reported part, plus 0.04 dollars converted once (0.03).
  assert.equal(Math.round(total * 100), 7);
});

test('a closed account stops its flows the day before it closed, as the journal and dividends do', async () => {
  await withStore(store => {
    const fx = { EUR: '1', USD: '1.0837' };
    store.cache.put('fx-latest', { date: '2026-11-05', rates: fx });
    const analytics = createAnalytics(store);
    const period = { from: '2000-01-01', to: '2100-01-01', currency: 'EUR' };
    const before = analytics.journal({ ...period, rates: fx }).total;
    // Closed about half a year ago: some of its closes and dividends came after.
    const closedOn = new Date(Date.now() - 200 * 86_400_000).toISOString().slice(0, 10);
    const workspace = store.accounts();
    store.saveAccounts({
      ...workspace,
      accounts: workspace.accounts.map(a =>
        a.source && a.kind === 'Investments' ? { ...a, status: 'archived', archivedOn: closedOn } : a,
      ),
    });
    const journal = analytics.journal({ ...period, rates: fx });
    const dividends = analytics.dividends({ ...period, rates: fx });
    assert.ok(journal.total !== before, 'the sample needs closes after the closing day');
    const changes = Object.values(analytics.insights(period).accounts).map(a => a.change);
    const convert = (amount, code) => Number(convertMinor(String(amount), code, 'EUR', fx)) / 100;
    const combined = combineChanges(changes, convert);
    assert.equal(Math.round(combined.realized * 100), Math.round(journal.total * 100));
    assert.equal(Math.round(combined.income * 100), Math.round(dividends.received * 100));
    // A period that starts after it closed: nothing flows in it at all.
    const later = analytics.insights({ ...period, from: closedOn }).accounts;
    for (const [id, insight] of Object.entries(later)) {
      if (store.accounts().accounts.find(a => a.id === id)?.status !== 'archived') continue;
      assert.equal(insight.change.realized, '0.00');
      assert.equal(insight.change.income, '0.00');
      assert.equal(insight.change.netDeposits, '0.00');
      assert.equal(insight.change.change ?? '0.00', '0.00');
    }
  });
});

test('a close with no result makes realised and market movement unknown; a zero result stays known', () => {
  const close = (pnl, closedAt = '2026-12-02T10:00:00Z') => ({
    symbol: 'EXA',
    closedAt,
    currency: 'USD',
    ...(pnl === undefined ? {} : { pnl }),
  });
  const balances = [
    { date: '2026-11-30', accounts: [{ currency: 'USD', total: '100.00' }] },
    { date: '2026-12-31', accounts: [{ currency: 'USD', total: '120.00' }] },
  ];
  const coverage = { activityFrom: '2026-12-01', activityTo: '2026-12-31' };
  const run = trades => explain({ balances, trades, activities: [], coverage }, 'EUR');
  for (const pnl of [undefined, null]) {
    const change = run([close(pnl)]);
    assert.equal(change.realized, null);
    assert.equal(change.realizedUnknown, 1);
    assert.deepEqual(change.realizedIn, { currency: 'EUR', amount: null });
    assert.equal(change.unrealized, null, 'what is left after an unknown result is unknown too');
    assert.notEqual(change.change, null, 'the change itself is still known');
  }
  // A genuine zero, and no closes at all, are known zero.
  for (const trades of [[close('0.00')], []]) {
    const change = run(trades);
    assert.equal(change.realized, '0.00');
    assert.equal(change.realizedUnknown, 0);
    assert.equal(change.realizedIn.amount, '0.00');
    assert.equal(change.unrealized, '20.00');
  }
  // A known close beside an unknown one: unknown, never the known part alone.
  assert.equal(run([close('5.00'), close(null)]).realized, null);
  // A close with no result outside the period doesn't touch it.
  const outside = run([close('5.00'), close(null, '2026-11-02T10:00:00Z')]);
  assert.equal(outside.realized, '5.00');
  assert.equal(outside.unrealized, '15.00');
  // Across sources: one unknown makes the total unknown, and says how many.
  const known = run([close('5.00')]);
  const combined = combineChanges([known, run([close(null)])], display('EUR'));
  assert.equal(combined.realized, null);
  assert.equal(combined.unrealized, null);
  assert.equal(combined.realizedUnknown, 1);
  assert.equal(combineChanges([known], display('EUR')).realizedUnknown, 0);
});

test('a payment in another currency than its account is converted once, from its own', () => {
  const details = {
    balances: [],
    trades: [],
    activities: [
      { date: '2026-12-02T10:00:00Z', kind: 'Dividend', amount: '0.01', currency: 'EUR', description: 'A' },
      { date: '2026-12-03T10:00:00Z', kind: 'Dividend', amount: '0.01', currency: 'EUR', description: 'A' },
    ],
  };
  const change = explainChange(details, {
    from: '2026-12-01',
    to: '2026-12-31',
    currency: 'USD',
    today: '2027-01-01',
    rates: { EUR: '1', USD: '0.5' },
    report: 'EUR',
  });
  assert.deepEqual(change.incomeIn, { currency: 'EUR', amount: '0.02' }, 'not through the dollar, rounded on the way');
});
