// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A new server has no exchange rates kept yet: the first figures wait for them once, and still answer without them.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asViewer } from '../../server/access/viewer.mjs';
import { loadConfig } from '../../server/config.mjs';
import { createFX } from '../../server/markets/fx.mjs';
import { createLogger } from '../../server/operations/log.mjs';
import { createMetrics } from '../../server/operations/metrics.mjs';
import { createServices } from '../../server/services.mjs';
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { metrics } from '../../shared/core/domain.mjs';
import { withStore } from '../lib/store.mjs';

/** Services over the sample (dollar investments), and how often today's rates were asked for. */
const fresh = (answer, run) =>
  withStore(async store => {
    store.save(demoWorkspace());
    let asked = 0;
    const fetchImpl = async url => {
      if (!new URL(url).searchParams.has('from')) asked += 1;
      return answer();
    };
    const services = createServices(store, {
      sources: null,
      fx: createFX(store, { fetchImpl }),
      config: loadConfig({ OLVOS_PRICES: 'off', OLVOS_LOGOS: 'off' }),
      logger: createLogger({ level: 'error', write() {} }),
      meter: createMetrics(),
    });
    await run({ store, services, asked: () => asked });
  });
const today = new Date().toISOString().slice(0, 10);

test('the first figures of a new server already have today’s rates, asked for once', () =>
  fresh(
    () => Response.json([{ base: 'EUR', quote: 'USD', date: today, rate: 1.2 }]),
    async ({ store, services, asked }) => {
      assert.equal(store.cache.get('fx-latest'), null);
      await services.pastRates('EUR');
      assert.equal(store.cache.get('fx-latest').rates.USD, '1.2');
      await services.pastRates('EUR');
      assert.equal(asked(), 1);
    },
  ));

test('with the rate service out of reach the figures still answer, and it is left alone', () =>
  fresh(
    () => {
      throw new TypeError('fetch failed');
    },
    async ({ services, asked }) => {
      assert.equal(await services.pastRates('EUR'), undefined);
      await services.pastRates('EUR');
      assert.equal(asked(), 1);
    },
  ));

test('two people opening a new server at once each get the past rates their own payments need', () =>
  withStore(async store => {
    const account = (id, owner) => ({
      ...{ id, name: id, institution: 'Example', kind: 'Cash', currency: 'USD', amount: '100.00', fx: '1' },
      ...{ asOf: '2026-03-20', fxDate: '2026-03-20', owners: { [owner]: 100 } },
    });
    const payment = (accountId, date) => ({
      ...{ id: `${accountId}-1`, accountId, date, kind: 'Expense', amount: '10.00' },
      ...{ category: 'Shopping', description: 'Example' },
    });
    store.save({
      version: 1,
      demo: false,
      accounts: [account('old', 'admin'), account('new', 'member')],
      transactions: [payment('old', '2020-01-02'), payment('new', '2026-03-02')],
    });
    let answer;
    const waiting = new Promise(resolve => (answer = resolve));
    const rate = (date, value) => ({ base: 'EUR', quote: 'USD', date, rate: value });
    const fetchImpl = async url => {
      const from = new URL(url).searchParams.get('from');
      if (from) return Response.json([rate('2020-01-02', 1), rate('2026-03-02', 2)].filter(r => r.date >= from));
      await waiting;
      return Response.json([rate(today, 2)]);
    };
    const services = createServices(store, {
      sources: null,
      fx: createFX(store, { fetchImpl }),
      config: loadConfig({ OLVOS_PRICES: 'off', OLVOS_LOGOS: 'off' }),
      logger: createLogger({ level: 'error', write() {} }),
      meter: createMetrics(),
    });
    const as = (id, run) => asViewer({ id, role: id, mode: 'me' }, run);
    const both = ['admin', 'member'].map(id => as(id, () => services.pastRates('EUR')));
    answer();
    const [ratesOn] = await Promise.all(both);
    const spent = as('admin', () =>
      metrics({ ...store.accounts(), transactions: store.transactions.all() }, '2020-01', { ratesOn }),
    ).spending;
    assert.equal(spent, 10, 'at the rate of its own day');
  }));
