// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Starting with one's own data: the sample goes, and nothing that isn't only the sample's goes with it.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { loadConfig } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { createMonthlyPlan, isSamplePlan } from '../../../server/planning/monthlyplan.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { client } from '../../lib/http.mjs';

const PASSWORD = 'synthetic horse battery';

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-startfresh-'));
  const store = createStore(dir); // a new store holds the sample
  const config = loadConfig({ OLVOS_URL: 'https://olvos.example.com', OLVOS_PASSWORD: PASSWORD });
  const fx = createFX(store, { fetchImpl: async () => new Response('', { status: 503 }) });
  const call = client(createHandler(store, null, createSources(store, { fx }), fx, config));
  const res = await call('/api/auth/login', { body: { password: PASSWORD } });
  const as = { cookie: res.cookie.split(';')[0] };
  return { store, call, as, close: () => (store.close(), rm(dir, { recursive: true, force: true })) };
}

const leave = async (store, call, as) => {
  const { rows, accounts } = (await call('/api/workspace/rows', as)).json;
  return call('/api/workspace/sample/leave', { body: { accounts, rows }, ...as });
};

/** Everything the app keeps about someone's money beside the accounts, each person's own copy included. */
const WORK = [
  'monthlyPlan',
  'budgets',
  'goals',
  'events',
  'contributionLimits',
  'allocation',
  'allocation-holding',
  'allocation-strategies-v1',
  'allocation-classification:custom',
  'classifications-v1',
  'instrument-facts-v1',
  'manual-price-feeds-v1',
  'planning-profile-v1',
  'planning-projection-v1',
  'planning-scenarios-v1',
  'planning-life-events-v1',
  'planned-transfers-v1',
  'timeline-notes-v1',
  'holding-notes-v1',
  'month-reviews-v1',
  'recurringEdits',
  'savedReports',
  'snapshots',
  'watchlist-v1',
  'assistant-threads-v1',
  'listing-signals-v3',
].flatMap(id => [id, `${id}@sam`]);

test('real planning data, members’ included, outlives exploring the sample', async () => {
  const { store, call, as, close } = await setup();
  try {
    await leave(store, call, as);
    const plan = {
      currency: 'EUR',
      lines: [{ name: 'Real fund', symbol: 'VOO', perBuy: 100, every: 'month', day: 1 }],
    };
    assert.equal((await call('/api/plan/save', { body: plan, ...as })).status, 200);
    const limits = { currency: 'EUR', limits: { Groceries: '250' } };
    assert.equal((await call('/api/budgets/save', { body: limits, ...as })).status, 200);
    for (const id of WORK) if (!store.cache.get(id)) store.cache.put(id, { real: id });
    for (const id of ['settings', 'preferences-v1', 'preferences-v1@sam']) store.cache.put(id, { kept: id });
    const before = JSON.stringify(store.backup.snapshot().cache);
    const loaded = await call('/api/workspace/sample/load', { body: {}, ...as });
    assert.equal(loaded.json.demo, true);
    const left = await leave(store, call, as);
    assert.deepEqual([left.json.demo, left.json.accounts, left.json.undoToken], [false, [], undefined]);
    assert.equal(JSON.stringify(store.backup.snapshot().cache), before);
    assert.deepEqual(
      (await call('/api/plan', { body: { currency: 'EUR' }, ...as })).json.rows.map(row => row.name),
      ['Real fund'],
    );
  } finally {
    await close();
  }
});

test('leaving the sample clears what is the sample’s alone, also as an earlier version kept it', async () => {
  const { store, call, as, close } = await setup();
  try {
    assert.equal((await call('/api/plan/log', { body: { lineId: 'sample-bitcoin', amount: 40 }, ...as })).status, 200);
    store.cache.put('samplePlan', { log: {} });
    store.cache.put('samplePlan@sam', { real: true });
    assert.equal((await leave(store, call, as)).status, 200);
    assert.deepEqual((await call('/api/plan', { body: { currency: 'EUR' }, ...as })).json.rows, []);
    assert.deepEqual(
      ['samplePlan', 'monthlyPlan', 'samplePlan@sam'].map(id => store.cache.get(id)),
      [null, null, { real: true }],
    );
    assert.equal(store.transactions.count(), 0, 'and its transactions with its accounts');
  } finally {
    await close();
  }
});

test('a plan that can’t be told from a real one stays', async () => {
  const { store, close } = await setup();
  try {
    createMonthlyPlan(store).log({ lineId: 'sample-bitcoin', amount: 40 });
    const sample = store.cache.get('monthlyPlan');
    const [first, ...rest] = sample.lines;
    assert.equal(isSamplePlan(sample), true);
    assert.equal(isSamplePlan({ ...sample, lines: rest.map(line => ({ ...line, startMonth: '2020-01' })) }), true);
    for (const plan of [
      null,
      { ...sample, lines: [] },
      { ...sample, lines: [{ ...first, perBuy: 10 }, ...rest] },
      { ...sample, lines: [...sample.lines, { ...first, id: 'own' }] },
      { ...sample, history: [{ until: '2026-09', lines: [] }] },
      { ...sample, split: 500 },
    ]) {
      assert.equal(isSamplePlan(plan), false, JSON.stringify(plan));
    }
  } finally {
    await close();
  }
});

test('once the sample is left, leaving it again from another page clears nothing', async () => {
  const { store, call, as, close } = await setup();
  try {
    await leave(store, call, as);
    store.cache.put('budgets', { made: 'with real data' });
    const again = await leave(store, call, as);
    assert.equal(again.status, 200);
    assert.deepEqual(store.cache.get('budgets'), { made: 'with real data' });
  } finally {
    await close();
  }
});
