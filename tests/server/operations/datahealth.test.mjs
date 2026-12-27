// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings' data checks: what each one finds in saved data, without changing it or asking a provider.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCategorization } from '../../../server/cashflow/categorization.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { createAnalytics } from '../../../server/investments/analytics.mjs';
import { createLots } from '../../../server/investments/lots.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { createDataHealth } from '../../../server/operations/datahealth.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { client } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const now = () => new Date('2026-11-04T12:00:00Z');
const snapshot = store => ({ workspace: store.accounts(), transactions: store.transactions.all() });
async function fixture(run) {
  await withStore(async store => {
    const services = {
      categories: createCategorization(store),
      analytics: createAnalytics(store),
      lots: createLots(store),
      fx: createFX(store, {
        now,
        fetchImpl: () => {
          throw Error('No network');
        },
      }),
      now,
    };
    await run(store, services, () => createDataHealth(store, services).get());
  });
}
const account = (id = 'cash') => ({
  id,
  name: `Synthetic ${id}`,
  institution: 'Manual',
  kind: 'Cash',
  currency: 'EUR',
  amount: '42.00',
  fx: '1',
  asOf: '2026-11-04',
  fxDate: '2026-11-04',
});

test('empty healthy workspace lists all seven checks without mutating data or fetching providers', async () =>
  fixture((store, services, health) => {
    store.save({ version: 1, demo: false, accounts: [], transactions: [] });
    const before = snapshot(store);
    const report = health();
    assert.deepEqual(report.summary, { attention: 0, info: 0 });
    assert.equal(report.checks.length, 7);
    assert.ok(report.checks.every(check => check.status === 'checked'));
    assert.deepEqual(snapshot(store), before);
  }));

test('aggregates every issue area using saved synthetic evidence and existing services', async () =>
  fixture((store, services, health) => {
    const workspace = demoWorkspace();
    workspace.transactions.push({
      id: 'health-open',
      accountId: workspace.accounts[0].id,
      date: '2026-11-01',
      description: 'Synthetic shop',
      amount: '4.00',
      kind: 'Expense',
      category: 'Uncategorized',
    });
    workspace.accounts[0].asOf = '2026-01-01';
    workspace.accounts.find(row => row.source).source.atCost = true;
    workspace.accounts.push({ ...account('unknown-lots'), kind: 'Investments' });
    store.save(workspace);
    store.prices.track('SYNTHETIC', 'EUR', '2026-01-01');
    const report = health();
    for (const area of ['sources', 'prices', 'fx', 'transfers', 'categories', 'coverage', 'lots']) {
      assert.ok(
        report.issues.some(issue => issue.area === area),
        area,
      );
    }
    assert.ok(report.issues.every(issue => issue.affected.length <= 10 && issue.action.route.startsWith('#/')));
    assert.equal(new Set(report.issues.map(issue => issue.id)).size, report.issues.length);
    assert.ok(report.issues.some(issue => issue.id === 'categories:open' && issue.detail.includes('transactions')));
    const open = report.issues.find(issue => issue.id === 'categories:open');
    assert.equal(open.key, 'categories.open');
    assert.ok(open.params.count > 0);
  }));

test('missing FX, stale history and reconciliation differences remain explicit', async () =>
  fixture((store, services) => {
    store.save({
      version: 1,
      demo: false,
      accounts: [{ ...account(), currency: 'NGN', fx: '0.001' }],
      transactions: [],
    });
    store.prices.track('SYNTH', 'NGN', '2026-01-01');
    store.prices.update('SYNTH', 'NGN', { status: 'ready', last_date: '2026-01-02' });
    services.analytics = {
      reconciliation: () => ({
        accounts: [{ id: 'cash', name: 'Synthetic cash', checks: [{ status: 'difference' }] }],
      }),
    };
    const report = createDataHealth(store, services).get({ currency: 'USD' });
    assert.ok(report.issues.some(issue => issue.id === 'fx:missing' && issue.detail.includes('manual rate')));
    assert.ok(report.issues.some(issue => issue.id === 'prices:stale'));
    assert.ok(report.issues.some(issue => issue.id === 'coverage:difference' && issue.severity === 'attention'));
  }));

test('manual rates work without reference rates and affected examples are capped', async () =>
  fixture((store, services, health) => {
    store.save({
      version: 1,
      demo: false,
      accounts: Array.from({ length: 15 }, (_, index) => ({
        ...account(`manual-${index}`),
        currency: 'NGN',
        fx: '0.001',
        asOf: '2026-01-01',
      })),
      transactions: [],
    });
    const report = health();
    assert.ok(!report.issues.some(issue => issue.id === 'fx:missing'));
    assert.equal(report.issues.find(issue => issue.id === 'sources:saved').affected.length, 10);
    assert.match(report.issues.find(issue => issue.id === 'sources:saved').detail, /15 accounts/);
    const saved = report.issues.find(issue => issue.id === 'sources:saved');
    assert.equal(saved.key, 'sources.saved');
    assert.deepEqual(saved.params, { count: 15 });
  }));

test('unattached source failures and dated holding prices are not missed', async () =>
  fixture((store, services, health) => {
    const workspace = demoWorkspace();
    workspace.accounts.find(row => row.source).source.pricedAt = '2026-01-01';
    store.save(workspace);
    store.sources.list = () => [{ id: 'unattached', providerId: 'sample', name: 'Synthetic source', status: 'error' }];
    const report = health();
    assert.equal(report.issues.find(issue => issue.id === 'sources:connections').affected[0].id, 'unattached');
    assert.ok(report.issues.some(issue => issue.id === 'prices:valuations'));
  }));

test('a typed holding price is old after months, a market one after a week', async () =>
  fixture((store, services, health) => {
    const workspace = demoWorkspace();
    const source = workspace.accounts.find(row => row.source).source;
    const old = () => health().issues.some(issue => issue.id === 'prices:valuations');
    const day = days => new Date(now().getTime() - days * 86_400_000).toISOString().slice(0, 10);
    for (const [dates, expected] of [
      [{ typedAt: day(30) }, false],
      [{ typedAt: day(120) }, true],
      [{ quotedAt: day(2), typedAt: day(30) }, false],
      [{ quotedAt: day(10) }, true],
    ]) {
      delete source.pricedAt;
      Object.assign(source, { quotedAt: undefined, typedAt: undefined }, dates);
      store.save(workspace);
      assert.equal(old(), expected, JSON.stringify(dates));
    }
  }));

test('transfer suggestions reuse remembered dismissals and link to the matching review', async () =>
  fixture((store, services, health) => {
    store.save({
      version: 1,
      demo: false,
      accounts: [account('from'), account('to')],
      transactions: [
        {
          id: 'out',
          accountId: 'from',
          date: '2026-11-01',
          description: 'To savings',
          amount: '5.00',
          kind: 'Expense',
          category: 'Other',
        },
        {
          id: 'in',
          accountId: 'to',
          date: '2026-11-02',
          description: 'From cash',
          amount: '5.00',
          kind: 'Income',
          category: 'Other income',
        },
      ],
    });
    const issue = health().issues.find(row => row.id === 'transfers:suggested');
    assert.match(issue.detail, /pairs: 1/);
    assert.equal(issue.action.route, '#/cash-flow?review=matches');
    services.categories.dismissMatch({ type: 'transfer', outId: 'out', inId: 'in' });
    assert.ok(!health().issues.some(row => row.id === 'transfers:suggested'));
  }));

test('holdings without trades appear as unknown lots without choosing a symbol', async () =>
  fixture((store, services, health) => {
    const holdingAccount = {
      ...account('holding'),
      kind: 'Investments',
      source: { providerId: 'sample', connectionId: 'saved', externalAccountId: 'one', asOf: '2026-11-04' },
    };
    store.save({ version: 1, demo: false, accounts: [holdingAccount], transactions: [] });
    store.sources.putDetails('saved', {
      accountExternalId: 'one',
      positions: [{ symbol: 'SYNTH', quantity: '1', currency: 'EUR' }],
    });
    const ledger = services.lots.get({ accountId: 'holding' });
    assert.equal(ledger.holdings[0].symbol, 'SYNTH');
    assert.equal(ledger.holdings[0].status, 'unknown');
    assert.ok(health().issues.some(issue => issue.id === 'lots:unknown'));
  }));

test('large archived evidence is not reconstructed by reconciliation or lots', async () =>
  fixture((store, services, health) => {
    store.save({ version: 1, demo: false, accounts: [account()], transactions: [] });
    store.history.list = () => [{ counts: { activity: 10001 } }];
    services.analytics.reconciliation = () => assert.fail('Evidence budget must be checked first');
    services.lots.get = () => assert.fail('Evidence budget must be checked first');
    const report = health();
    for (const area of ['coverage', 'lots']) {
      assert.equal(report.checks.find(check => check.area === area).status, 'unavailable');
    }
  }));

test('cached source evidence is included in the reconstruction budget', async () =>
  fixture((store, services, health) => {
    const workspace = demoWorkspace();
    const holdingAccount = workspace.accounts.find(row => row.source);
    store.save(workspace);
    store.sources.putDetails(holdingAccount.source.connectionId, {
      activities: Array.from({ length: 10001 }, () => ({})),
    });
    services.analytics.reconciliation = () => assert.fail('Cached evidence budget must be checked first');
    const report = health();
    assert.equal(report.checks.find(check => check.area === 'coverage').status, 'unavailable');
    assert.equal(report.checks.find(check => check.area === 'lots').status, 'unavailable');
  }));

test('failed checks never report healthy or leak internal errors', async () =>
  fixture((store, services, health) => {
    store.save({ version: 1, demo: false, accounts: [], transactions: [] });
    services.categories = {
      ...services.categories,
      openCount: () => {
        throw Error('private provider response');
      },
    };
    const report = health();
    assert.equal(report.checks.find(check => check.area === 'categories').status, 'unavailable');
    assert.ok(report.issues.some(issue => issue.id === 'categories:unavailable'));
    assert.doesNotMatch(JSON.stringify(report), /private provider response/);
  }));

test('100,000 transactions skip quadratic matching and preserve linear category counts', async () =>
  fixture((store, services, health) => {
    store.save({
      version: 1,
      demo: false,
      accounts: [account()],
      transactions: Array.from({ length: 100000 }, (_, index) => ({
        id: `payment-${index}`,
        accountId: 'cash',
        date: '2026-11-01',
        description: `Synthetic payment ${index}`,
        amount: '1.00',
        kind: 'Expense',
        category: 'Uncategorized',
      })),
    });
    services.categories.matches = () => {
      assert.fail('Large workspaces must not run matching');
    };
    const start = performance.now();
    const report = health();
    assert.ok(performance.now() - start < 10_000);
    assert.equal(report.checks.find(check => check.area === 'transfers').status, 'unavailable');
    assert.match(report.issues.find(issue => issue.id === 'categories:open').detail, /100000/);
  }));

test('GET data health is read-only and POST is not exposed', async () =>
  fixture(async store => {
    const call = client(createHandler(store));
    store.save(demoWorkspace());
    const before = snapshot(store);
    const ask = method => call('/api/health/data', { method, host: '127.0.0.1:5173', ip: '127.0.0.1' });
    const read = await ask('GET');
    assert.equal(read.status, 200);
    assert.equal(read.json.checks.length, 7);
    assert.ok((await ask('POST')).status >= 400);
    assert.deepEqual(snapshot(store), before);
  }));
