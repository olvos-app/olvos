// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A new server has no exchange rates kept yet: the first figures wait for them once, and still answer without them.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadConfig } from '../../server/config.mjs';
import { createFX } from '../../server/markets/fx.mjs';
import { createLogger } from '../../server/operations/log.mjs';
import { createMetrics } from '../../server/operations/metrics.mjs';
import { createServices } from '../../server/services.mjs';
import { demoWorkspace } from '../../shared/app/seed.mjs';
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
