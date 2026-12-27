// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Cached reads must never outlive a write, and failures are never remembered.
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

import { createHandler } from '../../../server/http/handler.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { createReadCache } from '../../../server/storage/readcache.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { syntheticFetch } from '../../fixtures/providers.mjs';
import { localClient } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

function counted(options = {}) {
  let revision = 1;
  let calls = 0;
  let time = 0;
  const cache = createReadCache({ revision: () => revision, now: () => time, ...options });
  return {
    cache,
    read: key => cache.run(key, async () => `${key}:${++calls}`),
    write: () => revision++,
    advance: ms => (time += ms),
    calls: () => calls,
  };
}

test('a repeat read is served once, until anything is written', async () => {
  const { read, write, calls } = counted();
  assert.equal(await read('a'), 'a:1');
  assert.equal(await read('a'), 'a:1');
  write();
  assert.equal(await read('a'), 'a:2');
  assert.equal(calls(), 2);
});

test('entries expire, and different keys stay apart', async () => {
  const { read, advance } = counted();
  await read('a');
  assert.equal(await read('b'), 'b:2');
  advance(5 * 60_000);
  assert.equal(await read('a'), 'a:3');
});

test('identical reads at the same time share one computation', async () => {
  const { read, calls } = counted();
  assert.deepEqual(await Promise.all([read('a'), read('a')]), ['a:1', 'a:1']);
  assert.equal(calls(), 1);
});

test('failures are not remembered', async () => {
  const { cache } = counted();
  await assert.rejects(
    cache.run('a', async () => {
      throw Error('synthetic failure');
    }),
    /synthetic failure/,
  );
  assert.equal(await cache.run('a', async () => 'worked'), 'worked');
  // One that fails before it waits for anything, too.
  await assert.rejects(
    cache.run('b', () => {
      throw Error('failed at once');
    }),
    /failed at once/,
  );
  assert.equal(await cache.run('b', async () => 'worked'), 'worked');
});

test('a result is not kept when a write lands while it is computed', async () => {
  const { cache, write } = counted();
  await cache.run('a', async () => {
    write();
    return 'old';
  });
  assert.equal(await cache.run('a', async () => 'new'), 'new');
});

test('memory stays bounded, dropping the least recently used first', async () => {
  const { read, calls } = counted({ maxBytes: 12 });
  await read('a');
  await read('b');
  await read('a');
  await read('c');
  await read('d');
  await read('e');
  assert.equal(calls(), 5);
  assert.equal(await read('a'), 'a:1');
  assert.equal(await read('b'), 'b:6');
});

test('the database revision sees every write, from this process and from another', async () => {
  await withStore((store, dir) => {
    const before = store.dataRevision();
    assert.equal(store.dataRevision(), before, 'reading changes nothing');
    store.cache.put('settings', { note: 'synthetic' });
    const afterOwnWrite = store.dataRevision();
    assert.notEqual(afterOwnWrite, before);
    const other = new DatabaseSync(join(dir, 'olvos.sqlite'));
    other.exec(`INSERT INTO cache VALUES('elsewhere','{}')`);
    other.close();
    assert.notEqual(store.dataRevision(), afterOwnWrite);
  });
});

test('API reads show a change at once, and erasing leaves nothing behind', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-test-'));
  const store = createStore(dir);
  // Exchange rates from the synthetic fixture: no test reaches the network.
  const handle = createHandler(store, null, undefined, createFX(store, { fetchImpl: syntheticFetch }));
  const send = localClient(handle);
  const post = async (path, body) => (await send(path, body)).text;
  try {
    const account = {
      id: 'a',
      name: 'Savings',
      institution: 'Manual',
      kind: 'Cash',
      currency: 'EUR',
      amount: '1.00',
      fx: '1',
      asOf: '2026-10-01',
      fxDate: '2026-10-01',
    };
    store.save({ version: 1, demo: false, accounts: [account], transactions: [] });
    const query = { from: '2026-10-01', to: '2026-10-31', currency: 'EUR' };
    const empty = await post('spending', query);
    assert.equal(await post('spending', query), empty);
    store.transactions.insert([
      {
        id: 't',
        date: '2026-10-05',
        description: 'Synthetic shop',
        amount: '12.00',
        kind: 'Expense',
        category: 'Shopping',
        accountId: 'a',
      },
    ]);
    const after = await post('spending', query);
    assert.notEqual(after, empty);
    await post('erase', { confirm: 'ERASE' });
    assert.ok(!(await post('spending', query)).includes('Shopping'));
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('the revision answers are kept under: writes no answer depends on, and saying the same again, leave it alone', async () => {
  await withStore(store => {
    store.cache.put('goals-v1', { goals: [] });
    const start = store.dataRevision();
    // An outside answer kept for a market page, a headline list, a logo: no figure is worked out from these.
    store.cache.put('market-spark:v1:ACME', { quote: { price: 1 }, fetchedAt: '2026-11-02T12:00:00Z' });
    store.cache.put('market-chart:v3:ACME:1y', { chart: [], fetchedAt: '2026-11-02T12:00:00Z' });
    store.cache.put('news:v1:sample:ACME', { items: [], fetchedAt: '2026-11-02T12:00:00Z' });
    store.logos.put('asset:ACME', {
      type: 'image/png',
      bytes: Buffer.from([1, 2, 3]),
      fetchedAt: '2026-11-02T12:00:00Z',
    });
    assert.equal(store.dataRevision(), start);
    assert.deepEqual(store.cache.get('market-spark:v1:ACME').quote, { price: 1 }, 'they are kept all the same');
    // The same value again writes nothing.
    store.cache.put('goals-v1', { goals: [] });
    assert.equal(store.dataRevision(), start);
    // Anything else counts: the person's own data, a holding's price, a rate.
    store.cache.put('goals-v1', { goals: [{ id: 'a' }] });
    const next = store.dataRevision();
    assert.notEqual(next, start);
    store.cache.put('price:v2:ACME', { price: '2' });
    assert.notEqual(store.dataRevision(), next);
    // Keys that look alike but feed figures (a listing's name, a holding's facts, a later version of a key) count.
    for (const id of [
      'isin-name:v1:XX0000000001',
      'market-listing:v2:ACME',
      'market-facts:v2:ACME',
      'news-tones-v10',
    ]) {
      const before = store.dataRevision();
      store.cache.put(id, { any: 1 });
      assert.notEqual(store.dataRevision(), before, id);
    }
  });
});

test('only the market, news and update modules keep what is set apart: nothing that works figures out reads it', async () => {
  const dir = new URL('../../../server/', import.meta.url);
  const allowed = new Set([
    'markets/markets.mjs',
    'markets/news.mjs',
    'operations/updates.mjs',
    'assistant/readprojections.mjs',
    'storage/store.mjs',
  ]);
  const marks = [
    'market-chart:',
    'market-spark:',
    'market-search:',
    'market-details:',
    'news:v1:',
    'news-tone:',
    'news-tones-v1',
    'update-check-v1',
    'TONES_KEY',
    'UPDATE_KEY',
  ];
  for (const file of (await readdir(dir, { recursive: true })).filter(f => f.endsWith('.mjs'))) {
    if (allowed.has(file)) continue;
    const code = await readFile(new URL(file, dir), 'utf8');
    for (const mark of marks) {
      assert.ok(!code.includes(mark), `${file} mentions ${mark}: a write set apart must not feed a remembered answer`);
    }
  }
});
