// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Synthetic public-feed payloads and transport doubles; no live DNS or HTTP requests.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';

import { loadConfig } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import {
  createPriceFeeds,
  extractPath,
  fetchFeedText,
  multiplyPrice,
  pageNumber,
  parseFeed,
  PRICE_FEEDS_KEY,
  validateFeed,
  validateHeaders,
} from '../../../server/markets/pricefeeds.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { validateBackup } from '../../../server/storage/backup.mjs';
import { fullExport } from '../../../server/storage/export.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { client } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const FEED = {
  url: 'https://fund.example.com/nav.json',
  format: 'json',
  pricePath: 'data.nav[0].value',
  datePath: 'data.date',
  currency: 'GBP',
  multiplier: '0.01',
};
const BODY = JSON.stringify({ data: { nav: [{ value: '250.50' }], date: '2026-11-04' } });
const INPUT = { symbol: 'SAMPLEFUND', currency: 'GBP', name: 'Sample Pension Fund' };
const NOW = new Date('2026-11-05T12:00:00Z');

async function setup(run) {
  await withStore(async store => {
    store.save(emptyWorkspace());
    await run(store);
  });
}

test('JSON paths use own properties and array indexes, never executable expressions or prototypes', () => {
  assert.equal(extractPath(JSON.parse(BODY), FEED.pricePath), '250.50');
  assert.equal(extractPath({}, 'missing.nav[0]'), undefined);
  // Negative indexes count from the end: the newest row of a list that grows at the bottom.
  const list = { prices: [{ p: '1.00' }, { p: '2.00' }, { p: '3.00' }] };
  assert.equal(extractPath(list, 'prices[-1].p'), '3.00');
  assert.equal(extractPath(list, 'prices[-3].p'), '1.00');
  assert.equal(extractPath(list, 'prices[-4].p'), undefined);
  assert.equal(extractPath(list, 'prices[3].p'), undefined);
  assert.equal(extractPath({ a: { 0: 'x' } }, 'a[0]'), 'x');
  assert.equal(extractPath(Object.create({ price: 42 }), 'price'), undefined);
  for (const path of [
    '',
    '.price',
    'data..price',
    'data["price"]',
    'data[*]',
    'data.constructor',
    '__proto__.price',
    'data.value()',
  ]) {
    assert.throws(() => extractPath({}, path));
  }
});

test('JSON and quoted CSV prices use exact decimal multipliers and the newest valid dated row', () => {
  assert.deepEqual(parseFeed(BODY, FEED, '2026-11-05'), { price: '2.505', currency: 'GBP', date: '2026-11-04' });
  assert.equal(multiplyPrice('0.1', '0.2'), '0.02');
  assert.equal(multiplyPrice('100.00'), '100');
  const csv = { url: FEED.url, format: 'csv', priceColumn: 'Unit price', dateColumn: 'Date', currency: 'EUR' };
  assert.deepEqual(
    parseFeed(
      '\uFEFFDate,"Unit price",Name\r\n2026-11-04,"12.30","Fund, A"\r\n2026-11-01,11.20,Old',
      csv,
      '2026-11-05',
    ),
    {
      price: '12.3',
      currency: 'EUR',
      date: '2026-11-04',
    },
  );
  assert.equal(
    parseFeed('{"nav":7}', { ...FEED, pricePath: 'nav', datePath: undefined }, '2026-11-05').date,
    '2026-11-05',
  );
  for (const price of ['0', '-1', 'NaN', 'Infinity', '1e3', '1,000', '', true, null, [], {}]) {
    assert.throws(() => multiplyPrice(price));
  }
  for (const text of [
    'Date,Other\n2026-11-04,1',
    'Date,Unit price\n2026-11-04',
    'Date,Unit price\n2026-11-06,1',
    'Date,Unit price\n2026-02-30,1',
    'Date,Unit price,Date\n2026-11-04,1,2026-11-04',
    'Date,Unit price\n2026-11-04,"1',
  ]) {
    assert.throws(() => parseFeed(text, csv, '2026-11-05'));
  }
  assert.throws(() => parseFeed('not json', FEED, '2026-11-05'), /valid JSON or CSV/);
  assert.throws(() => parseFeed('{}', FEED, '2026-11-05'));
});

test('definitions reject credentials, non-HTTPS, local and reserved addresses, wrong currencies and fields', () => {
  assert.equal(validateFeed(FEED).url, FEED.url);
  for (const url of [
    'http://fund.example.com',
    'file:///tmp/nav',
    'https://user:password@fund.example.com',
    'https://fund.example.com:8443',
    'https://fund.example.com/#fragment',
    'https://localhost',
    'https://127.1',
    'https://2130706433',
    'https://[::1]',
    'https://[::ffff:127.0.0.1]',
    'https://169.254.169.254',
  ]) {
    assert.throws(() => validateFeed({ ...FEED, url }));
  }
  for (const patch of [
    { currency: 'BAD' },
    { format: 'html' },
    { multiplier: '0' },
    { multiplier: '-1' },
    { multiplier: 'Infinity' },
    { headers: {} },
    { priceColumn: 'nav' },
  ]) {
    assert.throws(() => validateFeed({ ...FEED, ...patch }));
  }
});

function transport(body, { status = 200, inspect = () => {}, stall = false } = {}) {
  return (url, options, callback) => {
    inspect(url, options);
    const req = new EventEmitter();
    req.destroy = () => req.emit('error', Error('synthetic failure'));
    options.signal.addEventListener('abort', () => req.destroy(), { once: true });
    req.end = () => {
      if (!stall) {
        queueMicrotask(() => {
          const response = new PassThrough();
          response.statusCode = status;
          callback(response);
          response.end(Buffer.from(body));
        });
      }
    };
    return req;
  };
}
const resolvePublic = async () => [{ address: '8.8.8.8', family: 4 }];

test('transport pins the vetted DNS answer, sends only public headers and refuses redirects', async () => {
  let lookups = 0;
  const resolve = async () => {
    lookups++;
    return lookups === 1 ? resolvePublic() : [{ address: '127.0.0.1', family: 4 }];
  };
  const requestImpl = transport(BODY, {
    inspect(url, options) {
      assert.equal(url.href, FEED.url);
      assert.equal(options.agent, false);
      assert.equal(options.method, 'GET');
      assert.deepEqual(Object.keys(options.headers).sort(), ['Accept', 'User-Agent']);
      options.lookup(url.hostname, { all: true }, (error, addresses) => {
        assert.equal(error, null);
        assert.equal(addresses[0].address, '8.8.8.8');
      });
      options.lookup(url.hostname, {}, (error, address, family) => {
        assert.equal(error, null);
        assert.equal(address, '8.8.8.8');
        assert.equal(family, 4);
      });
    },
  });
  assert.equal(await fetchFeedText(FEED.url, { resolve, requestImpl }), BODY);
  assert.equal(lookups, 1);
  for (const status of [301, 302, 307, 308, 401, 500]) {
    await assert.rejects(
      fetchFeedText(FEED.url, { resolve: resolvePublic, requestImpl: transport('private response', { status }) }),
      /HTTP 200/,
    );
  }
  for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1', 'fd00::1']) {
    await assert.rejects(
      fetchFeedText(FEED.url, {
        resolve: async () => [...(await resolvePublic()), { address, family: address.includes(':') ? 6 : 4 }],
        requestImpl: () => assert.fail('must not connect'),
      }),
      /only to public/,
    );
  }
});

test('transport caps bytes and the entire deadline, including DNS and stalled responses', async () => {
  await assert.rejects(
    fetchFeedText(FEED.url, { resolve: resolvePublic, requestImpl: transport('x'.repeat(33)), maxBytes: 32 }),
    /too large/,
  );
  await assert.rejects(
    fetchFeedText(FEED.url, { resolve: resolvePublic, requestImpl: transport('', { stall: true }), timeoutMs: 10 }),
    /timed out/,
  );
  await assert.rejects(fetchFeedText(FEED.url, { resolve: () => new Promise(() => {}), timeoutMs: 10 }), /timed out/);
  await assert.rejects(
    fetchFeedText(FEED.url, {
      resolve: async () => {
        throw Error('sensitive resolver error');
      },
    }),
    /^Error: The price link could not be reached/,
  );
});

test('saved feeds throttle failures and successes daily, allow Check now and retain good prices on failure', () =>
  setup(async store => {
    let clock = NOW,
      reads = 0,
      failing = false,
      allowed = true;
    const applied = [];
    const feeds = createPriceFeeds(store, {
      enabled: () => allowed,
      now: () => clock,
      held: () => true,
      applyPrice: async input => applied.push(input),
      readText: async () => {
        reads++;
        if (failing) throw Error('private upstream body');
        return BODY;
      },
    });
    feeds.save({ ...INPUT, feed: FEED });
    await feeds.sync();
    await feeds.sync();
    assert.equal(reads, 1);
    feeds.save({ ...INPUT, feed: FEED });
    await feeds.sync();
    assert.equal(reads, 1);
    assert.equal(applied[0].price, '2.505');
    const success = feeds.list()[0].lastSuccess;
    failing = true;
    await feeds.check(INPUT);
    assert.equal(reads, 2);
    assert.equal(feeds.list()[0].lastSuccess, success);
    assert.equal(feeds.list()[0].lastPrice.price, '2.505');
    assert.equal(feeds.list()[0].error, 'The price link could not be read.');
    await feeds.sync();
    assert.equal(reads, 2);
    clock = new Date(NOW.getTime() + 86_400_000);
    await feeds.sync();
    assert.equal(reads, 3);
    allowed = false;
    await feeds.sync();
    await assert.rejects(feeds.test(FEED), /turned off/);
    await assert.rejects(feeds.check(INPUT), /turned off/);
    assert.equal(reads, 3);
    feeds.save({ ...INPUT, feed: null });
    assert.equal(feeds.list().length, 0);
  }));

test('an in-flight feed cannot write after removal, replacement, prices-off or workspace erase', () =>
  setup(async store => {
    for (const action of ['remove', 'replace', 'off', 'erase']) {
      let finish,
        allowed = true;
      let applied = false;
      const feeds = createPriceFeeds(store, {
        enabled: () => allowed,
        now: () => NOW,
        held: () => true,
        applyPrice: async () => {
          applied = true;
        },
        readText: () =>
          new Promise(resolve => {
            finish = resolve;
          }),
      });
      feeds.save({ ...INPUT, feed: FEED });
      const pending = feeds.check(INPUT);
      if (action === 'remove') feeds.save({ ...INPUT, feed: null });
      if (action === 'replace') feeds.save({ ...INPUT, feed: { ...FEED, multiplier: '1' } });
      if (action === 'off') allowed = false;
      if (action === 'erase') store.erase();
      finish(BODY);
      await pending;
      assert.equal(applied, false, action);
    }
  }));

test('feed API validates, values holdings through manual history, persists, exports and honours both off switches', () =>
  setup(async store => {
    let reads = 0;
    const prices = { enabled: () => true, quotes: async () => ({}) };
    const sources = createSources(store, {
      prices,
      now: () => NOW,
      fx: { toEUR: async () => ({ fx: '1', fxDate: '2026-11-04' }) },
      feedOptions: {
        readText: async () => {
          reads++;
          return BODY;
        },
      },
    });
    const request = client(createHandler(store, null, sources, undefined, loadConfig({})));
    const post = (path, body) => request(`/api/${path}`, { body, host: '127.0.0.1:5173' });
    assert.equal((await post('holdings/feed/save', { ...INPUT, feed: FEED })).status, 400);
    assert.equal((await post('holdings/feed/test', { ...FEED, url: 'http://fund.example.com' })).status, 400);
    assert.equal((await post('holdings/feed/test', FEED)).json.price, '2.505');
    assert.equal(
      (
        await post('holdings/add', {
          ...INPUT,
          quantity: 100,
          price: 2,
          date: '2026-11-01',
          assetClass: 'Fund',
          priceFeed: FEED,
        })
      ).status,
      200,
    );
    assert.equal((await post('holdings/feed/check', INPUT)).json.price, '2.505');
    assert.equal(store.accounts().accounts[0].amount, '250.50');
    // A price-link price is fetched, not typed: dated as a market one, so it is old after a week without a new one.
    const { source } = store.accounts().accounts[0];
    assert.ok(source.quotedAt, JSON.stringify(source));
    assert.equal(source.typedAt, undefined);
    assert.equal(sources.holdings.prices().filter(item => item.id.startsWith('manual-feed:')).length, 1);
    await post('holdings/feed/check', INPUT);
    assert.equal(sources.holdings.prices().filter(item => item.id.startsWith('manual-feed:')).length, 1);
    // Read from the account that holds the fund: typed and fed prices are never a shared history.
    const fed = () =>
      sources.dailyPrices(INPUT.symbol, 'GBP', '2026-11-01', '2026-11-05', store.accounts().accounts[0].id).at(-1)
        ?.close;
    assert.equal(fed(), '2.505');
    assert.equal(store.prices.get(INPUT.symbol, 'GBP'), undefined);
    assert.equal((await post('holdings/feeds', {})).json.feeds[0].lastPrice.price, '2.505');
    assert.equal(fullExport(store).priceFeeds.feeds[0].feed.url, FEED.url);
    const backup = {
      format: 'olvos-complete-backup',
      version: 2,
      createdAt: NOW.toISOString(),
      ...store.backup.snapshot(),
    };
    validateBackup(backup);
    const unsafeBackup = structuredClone(backup);
    unsafeBackup.cache.find(item => item.id === PRICE_FEEDS_KEY).value.feeds[0].feed.url = 'https://127.0.0.1/';
    assert.throws(() => validateBackup(unsafeBackup), /public/);
    const duplicateBackup = structuredClone(backup);
    const savedFeeds = duplicateBackup.cache.find(item => item.id === PRICE_FEEDS_KEY).value.feeds;
    savedFeeds.push(structuredClone(savedFeeds[0]));
    assert.throws(() => validateBackup(duplicateBackup), /duplicate/);
    store.erase();
    store.backup.replace(backup);
    sources.rebuildManualPrices();
    assert.equal(store.cache.get(PRICE_FEEDS_KEY).feeds[0].lastPrice.price, '2.505');
    assert.equal(fed(), '2.505');
    store.cache.put('settings', { prices: false });
    const before = reads;
    assert.equal((await post('holdings/feed/test', FEED)).status, 400);
    assert.equal((await post('holdings/feed/check', INPUT)).status, 400);
    await sources.syncPriceHistory();
    assert.equal(reads, before);
    store.cache.put('settings', { prices: true });
    const hostOff = client(createHandler(store, null, sources, undefined, loadConfig({ OLVOS_PRICES: 'off' })));
    assert.equal((await hostOff('/api/holdings/feed/test', { body: FEED, host: '127.0.0.1:5173' })).status, 400);
  }));

test('feed prices retain decimal precision, isolate currencies and rebuild after restore with prices off', () =>
  setup(async store => {
    let activeCurrency = 'GBP';
    const sources = createSources(store, {
      now: () => NOW,
      prices: { enabled: () => true, quotes: async () => ({ SAMPLEFUND: { price: '99', currency: activeCurrency } }) },
      fx: { toEUR: async () => ({ fx: '1', fxDate: '2026-11-04' }) },
      feedOptions: {
        readText: async () => JSON.stringify({ nav: activeCurrency === 'GBP' ? '1.234567890123' : '7.5' }),
      },
    });
    for (const currency of ['GBP', 'EUR']) {
      activeCurrency = currency;
      await sources.holdings.add({
        ...INPUT,
        currency,
        quantity: 100,
        price: 2,
        date: '2026-11-01',
        priceFeed: { url: FEED.url, format: 'json', pricePath: 'nav', currency },
      });
      await sources.priceFeeds.check({ ...INPUT, currency });
    }
    const latest = currency =>
      sources
        .dailyPrices(
          INPUT.symbol,
          currency,
          '2026-11-01',
          '2026-11-05',
          store.accounts().accounts.find(account => account.currency === currency).id,
        )
        .at(-1).close;
    assert.equal(latest('GBP'), '1.234567890123');
    assert.equal(latest('EUR'), '7.5');
    assert.equal(store.accounts().accounts.find(account => account.currency === 'GBP').amount, '123.46');
    assert.equal(store.accounts().accounts.find(account => account.currency === 'EUR').amount, '750.00');
    const snapshot = store.backup.snapshot();
    store.erase();
    store.backup.replace(snapshot);
    createSources(store, {
      now: () => NOW,
      prices: { enabled: () => false, quotes: async () => assert.fail('Restoring must not fetch prices') },
    });
    assert.equal(latest('GBP'), '1.234567890123');
    assert.equal(latest('EUR'), '7.5');
  }));

test('web pages: the price element read in any common number style, an optional dated element, bad selectors refused', () => {
  for (const [shown, value] of [
    ['1.234,56 €', '1234.56'],
    ['$1,234.56', '1234.56'],
    ['123.4', '123.4'],
    ['1,234', '1234'],
    ['12,5', '12.5'],
    ['GBX 7,012.00', '7012.00'],
    ['1.234.567', '1234567'],
  ]) {
    assert.equal(pageNumber(shown), value, shown);
  }
  assert.throws(() => pageNumber('n/a'), /number/);
  const page = {
    url: 'https://quotes.example.com/fund',
    format: 'html',
    selector: '#price .value',
    currency: 'EUR',
    multiplier: '1',
  };
  const html =
    '<html><body><div id="price"><span class="value">1.234,56 €</span></div><time id="d">2026-11-04</time></body></html>';
  assert.deepEqual(parseFeed(html, page, '2026-11-05'), { price: '1234.56', date: '2026-11-05', currency: 'EUR' });
  assert.deepEqual(parseFeed(html, { ...page, dateSelector: '#d' }, '2026-11-05').date, '2026-11-04');
  assert.throws(() => parseFeed(html, { ...page, selector: '#missing' }, '2026-11-05'), /Nothing on the page/);
  assert.throws(() => validateFeed({ ...page, selector: '' }), /selector/);
  assert.throws(() => validateFeed({ ...page, selector: 'div[' }), /not valid/);
  assert.throws(() => validateFeed({ ...page, pricePath: 'a' }), /selectors/);
});

test('headers: a few named ones, no Host or Cookie, one line each', () => {
  assert.deepEqual(validateHeaders([{ name: 'X-Api-Key', value: ' abc ' }]), [{ name: 'X-Api-Key', value: 'abc' }]);
  assert.throws(() => validateHeaders([{ name: 'Host', value: 'x' }]), /Header names/);
  assert.throws(() => validateHeaders([{ name: 'Cookie', value: 'x' }]), /Header names/);
  assert.throws(() => validateHeaders([{ name: 'X-A', value: 'a\r\nX-B: b' }]), /one line/);
  assert.throws(() => validateHeaders(Array.from({ length: 6 }, (_, i) => ({ name: `X-${i}`, value: 'v' }))), /five/);
});

test('header values are sealed when saved, never listed or exported, and sent on every check', () =>
  setup(async store => {
    const sent = [];
    const feeds = createPriceFeeds(store, {
      enabled: () => true,
      now: () => NOW,
      held: () => true,
      applyPrice: async () => {},
      readText: async (_url, { headers }) => {
        sent.push(headers);
        return BODY;
      },
    });
    const feed = { ...FEED, headers: [{ name: 'X-Api-Key', value: 'secret-123' }] };
    await feeds.test(feed);
    feeds.save({ ...INPUT, feed });
    assert.ok(!JSON.stringify(store.cache.get(PRICE_FEEDS_KEY)).includes('secret-123'), 'stored sealed');
    assert.ok(!JSON.stringify(feeds.list()).includes('secret-123'));
    assert.deepEqual(feeds.list()[0].feed.headerNames, ['X-Api-Key']);
    assert.ok(!JSON.stringify(feeds.list()).includes('sealedHeaders'));
    assert.ok(!JSON.stringify(fullExport(store)).includes('sealedHeaders'), 'exports name the headers only');
    await feeds.check(INPUT);
    // Testing or re-saving by name reuses the sealed values.
    const byName = { ...FEED, headerNames: ['X-Api-Key'] };
    await feeds.test(byName);
    feeds.save({ ...INPUT, feed: byName });
    await feeds.check(INPUT);
    assert.deepEqual(
      sent.map(h => h[0]?.value),
      ['secret-123', 'secret-123', 'secret-123', 'secret-123'],
    );
    // Names without values that were never saved are refused.
    assert.throws(
      () => feeds.save({ ...INPUT, symbol: 'OTHER', feed: { ...FEED, headerNames: ['X-Other'] } }),
      /again/,
    );
  }));
