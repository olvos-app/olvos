// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Market data providers: order, switches, sealed keys, the fallback chain and each keyed adapter's reading of a
// synthetic answer in that provider's shape (not real market data).
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createPrices } from '../../../server/markets/prices.mjs';
import { createProviders, PROVIDERS_KEY, readState } from '../../../server/markets/providers.mjs';
import { ADAPTERS } from '../../../server/markets/quoteproviders.mjs';
import { createStore } from '../../../server/storage/store.mjs';

const NOW = new Date('2026-10-30T12:00:00Z');
async function setup(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-providers-')),
    store = createStore(dir);
  try {
    await fn(store);
  } finally {
    store.close();
    await rm(dir, { force: true, recursive: true });
  }
}
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

test('saved choices are cleaned: unknown providers dropped, new ones join at the end', () => {
  const s = readState({ order: ['finnhub', 'nope', 'yahoo'], off: ['nope', 'yahoo'], keys: { nope: 'x', finnhub: 1 } });
  assert.deepEqual(s.order.slice(0, 2), ['finnhub', 'yahoo']);
  assert.equal(s.order.length, 10);
  assert.deepEqual(s.off, ['yahoo']);
  assert.deepEqual(s.keys, {});
});

test('keys are sealed, never listed, and switch their provider on; Yahoo is on without one', () =>
  setup(async store => {
    const providers = createProviders(store);
    assert.deepEqual(
      providers.active().map(p => p.id),
      ['yahoo', 'wikidata', 'issuers'],
    );
    const before = providers.list().find(p => p.id === 'twelvedata');
    assert.deepEqual([before.needsKey, before.hasKey, before.on], [true, false, false]);
    providers.setKey({ id: 'twelvedata', key: '  td-secret-123 ' });
    const raw = JSON.stringify(store.cache.get(PROVIDERS_KEY));
    assert.ok(!raw.includes('td-secret-123'), 'the key is stored sealed');
    assert.ok(!JSON.stringify(providers.list()).includes('td-secret-123'), 'the list never carries a key');
    assert.equal(providers.list().find(p => p.id === 'twelvedata').on, true);
    assert.deepEqual(
      providers.active().map(p => [p.id, p.apiKey]),
      [
        ['yahoo', null],
        ['wikidata', null],
        ['issuers', null],
        ['twelvedata', 'td-secret-123'],
      ],
    );
    // Order and switches.
    providers.configure({ order: ['twelvedata', 'yahoo'], off: ['yahoo', 'wikidata', 'issuers'] });
    assert.deepEqual(
      providers.active().map(p => p.id),
      ['twelvedata'],
    );
    // An opt-in provider stays off whatever the off-list says, until it is named in `on`; and goes off the same way.
    const reader = () => providers.list().find(p => p.id === 'assistant');
    assert.deepEqual([reader().optIn, reader().on, reader().switchedOff], [true, false, true]);
    providers.configure({ off: [] });
    assert.equal(reader().on, false);
    providers.configure({ on: ['assistant'] });
    assert.equal(reader().on, true);
    providers.configure({ off: ['assistant', 'yahoo'] });
    assert.equal(reader().on, true, 'the off-list does not reach an opt-in provider');
    providers.configure({ on: [] });
    assert.equal(reader().on, false);
    assert.throws(() => providers.configure({ on: ['yahoo'] }), /Unknown provider/);
    providers.configure({ off: ['yahoo', 'wikidata'] });
    assert.throws(() => providers.configure({ order: ['made-up'] }), /Unknown provider/);
    assert.throws(() => providers.setKey({ id: 'yahoo', key: 'x' }), /no key/);
    assert.throws(() => providers.setKey({ id: 'finnhub', key: 'has space' }), /exactly/);
    // A key sealed elsewhere (a backup from another server) counts as no key.
    store.cache.put(PROVIDERS_KEY, { ...store.cache.get(PROVIDERS_KEY), keys: { twelvedata: 'AAAA.BBBB.CCCC' } });
    assert.equal(providers.list().find(p => p.id === 'twelvedata').hasKey, false);
    providers.setKey({ id: 'twelvedata', key: null });
    assert.equal(providers.list().find(p => p.id === 'twelvedata').hasKey, false);
  }));

test('the chain asks the next provider when one fails or does not know a symbol, and records how each did', () =>
  setup(async store => {
    const providers = createProviders(store);
    providers.setKey({ id: 'finnhub', key: 'fh-key' });
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push(new URL(url).host);
      if (url.includes('yahoo')) throw new Error('offline');
      assert.equal(init.headers['X-Finnhub-Token'], 'fh-key', 'the key goes in a header, not the address');
      return json({ c: 182.5, t: Date.parse('2026-10-29T20:00:00Z') / 1000 });
    };
    const prices = createPrices(store, { fetchImpl, now: () => NOW, providers });
    const result = await prices.quotes(['ACME', 'BOLT'], 'USD');
    assert.deepEqual([result.ACME.price, result.ACME.provider, result.ACME.date], ['182.5', 'finnhub', '2026-10-29']);
    assert.equal(
      calls.filter(h => h.includes('yahoo')).length,
      1,
      'a provider that failed is skipped for the rest of the batch',
    );
    const status = Object.fromEntries(providers.list().map(p => [p.id, p.status]));
    assert.equal(status.yahoo.ok, false);
    assert.equal(status.finnhub.ok, true);
    // Off means never asked.
    providers.configure({ off: ['yahoo', 'finnhub'] });
    const none = createPrices(store, { fetchImpl: () => assert.fail('nothing to ask'), now: () => NOW, providers });
    assert.deepEqual(await none.quotes(['NEW'], 'USD'), {});
  }));

test('a reply that isn’t JSON never reaches the saved status', () =>
  setup(async store => {
    const providers = createProviders(store);
    providers.setKey({ id: 'finnhub', key: 'fh-key' });
    const fetchImpl = async () => new Response('private-reply is not JSON');
    const prices = createPrices(store, { fetchImpl, now: () => NOW, providers });
    assert.deepEqual(await prices.quotes(['ACME'], 'USD'), {});
    const status = Object.fromEntries(providers.list().map(p => [p.id, p.status]));
    assert.equal(status.yahoo.error, 'unavailable');
    assert.equal(status.finnhub.error, 'Unexpected answer.');
    assert.doesNotMatch(JSON.stringify(providers.list()), /private-reply/);
  }));

test('Twelve Data: listings tried by market, only the holding’s currency counts, refusals stop it', async () => {
  const asked = [];
  const fetchImpl = async url => {
    const mic = new URL(url).searchParams.get('mic_code');
    asked.push(mic);
    if (mic === 'XETR') return json({ status: 'error', code: 404, message: 'not found' });
    return json({ symbol: 'VWCE', currency: 'EUR', close: '125.00', datetime: '2026-10-29' });
  };
  assert.deepEqual(await ADAPTERS.twelvedata({ symbol: 'VWCE', currency: 'EUR', apiKey: 'k', fetchImpl }), {
    price: '125',
    currency: 'EUR',
    date: '2026-10-29',
  });
  assert.deepEqual(asked, ['XETR', 'XAMS']);
  const refused = async () => json({ status: 'error', code: 401, message: 'bad key' });
  await assert.rejects(
    ADAPTERS.twelvedata({ symbol: 'X', currency: 'USD', apiKey: 'k', fetchImpl: refused }),
    /refused/,
  );
  const pence = async () => json({ currency: 'GBp', close: '7000', datetime: '2026-10-29' });
  assert.equal(await ADAPTERS.twelvedata({ symbol: 'X', currency: 'GBP', apiKey: 'k', fetchImpl: pence }), 'missing');
});

test('Alpha Vantage: latest daily close, no price for London, rate limit is an outage', async () => {
  const series = {
    'Time Series (Daily)': { '2026-10-28': { '4. close': '7010.0' }, '2026-10-29': { '4. close': '7020.0' } },
  };
  let asked;
  const ok = async url => {
    asked = new URL(url).searchParams.get('symbol');
    return json(series);
  };
  assert.deepEqual(await ADAPTERS.alphavantage({ symbol: 'SYN', currency: 'EUR', apiKey: 'k', fetchImpl: ok }), {
    price: '7020',
    currency: 'EUR',
    date: '2026-10-29',
  });
  assert.equal(asked, 'SYN.DEX');
  // Some London listings are quoted in pounds, most in pence, and the answer doesn't say.
  assert.equal(await ADAPTERS.alphavantage({ symbol: 'SYN', currency: 'GBP', apiKey: 'k', fetchImpl: ok }), 'missing');
  assert.equal(
    await ADAPTERS.alphavantage({ symbol: 'X', currency: 'JPY', apiKey: 'k', fetchImpl: ok }),
    'missing',
    'not covered',
  );
  const limited = async () => json({ Information: 'rate limit' });
  await assert.rejects(
    ADAPTERS.alphavantage({ symbol: 'X', currency: 'USD', apiKey: 'k', fetchImpl: limited }),
    /Rate limit/,
  );
  const unknown = async () => json({ 'Error Message': 'Invalid API call' });
  assert.equal(
    await ADAPTERS.alphavantage({ symbol: 'X', currency: 'USD', apiKey: 'k', fetchImpl: unknown }),
    'missing',
  );
});

test('Finnhub and MarketData.app: US only, zeros mean unknown, bearer key', async () => {
  const zero = async () => json({ c: 0, t: 0 });
  assert.equal(await ADAPTERS.finnhub({ symbol: 'NOPE', currency: 'USD', apiKey: 'k', fetchImpl: zero }), 'missing');
  assert.equal(await ADAPTERS.finnhub({ symbol: 'SAP.DE', currency: 'EUR', apiKey: 'k', fetchImpl: zero }), 'missing');
  let auth;
  const md = async (url, init) => {
    auth = init.headers.Authorization;
    return json({ s: 'ok', mid: [99.5], updated: [Date.parse('2026-10-29T20:00:00Z') / 1000] });
  };
  assert.deepEqual(await ADAPTERS.marketdata({ symbol: 'ACME', currency: 'USD', apiKey: 'md', fetchImpl: md }), {
    price: '99.5',
    currency: 'USD',
    date: '2026-10-29',
  });
  assert.equal(auth, 'Bearer md');
  const refused = async () => new Response('{}', { status: 401 });
  await assert.rejects(
    ADAPTERS.marketdata({ symbol: 'ACME', currency: 'USD', apiKey: 'x', fetchImpl: refused }),
    /refused/,
  );
});

test('Metals.dev: metals by ISO code or name, per troy ounce, in the holding’s currency', async () => {
  let asked;
  const ok = async url => {
    asked = new URL(url);
    return json({
      status: 'success',
      currency: 'EUR',
      unit: 'toz',
      metals: { gold: 2210.4567, silver: 27.1 },
      timestamps: { metal: '2026-10-29T15:00:00.000Z' },
    });
  };
  assert.deepEqual(await ADAPTERS.metalsdev({ symbol: 'XAU', currency: 'EUR', apiKey: 'k', fetchImpl: ok }), {
    price: '2210.4567',
    currency: 'EUR',
    date: '2026-10-29',
  });
  assert.equal(asked.searchParams.get('currency'), 'EUR');
  assert.equal(asked.searchParams.get('unit'), 'toz');
  assert.equal(
    (await ADAPTERS.metalsdev({ symbol: 'silver', currency: 'EUR', apiKey: 'k', fetchImpl: ok })).price,
    '27.1',
  );
  assert.equal(
    await ADAPTERS.metalsdev({ symbol: 'XPT', currency: 'EUR', apiKey: 'k', fetchImpl: ok }),
    'missing',
    'no price given',
  );
  assert.equal(
    await ADAPTERS.metalsdev({ symbol: 'ACME', currency: 'EUR', apiKey: 'k', fetchImpl: ok }),
    'missing',
    'not a metal, not asked',
  );
  assert.equal(
    await ADAPTERS.metalsdev({ symbol: 'XAU', currency: 'USD', apiKey: 'k', fetchImpl: ok }),
    'missing',
    'other currency',
  );
  const quota = async () => json({ status: 'failure', error_code: 1203, error_message: 'quota' });
  await assert.rejects(
    ADAPTERS.metalsdev({ symbol: 'XAU', currency: 'EUR', apiKey: 'k', fetchImpl: quota }),
    /Rate limit/,
  );
});
