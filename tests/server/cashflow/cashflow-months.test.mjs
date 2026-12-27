// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Income and spending per month for the trend chart: one row per month, transfers not counted.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createHandler } from '../../../server/http/handler.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { client } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

test('monthly cash flow covers the last months and ignores transfers', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-months-'));
  const store = createStore(dir); // starts with the sample workspace (six months of transactions)
  const fx = createFX(store, { fetchImpl: async () => new Response('{}', { status: 503 }) });
  const call = client(createHandler(store, null, createSources(store, { fx }), fx));
  try {
    const { status, json } = await call('/api/cashflow/months', {
      host: '127.0.0.1',
      body: { currency: 'EUR', months: 12 },
    });
    assert.equal(status, 200);
    assert.equal(json.length, 12);
    assert.match(json.at(-1).month, /^\d{4}-\d{2}$/);
    const withData = json.filter(m => m.income > 0);
    assert.ok(withData.length >= 5, 'sample data spans several months');
    // Salary is the only income; the card repayment and top-up are transfers, not spending.
    for (const m of withData) {
      assert.equal(m.income, 4200);
      assert.ok(m.spending > 1000 && m.spending < 2500, `spending ${m.spending}`);
    }
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('a month with a payment no exchange rate converts is unknown on its own, not a failure', async () => {
  await withStore(async store => {
    // No rates at all: in dollars, every month with sample payments (in euros) is unknown, and the answer still comes.
    const fx = createFX(store, { fetchImpl: async () => new Response('{}', { status: 503 }) });
    const call = client(createHandler(store, null, createSources(store, { fx }), fx));
    const { status, json } = await call('/api/cashflow/months', {
      host: '127.0.0.1',
      body: { currency: 'USD', months: 6 },
    });
    assert.equal(status, 200);
    const unknown = json.filter(m => m.unconverted > 0);
    assert.ok(unknown.length >= 3, 'sample months are unknown in dollars');
    for (const m of unknown) {
      assert.deepEqual([m.income, m.spending, m.usualIncome, m.usualSpending], [null, null, null, null]);
    }
  });
});

test('explaining a month: each account’s usual over the months asked adds up to those months’ average', async () => {
  await withStore(async store => {
    const fx = createFX(store, { fetchImpl: async () => new Response('{}', { status: 503 }) });
    const call = client(createHandler(store, null, createSources(store, { fx }), fx));
    const months = (await call('/api/cashflow/months', { host: '127.0.0.1', body: { currency: 'EUR', months: 12 } }))
      .json;
    const known = months.filter(m => m.income || m.spending);
    const [before, asked] = [known.slice(-4, -1), known.at(-1)];
    const end = new Date(Number(asked.month.slice(0, 4)), Number(asked.month.slice(5, 7)), 0).getDate();
    const { status, json } = await call('/api/cashflow/explain', {
      host: '127.0.0.1',
      body: {
        currency: 'EUR',
        from: `${asked.month}-01`,
        to: `${asked.month}-${end}`,
        usual: [...before.map(m => m.month), 'not a month'],
      },
    });
    assert.equal(status, 200);
    const sum = key => json.usual.reduce((s, u) => s + u[key], 0);
    const average = key => before.reduce((s, m) => s + m[key], 0) / before.length;
    assert.ok(Math.abs(sum('income') - average('income')) < 0.01);
    assert.ok(Math.abs(sum('spending') - average('spending')) < 0.01);
    // Without months asked, no usual.
    const plain = await call('/api/cashflow/explain', {
      host: '127.0.0.1',
      body: { currency: 'EUR', from: `${asked.month}-01`, to: `${asked.month}-${end}` },
    });
    assert.equal(plain.json.usual, undefined);
  });
});
