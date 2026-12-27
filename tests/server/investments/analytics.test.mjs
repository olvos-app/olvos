// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The investment views over every account together: shares of joint accounts, closed sources, risk and sorted history.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createAnalytics } from '../../../server/investments/analytics.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { withStore } from '../../lib/store.mjs';

const empty = { version: 1, demo: false, accounts: [], transactions: [] };

test('fees, dividends and contributions all count a half-owned source at half', async () => {
  await withStore(store => {
    const query = { from: '2000-01-01', to: '2100-01-01', currency: 'EUR', rates: { USD: '1', GBP: '1', EUR: '1' } };
    const figures = () => {
      const analytics = createAnalytics(store);
      return {
        fees: analytics.fees(query).total,
        dividends: analytics.dividends(query).received,
        contributions: analytics.contributions(query).total,
      };
    };
    const full = figures();
    assert.ok(full.fees > 0 && full.dividends > 0, 'sample data needs fees and dividends');
    const workspace = store.accounts();
    store.saveAccounts({ ...workspace, accounts: workspace.accounts.map(a => (a.source ? { ...a, share: 50 } : a)) });
    const half = figures();
    for (const key of ['fees', 'dividends', 'contributions']) {
      assert.ok(Math.abs(half[key] - full[key] / 2) < 0.01, key);
    }
  });
});

test('across accounts, a closed source counts for periods before it closed and a hidden one never', async () => {
  await withStore(store => {
    const rates = { USD: '1', GBP: '1', EUR: '1' };
    const today = () => '2026-11-10';
    const query = { from: '2000-01-01', to: '2100-01-01', currency: 'EUR', rates };
    const open = createAnalytics(store, { today });
    const full = open.fees(query).total;
    const beforeClosing = open.fees({ ...query, to: '2026-10-31' }).total;
    const dividendsBefore = open.dividends({ ...query, to: '2026-10-31' }).received;
    assert.ok(full > 0 && beforeClosing > 0, 'sample data needs fees');
    const workspace = store.accounts();
    const set = status =>
      store.saveAccounts({ ...workspace, accounts: workspace.accounts.map(a => (a.source ? { ...a, ...status } : a)) });
    set({ status: 'archived', archivedOn: '2026-11-01' });
    const analytics = createAnalytics(store, { today });
    assert.ok(
      Math.abs(analytics.fees(query).total - beforeClosing) < 0.01,
      'its past stays, up to the day before closing',
    );
    assert.ok(Math.abs(analytics.dividends(query).received - dividendsBefore) < 0.01);
    assert.equal(analytics.fees({ ...query, from: '2026-11-05' }).total, 0, 'nothing after it closed');
    assert.equal(analytics.dividends(query).estimate, null, 'no dividends expected from a closed account');
    set({ status: 'hidden' });
    assert.equal(createAnalytics(store, { today }).fees(query).total, 0);
  });
});

test('the history route sorts amounts in the account currency', async () => {
  await withStore(store => {
    const analytics = createAnalytics(store);
    const source = store.accounts().accounts.find(a => a.source && a.kind === 'Investments');
    const { rows } = analytics.history({
      accountId: source.id,
      kind: 'positions',
      sort: 'amount-desc',
      rates: { USD: '1', EUR: '1' },
    });
    const worth = rows.map(r => Number(r.invested) + Number(r.pnl));
    assert.ok(rows.length > 1);
    assert.deepEqual(
      worth,
      [...worth].sort((a, b) => b - a),
    );
  });
});

test('one account’s risk tells the household emergency fund, as the combined view does', async () => {
  await withStore(store => {
    const query = { from: '2000-01-01', to: '2100-01-01', currency: 'EUR', rates: { USD: '1', GBP: '1', EUR: '1' } };
    const analytics = createAnalytics(store);
    const fund = checks => checks.find(c => c.id === 'emergency');
    const combined = fund(analytics.risk(query).checks);
    const source = store.accounts().accounts.find(a => a.source && a.kind === 'Investments');
    assert.ok(source, 'sample data needs an investment account');
    const one = fund(analytics.risk({ ...query, accountId: source.id }).checks);
    assert.deepEqual(one, combined);
  });
});

test('month ends are rebuilt from every saved value, not a sampled chart', () =>
  withStore(async store => {
    store.save(empty);
    const fx = { toEUR: async () => ({ fx: '1', fxDate: '2026-10-28', fxProvider: 'test' }) };
    const c = await createSources(store, { fx }).connect({ providerId: 'revolut', label: 'Stocks', currency: 'EUR' });
    const balances = Array.from({ length: 365 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
      accounts: [{ currency: 'EUR', total: String(i + 1) }],
    }));
    const { id } = store.accounts().accounts[0];
    const analytics = createAnalytics(store);
    const compose = store.history.compose;
    store.history.compose = (...args) => ({ ...compose(...args), balances });
    assert.ok(c.id);
    const series = analytics.fullSeries({ from: '2026-01-01', to: '2026-12-31' })[id];
    assert.equal(series.length, 365);
    assert.equal(series.find(p => p.date === '2026-01-31').total, '31.00');
    assert.equal(analytics.firstBalanceDate(), '2026-01-01');
  }));

test('cash with no exchange rate leaves a short emergency fund unknown, and is named', () =>
  withStore(store => {
    const workspace = store.accounts();
    const accounts = workspace.accounts.map(a => (a.kind === 'Cash' ? { ...a, amount: '1.00' } : a));
    const naira = { ...accounts.find(a => a.kind === 'Cash' && !a.source), id: 'ngn', name: 'Naira', currency: 'NGN' };
    store.saveAccounts({ ...workspace, accounts: [...accounts, { ...naira, amount: '900.00' }] });
    const query = { from: '2000-01-01', to: '2100-01-01', currency: 'GBP' };
    const known = { USD: '1', GBP: '1', EUR: '1' };
    const fund = rates =>
      createAnalytics(store)
        .risk({ ...query, rates })
        .checks.find(c => c.id === 'emergency');
    const unknown = fund(known);
    assert.deepEqual([unknown.look, unknown.unknown], [false, true]);
    assert.match(unknown.detail, /Naira/);
    assert.equal(fund({ ...known, NGN: '1' }).unknown, undefined);
  }));
