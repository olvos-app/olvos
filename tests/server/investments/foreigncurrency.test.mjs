// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A dividend paid in another currency than its account's counts as income at the rate of its day, end to end.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createAnalytics } from '../../../server/investments/analytics.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { withStore } from '../../lib/store.mjs';

test('a synced account’s foreign-currency dividend is income, converted at its day’s rate', async () => {
  await withStore(store => {
    const account = {
      ...demoWorkspace().accounts.find(a => a.id === 'ibkr'),
      id: 'broker',
      name: 'Synthetic broker',
      currency: 'USD',
      amount: '1100.00',
      source: { providerId: 'sample', connectionId: 'sample', externalAccountId: 'one', asOf: '2026-03-31T09:00:00Z' },
    };
    store.save({ version: 1, demo: false, accounts: [account], transactions: [] });
    store.sources.put({ id: 'sample', providerId: 'sample' }, {});
    store.sources.putDetails('sample', {
      version: 1,
      fetchedAt: '2026-03-31T09:00:00Z',
      positions: [],
      trades: [],
      copies: [],
      activities: [
        {
          date: '2026-03-10T12:00:00Z',
          kind: 'Dividend',
          amount: '50.00',
          currency: 'EUR',
          description: 'Synthetic NV',
        },
      ],
      balances: [
        { date: '2026-02-28', accounts: [{ currency: 'USD', total: '1000.00', invested: '0', pnl: '0', cash: '0' }] },
        { date: '2026-03-31', accounts: [{ currency: 'USD', total: '1100.00', invested: '0', pnl: '0', cash: '0' }] },
      ],
      coverage: { activityFrom: '2026-03-01', activityTo: '2026-03-31' },
      warnings: [],
    });
    const analytics = createAnalytics(store, { today: () => '2026-04-01' });
    assert.deepEqual(analytics.movementCurrencies(), ['EUR'], 'past rates are fetched for the dividend’s currency too');

    const asked = [];
    const ratesOn = day => {
      asked.push(day);
      return { EUR: '1', USD: day === '2026-03-10' ? '1.10' : '1.50' };
    };
    const change = analytics.insights({ from: '2026-03-01', to: '2026-03-31', ratesOn }).accounts.broker.change;
    assert.equal(change.income, '55.00');
    assert.ok(asked.includes('2026-03-10'), String(asked));
    assert.equal(change.unconverted, 0);
    assert.equal(change.unrealized, '45.00', 'the dividend is no longer counted as market movement');
  });
});
