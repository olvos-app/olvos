// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// /api/benchmark in the reporting currency when the benchmark's first day had no reference rate published (a bank
// holiday): the last rate before it is used. Synthetic data only.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadConfig } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { client } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const PASSWORD = 'synthetic horse battery';

test('a benchmark that starts on a day without published rates is still converted, from the rate before it', async () => {
  await withStore(async store => {
    store.save({ version: 1, demo: false, accounts: [], transactions: [] });
    const config = loadConfig({ OLVOS_URL: 'https://olvos.example.com', OLVOS_PASSWORD: PASSWORD });
    // The rate provider published on the 24th and the 29th, none on the 26th, and answers only from the day asked for.
    const published = [
      { date: '2025-12-24', rate: 1.2 },
      { date: '2025-12-29', rate: 1.25 },
    ];
    const asked = [];
    const fx = createFX(store, {
      fetchImpl: async url => {
        const from = new URL(url).searchParams.get('from');
        if (!from) return new Response('', { status: 503 });
        asked.push(from);
        return Response.json(
          published.filter(row => row.date >= from).map(row => ({ ...row, base: 'EUR', quote: 'USD' })),
        );
      },
    });
    const sources = createSources(store, { fx });
    sources.benchmark = () => ({
      status: 'ready',
      rows: [
        { date: '2025-12-26', close: '120', adjClose: '120' },
        { date: '2025-12-29', close: '125', adjClose: '125' },
      ],
    });
    const call = client(createHandler(store, null, sources, fx, config));
    const login = await call('/api/auth/login', { body: { password: PASSWORD }, ip: '10.0.0.3' });
    const as = { cookie: login.cookie.split(';')[0], ip: '10.0.0.3' };
    const res = await call('/api/benchmark', {
      body: { symbol: 'URTH', currency: 'USD', reporting: 'EUR', from: '2025-12-26' },
      ...as,
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.currency, 'EUR');
    // 120 dollars at 1.2 to the euro on the 26th (the 24th's rate), 125 at 1.25 on the 29th.
    assert.deepEqual(
      res.json.rows.map(row => Number(row.adjClose)),
      [100, 100],
    );
    // Asked from a week before the first day, so the rate before a holiday is among those fetched.
    assert.ok(asked.includes('2025-12-19'), `asked from ${asked}`);
  });
});
