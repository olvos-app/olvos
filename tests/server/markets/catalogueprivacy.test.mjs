// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The household's shared lists are keyed by instrument: a member sees only what is kept for holdings they can see,
// so the facts, groups and price links of someone else's holdings never tell them what that person holds. The admin
// sees everything. Synthetic data only.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asViewer, currentViewer } from '../../../server/access/viewer.mjs';
import { investmentsEndpoints } from '../../../server/endpoints/investments.mjs';
import { createAnalytics } from '../../../server/investments/analytics.mjs';
import { CLASSIFICATIONS_KEY, createClassifications } from '../../../server/investments/classifications.mjs';
import { createInstruments, INSTRUMENT_KEY } from '../../../server/investments/instruments.mjs';
import { PRICE_FEEDS_KEY } from '../../../server/markets/pricefeeds.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

const account = (id, connectionId, owners) => ({
  id,
  name: id,
  institution: 'Example Broker',
  kind: 'Investments',
  currency: 'USD',
  amount: '100.00',
  asOf: '2026-03-01',
  fx: '1',
  fxDate: '2026-03-01',
  owners,
  source: { providerId: 'snaptrade', connectionId, externalAccountId: id, asOf: '2026-03-01T00:00:00.000Z' },
});
const position = symbol => ({
  symbol,
  name: `${symbol} Synthetic`,
  currency: 'USD',
  assetClass: 'Stock',
  quantity: '1',
  invested: '100.00',
  pnl: '0.00',
});
const details = symbol => ({
  positions: [position(symbol)],
  trades: [],
  copies: [],
  activities: [],
  balances: [],
  coverage: {},
  warnings: [],
});
const feed = symbol => ({
  symbol,
  currency: 'USD',
  name: symbol,
  feed: { url: `https://prices.example.com/${symbol}?key=synthetic`, format: 'json', currency: 'USD', path: 'p' },
});

test('a member sees the shared facts, groups and price links of their own and joint holdings only', async () => {
  await withStore(store => {
    store.save({
      ...emptyWorkspace(),
      accounts: [
        account('admins', 'ca', { admin: 100 }),
        account('mine', 'cm', { m1: 100 }),
        account('ours', 'cj', { admin: 50, m1: 50 }),
      ],
    });
    for (const [id, symbol] of [
      ['ca', 'THEIRS'],
      ['cm', 'MINE'],
      ['cj', 'JOINT'],
    ]) {
      store.sources.put({ id, providerId: 'snaptrade', label: 'Broker' });
      store.sources.putDetails(id, details(symbol));
    }
    const admin = { id: 'admin', role: 'admin', mode: 'household' };
    const member = { id: 'm1', role: 'member', mode: 'me' };
    const analytics = createAnalytics(store, { today: () => '2026-04-01' });
    // What each person's own holdings list shows (read independently of the filter): the keys the client looks up.
    const shown = viewer =>
      asViewer(viewer, () => {
        const insights = analytics.insights({ from: '2026-01-01', to: '2026-04-01' }).accounts;
        // Every account the person sees stands for itself when it lists no holdings.
        const accountKeys = store.accounts().accounts.map(a => `account:${a.id}`);
        const facts = new Set(accountKeys);
        const groups = new Set(accountKeys);
        for (const result of Object.values(insights)) {
          for (const h of result.holdings) {
            for (const key of h.metadataKeys) {
              facts.add(key);
              groups.add(key);
            }
            for (const scope of h.scopes) facts.add(scope.key);
            groups.add(h.key);
          }
        }
        return { facts, groups };
      });
    const everyone = shown(admin);
    const own = shown(member);
    const facts = { asOf: '2026-01-01', reference: 'Synthetic factsheet', sector: 'Technology' };
    store.cache.put(INSTRUMENT_KEY, {
      version: 1,
      entries: Object.fromEntries([...everyone.facts].map(key => [key, facts])),
    });
    store.cache.put(CLASSIFICATIONS_KEY, {
      version: 1,
      classifications: [{ id: 'c1', name: 'Theme', groups: [{ id: 'g1', name: 'Group', colour: '--chart-1' }] }],
      assignments: Object.fromEntries([...everyone.groups].map(key => [key, { c1: 'g1' }])),
    });
    store.cache.put(PRICE_FEEDS_KEY, { feeds: [feed('THEIRS'), feed('MINE')] });
    const endpoints = investmentsEndpoints({
      analytics,
      instruments: createInstruments(store),
      classifications: createClassifications(store),
      store,
      sources: {
        priceFeeds: { list: () => store.cache.get(PRICE_FEEDS_KEY).feeds },
        // Hand-added holdings as each viewer sees them.
        holdings: {
          entries: () =>
            currentViewer()?.id === 'm1'
              ? [{ symbol: 'MINE', currency: 'USD' }]
              : [
                  { symbol: 'MINE', currency: 'USD' },
                  { symbol: 'THEIRS', currency: 'USD' },
                ],
        },
      },
    });
    const instruments = viewer => asViewer(viewer, () => endpoints.get['/api/instruments']());
    const classifications = viewer => asViewer(viewer, () => endpoints.get['/api/classifications']());
    const feeds = viewer => asViewer(viewer, () => endpoints.post['/api/holdings/feeds']()).feeds;
    const sorted = keys => [...keys].sort();
    assert.ok(
      [...own.facts].some(key => key.includes('JOINT')),
      'the joint holding is the member’s too',
    );
    assert.ok(![...own.facts, ...own.groups].some(key => key.includes('THEIRS')));
    assert.deepEqual(sorted(Object.keys(instruments(member).entries)), sorted(own.facts));
    assert.deepEqual(sorted(Object.keys(instruments(admin).entries)), sorted(everyone.facts));
    assert.deepEqual(sorted(Object.keys(classifications(member).assignments)), sorted(own.groups));
    assert.deepEqual(sorted(Object.keys(classifications(admin).assignments)), sorted(everyone.groups));
    // A member can't save these, so gets no revision to save with; the admin does.
    assert.equal(instruments(member).revision, undefined);
    assert.equal(classifications(member).revision, undefined);
    assert.equal(typeof instruments(admin).revision, 'string');
    // The groups themselves are the household's: everyone sees them.
    assert.equal(classifications(member).classifications.length, 1);
    assert.deepEqual(
      feeds(member).map(f => [f.symbol, f.feed.url]),
      [['MINE', 'https://prices.example.com']],
    );
    assert.deepEqual(
      feeds(admin).map(f => f.symbol),
      ['THEIRS', 'MINE'],
    );
  });
});
