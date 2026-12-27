// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Latest prices for holdings: listings tried, what counts as a price, caching, and turning them off.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { loadConfig } from '../../../server/config.mjs';
import { createPrices, listings, normalizeQuote, pricesAllowed } from '../../../server/markets/prices.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { createStatements } from '../../../server/sources/statements.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';

const NOW = new Date('2026-10-30T12:00:00Z');
const at = (iso = '2026-10-29T20:00:00Z') => Date.parse(iso) / 1000;
// Synthetic quote responses in the provider's shape (not real market data).
const chart = (symbol, currency, price, time = at()) => ({
  chart: { result: [{ meta: { symbol, currency, regularMarketPrice: price, regularMarketTime: time } }] },
});
function market(quotes, calls = []) {
  return async url => {
    const symbol = decodeURIComponent(new URL(url).pathname.split('/').pop());
    calls.push(symbol);
    if (quotes === 'offline') throw new Error('offline');
    const q = quotes[symbol];
    return q ? new Response(JSON.stringify(q)) : new Response('{}', { status: 404 });
  };
}
async function setup(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-prices-')),
    store = createStore(dir);
  try {
    await fn(store);
  } finally {
    store.close();
    await rm(dir, { force: true, recursive: true });
  }
}

test('quotes: minor units, stale or odd responses are no price', () => {
  assert.deepEqual(normalizeQuote(chart('EXA.L', 'GBp', 52422.5), NOW), {
    symbol: 'EXA.L',
    price: '524.225',
    currency: 'GBP',
    date: '2026-10-29',
  });
  assert.equal(normalizeQuote(chart('EXA', 'USD', -1), NOW), null);
  assert.equal(normalizeQuote(chart('EXA', 'XYZ', 10), NOW), null);
  assert.equal(
    normalizeQuote(chart('EXA', 'USD', 10, at('2026-08-01T00:00:00Z')), NOW),
    null,
    'delisted: last price months ago',
  );
  assert.equal(normalizeQuote({ chart: { result: null } }, NOW), null);
});

test('listings follow the currency a holding is held in', () => {
  assert.deepEqual(listings('exa', 'USD'), ['EXA', 'EXA.L']);
  assert.deepEqual(listings('EXA', 'EUR').slice(0, 2), ['EXA.DE', 'EXA.AS']);
  assert.deepEqual(listings('EXA.MI', 'EUR'), ['EXA.MI']);
  assert.deepEqual(listings('bad symbol!', 'USD'), []);
  // A coin against the currency asked for is one market: no exchange suffixes. A share class with a dash is not one.
  assert.deepEqual(listings('btc-eur', 'EUR'), ['BTC-EUR']);
  assert.deepEqual(listings('BTC-USD', 'USD'), ['BTC-USD']);
  assert.deepEqual(listings('BTC-USD', 'EUR').slice(0, 1), ['BTC-USD.DE']);
  assert.deepEqual(listings('BRK-B', 'USD'), ['BRK-B', 'BRK-B.L']);
});

test('prices: same-currency listing, cached, missing remembered, offline keeps the last price', async () =>
  setup(async store => {
    const calls = [];
    let quotes = { EXA: chart('EXA', 'USD', 10), 'EXB.DE': chart('EXB.DE', 'EUR', 20), EXB: chart('EXB', 'USD', 99) };
    let clock = NOW;
    const prices = createPrices(store, { fetchImpl: (...a) => market(quotes, calls)(...a), now: () => clock });
    assert.equal((await prices.quote('EXA', 'USD')).price, '10');
    // EUR holding: the US listing is skipped, the euro listing is used.
    assert.equal((await prices.quote('EXB', 'EUR')).symbol, 'EXB.DE');
    assert.equal(await prices.quote('NOPE', 'USD'), null);
    const before = calls.length;
    await prices.quote('EXA', 'USD');
    await prices.quote('NOPE', 'USD');
    assert.equal(calls.length, before, 'fresh prices and known misses are not asked again');
    clock = new Date(NOW.getTime() + 13 * 3_600_000);
    quotes = 'offline';
    assert.equal((await prices.quote('EXA', 'USD')).price, '10', 'offline: keep the last known price');
    assert.deepEqual(Object.keys(await prices.quotes(['EXA', 'EXA', 'NOPE'], 'USD')), ['EXA']);
  }));

test('one failed lookup stops live lookups for the batch, so imports never wait on a dead network', async () =>
  setup(async store => {
    const calls = [];
    const prices = createPrices(store, { fetchImpl: market('offline', calls), now: () => NOW });
    assert.deepEqual(await prices.quotes(['EXA', 'EXB', 'EXC'], 'EUR'), {});
    assert.equal(calls.length, 1);
  }));

test('prices can be turned off by the server or in Settings', async () =>
  setup(async store => {
    const calls = [];
    const config = loadConfig({ OLVOS_PRICES: 'off', DATA_DIR: 'data' });
    assert.equal(config.prices, false);
    assert.equal(pricesAllowed(config, store), false);
    assert.equal(pricesAllowed({ prices: true }, store), true);
    store.cache.put('settings', { prices: false });
    assert.equal(pricesAllowed({ prices: true }, store), false);
    const prices = createPrices(store, { fetchImpl: market({}, calls), enabled: () => false });
    assert.equal(await prices.quote('EXA', 'USD'), null);
    assert.equal(calls.length, 0, 'nothing is contacted when off');
  }));

const CSV = [
  'Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate',
  '2026-01-02T09:00:00.000Z,,CASH TOP-UP,,,USD 1000,USD,1',
  '2026-01-03T14:30:00.000Z,EXA,BUY - MARKET,10,USD 50,USD 500,USD,1',
  '2026-01-04T14:30:00.000Z,EXZ,BUY - MARKET,1,USD 100,USD 100,USD,1',
].join('\n');

test('statement holdings are valued at market when priced, at cost otherwise, and repriced on schedule', async () =>
  setup(async store => {
    store.save(emptyWorkspace());
    let clock = NOW;
    let price = 60;
    let on = true;
    const prices = createPrices(store, {
      enabled: () => on,
      fetchImpl: async url => market({ EXA: chart('EXA', 'USD', price, clock.getTime() / 1000 - 3600) })(url),
      now: () => clock,
    });
    const sources = createSources(store, {
      fx: { toEUR: async () => ({ fx: '0.9', fxDate: '2026-10-29' }) },
      prices,
      now: () => clock,
    });
    const statements = createStatements(store);
    const c = await sources.connect({ providerId: 'revolut', label: 'Stocks', currency: 'USD' });
    const preview = await statements.preview({
      archiveId: c.archiveId,
      fileName: 's.csv',
      content: Buffer.from(CSV).toString('base64'),
    });
    await sources.rebuild(statements.apply({ previewId: preview.id }).archiveId);
    const account = () => store.accounts().accounts[0];
    // Cash 400 + EXA 10 × 60 at market + EXZ (no price) at cost 100.
    assert.equal(account().amount, '1100.00');
    assert.equal(account().source.atCost, true, 'one holding is still at cost');
    assert.equal(account().source.pricedAt, '2026-10-30');
    const details = await sources.details({ connectionId: c.id });
    const exa = details.positions.find(p => p.symbol === 'EXA');
    assert.equal(exa.pnl, '100.00');
    assert.equal(exa.price, '60');
    assert.equal(details.positions.find(p => p.symbol === 'EXZ').pnl, null);

    assert.deepEqual(await sources.reprice(), [], 'fresh: nothing to do');
    const imported = store.sources.get(c.id).lastAppliedAt;
    clock = new Date(NOW.getTime() + 13 * 3_600_000);
    price = 70;
    assert.deepEqual(await sources.reprice(), [c.id]);
    assert.equal(account().amount, '1200.00');
    assert.equal(store.sources.get(c.id).lastAppliedAt, imported, 'repricing is not an import');
    assert.match(store.sources.runs(c.id)[0].message, /1 holding still at cost/);

    // Turned off in Settings: back to cost straight away, and no more price updates.
    on = false;
    assert.deepEqual(await sources.reprice(), []);
    await sources.reprice({ maxAgeMs: 0, force: true });
    assert.equal(account().amount, '1000.00');
    assert.equal(account().source.pricedAt, undefined);
  }));

test('a batch looks up a hundred symbols; kept prices cost nothing and the rest keep their last one', async () =>
  setup(async store => {
    const calls = [];
    const symbols = Array.from({ length: 103 }, (_, i) => `SY${i}`);
    const fetchImpl = market(Object.fromEntries(symbols.map(s => [s, chart(s, 'USD', 10)])), calls);
    let clock = NOW;
    const prices = createPrices(store, { fetchImpl, now: () => clock });
    assert.equal(Object.keys(await prices.quotes(symbols, 'USD')).length, 100);
    assert.equal(Object.keys(await prices.quotes(symbols, 'USD')).length, 103, 'the last three are asked next time');
    clock = new Date(NOW.getTime() + 13 * 3_600_000);
    calls.length = 0;
    assert.equal(Object.keys(await prices.quotes(symbols, 'USD')).length, 103, 'three keep the price they had');
    assert.equal(new Set(calls).size, 100);
  }));

test('one source that can’t be repriced doesn’t keep the others at yesterday’s prices', async () =>
  setup(async store => {
    store.save(emptyWorkspace());
    let clock = NOW;
    let failures = 0;
    const prices = createPrices(store, {
      fetchImpl: async url => market({ EXA: chart('EXA', 'USD', 60, clock.getTime() / 1000 - 3600) })(url),
      now: () => clock,
    });
    const sources = createSources(store, {
      fx: { toEUR: async () => ({ fx: '0.9', fxDate: '2026-10-29' }) },
      prices,
      now: () => clock,
    });
    const statements = createStatements(store);
    for (const label of ['One', 'Two']) {
      const c = await sources.connect({ providerId: 'revolut', label, currency: 'USD' });
      const content = Buffer.from(CSV).toString('base64');
      const preview = await statements.preview({ archiveId: c.archiveId, fileName: 's.csv', content });
      await sources.rebuild(statements.apply({ previewId: preview.id }).archiveId);
    }
    const { compose } = store.history;
    store.history.compose = id => {
      if (failures-- > 0) throw Error('synthetic fault');
      return compose(id);
    };
    clock = new Date(NOW.getTime() + 13 * 3_600_000);
    failures = 1;
    const errors = [];
    const done = await sources.reprice({ onError: (connection, error) => errors.push([connection.id, error.message]) });
    assert.equal(done.length, 1);
    assert.equal(errors.length, 1);
    assert.notEqual(errors[0][0], done[0]);
  }));

test('a symbol with a session mark is the US listing itself: no other market is tried for it', async () => {
  assert.deepEqual(listings('abc.rth', 'USD'), ['ABC']);
  assert.deepEqual(listings('ABC.24-7', 'USD'), ['ABC']);
  assert.deepEqual(listings('ABC', 'USD'), ['ABC', 'ABC.L'], 'a bare symbol may still be found elsewhere');
  assert.deepEqual(listings('ABC.NV', 'EUR'), ['ABC.AS']);
});
