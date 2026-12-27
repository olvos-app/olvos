// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Saved daily closes: splits, currencies, the listing found, and a provider that fails or is off.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createPriceHistory, normalizeHistory } from '../../../server/markets/pricehistory.mjs';
import { withStore } from '../../lib/store.mjs';

const NOW = new Date('2026-10-30T12:00:00Z');
const stamp = date => Date.parse(`${date}T09:00:00Z`) / 1000;
// Synthetic chart responses in the provider's shape (not real market data).
const chart = (symbol, currency, rows, offset = 0) => ({
  chart: {
    result: [
      {
        meta: { symbol, currency, gmtoffset: offset },
        timestamp: rows.map(r => stamp(r[0])),
        indicators: { quote: [{ close: rows.map(r => r[1]) }], adjclose: [{ adjclose: rows.map(r => r[2] ?? r[1]) }] },
      },
    ],
  },
});
function market(answer, calls = []) {
  return async url => {
    const u = new URL(url);
    const listing = decodeURIComponent(u.pathname.split('/').pop());
    calls.push({ listing, from: new Date(Number(u.searchParams.get('period1')) * 1000).toISOString().slice(0, 10) });
    const body = answer(listing);
    if (body === 'offline') throw new Error('offline');
    if (body === 'busy') return new Response('', { status: 429 });
    return body ? new Response(JSON.stringify(body)) : new Response('{}', { status: 404 });
  };
}
async function setup(fn) {
  await withStore(async store => {
    await fn(store);
  });
}
const service = (store, fetchImpl, extra = {}) =>
  createPriceHistory(store, { fetchImpl, now: () => NOW, pause: 0, ...extra });

test('Yahoo splits preserve decimal ratios and use the exchange calendar date', () => {
  const body = chart('EXA', 'USD', [['2026-01-01', 10]], -5 * 3600);
  body.chart.result[0].events = {
    splits: { synthetic: { date: Date.parse('2026-01-04T02:00:00Z') / 1000, numerator: 0.5, denominator: 1.5 } },
  };
  assert.deepEqual(normalizeHistory(body).splits, [{ date: '2026-01-03', numerator: '0.5', denominator: '1.5' }]);
  // Unreadable split events claim no split coverage at all.
  body.chart.result[0].events.splits.synthetic.denominator = 0;
  assert.equal(normalizeHistory(body).splits, null);
  body.chart.result[0].events.splits.synthetic = null;
  assert.equal(normalizeHistory(body).splits, null);
});

test('a refresh saves closes and split coverage together, including today’s splits, and a broken report preserves both', async () =>
  setup(async store => {
    let clock = new Date('2026-10-30T00:00:00Z');
    let broken = false;
    const history = createPriceHistory(store, {
      now: () => clock,
      pause: 0,
      fetchImpl: async url => {
        const query = new URL(url).searchParams;
        assert.equal(query.get('events'), 'splits');
        assert.equal(new Date(Number(query.get('period2')) * 1000).toISOString().slice(0, 10), '2026-10-31');
        const body = chart('EXA', 'USD', [
          ['2026-10-28', 10],
          ['2026-10-29', 10],
          ['2026-10-30', 10],
        ]);
        body.chart.result[0].events = {
          splits: { synthetic: { date: stamp('2026-10-30'), numerator: 2, denominator: broken ? 0 : 1 } },
        };
        return new Response(JSON.stringify(body));
      },
    });
    history.track('EXA', 'USD', '2026-10-01');
    await history.sync();
    const saved = store.prices.splitHistory('EXA');
    assert.deepEqual(saved, {
      from: '2026-10-01',
      through: '2026-10-30',
      asOf: '2026-10-30',
      splits: [{ date: '2026-10-30', numerator: '2', denominator: '1' }],
    });
    assert.equal(history.prices('EXA', 'USD', '2026-10-01', '2026-10-31').at(-1).date, '2026-10-29');
    broken = true;
    clock = new Date(clock.getTime() + 13 * 3600000);
    // A broken split report keeps what was saved and doesn't stop the run.
    assert.notEqual((await history.sync()).failed, true);
    assert.deepEqual(store.prices.splitHistory('EXA'), saved);
  }));

test('an explicit empty event range proves no splits and unproven price writes invalidate that proof', async () =>
  setup(async store => {
    const history = service(
      store,
      market(() => chart('EXA', 'USD', [['2026-10-29', 10]])),
    );
    history.track('EXA', 'USD', '2026-10-01');
    await history.sync();
    assert.deepEqual(store.prices.splitHistory('EXA').splits, []);
    store.prices.save('EXA', [{ date: '2026-10-29', close: '12', adjClose: '12' }]);
    assert.equal(store.prices.splitHistory('EXA'), null);
  }));

test('a later split refreshes earlier adjusted closes and an atomic write failure keeps the previous basis', async () =>
  setup(async store => {
    let clock = NOW;
    let split = false;
    const history = service(
      store,
      market(() => {
        const body = chart('EXA', 'USD', [
          ['2026-10-28', split ? 5 : 10],
          ['2026-10-29', split ? 5 : 10],
        ]);
        body.chart.result[0].events = {
          splits: split ? { synthetic: { date: stamp('2026-10-30'), numerator: 2, denominator: 1 } } : {},
        };
        return body;
      }),
      { now: () => clock },
    );
    history.track('EXA', 'USD', '2026-10-01');
    await history.sync();
    assert.equal(store.prices.range('EXA', '2026-10-28', '2026-10-28')[0].close, '10');
    split = true;
    clock = new Date(NOW.getTime() + 13 * 3600000);
    await history.sync();
    assert.equal(store.prices.range('EXA', '2026-10-28', '2026-10-28')[0].close, '5');
    const saved = store.prices.splitHistory('EXA');
    assert.equal(saved.splits.length, 1);
    assert.throws(
      () => store.prices.save('EXA', [{ date: '2026-10-28', close: null, adjClose: '1' }], { ...saved, splits: [] }),
      /NOT NULL/,
    );
    assert.deepEqual(store.prices.splitHistory('EXA'), saved);
    assert.equal(store.prices.range('EXA', '2026-10-28', '2026-10-28')[0].close, '5');
  }));

test('history responses: pence to pounds, gaps skipped, the exchange’s own day', () => {
  const parsed = normalizeHistory(
    chart('EXA.L', 'GBp', [
      ['2026-01-05', 12345.5, 12000],
      ['2026-01-06', null],
    ]),
  );
  assert.deepEqual(parsed, {
    currency: 'GBP',
    rows: [{ date: '2026-01-05', close: '123.455', adjClose: '120' }],
    splits: [],
  });
  const late = chart('EXA', 'USD', [['2026-01-05', 10]]);
  late.chart.result[0].timestamp = [Date.parse('2026-01-05T22:00:00Z') / 1000];
  late.chart.result[0].meta.gmtoffset = 7200;
  assert.equal(normalizeHistory(late).rows[0].date, '2026-01-06');
  assert.equal(normalizeHistory({ chart: { result: null } }), null);
});

test('history refreshes its adjustment span, and recent reruns ask for nothing', async () =>
  setup(async store => {
    const calls = [];
    let rows = [
      ['2026-10-26', 10],
      ['2026-10-27', 11],
    ];
    let clock = NOW;
    const history = createPriceHistory(store, {
      fetchImpl: market(() => chart('EXA', 'USD', rows), calls),
      now: () => clock,
      pause: 0,
    });
    history.track('exa', 'USD', '2026-10-01');
    assert.deepEqual(await history.sync(), { updated: 1, failed: false });
    assert.equal(calls[0].from, '2026-10-01');
    assert.deepEqual(
      history.prices('EXA', 'USD', '2026-10-01', '2026-10-31').map(r => r.close),
      ['10', '11'],
    );

    assert.equal((await history.sync()).updated, 0, 'checked recently: nothing to do');
    assert.equal(calls.length, 1);

    clock = new Date(NOW.getTime() + 13 * 3_600_000);
    rows = [...rows, ['2026-10-28', 12]];
    await history.sync();
    assert.equal(calls[1].from, '2026-10-01', 'refreshes closes and events on the same adjustment basis');
    assert.equal(history.prices('EXA', 'USD', '2026-10-01', '2026-10-31').length, 3);

    // Asking for older history fetches back to the new start.
    clock = new Date(NOW.getTime() + 26 * 3_600_000);
    history.track('EXA', 'USD', '2026-06-01');
    rows = [['2026-06-02', 5]];
    await history.sync();
    assert.equal(calls[2].from, '2026-06-01');
    assert.equal(history.prices('EXA', 'USD', '2026-01-01', '2026-12-31')[0].close, '5');
  }));

test('today’s unfinished close is never saved', async () =>
  setup(async store => {
    const history = service(
      store,
      market(() =>
        chart('EXA', 'USD', [
          ['2026-10-29', 10],
          ['2026-10-30', 99],
        ]),
      ),
    );
    history.track('EXA', 'USD', '2026-10-01');
    await history.sync();
    assert.deepEqual(
      history.prices('EXA', 'USD', '2026-10-01', '2026-10-31').map(r => r.date),
      ['2026-10-29'],
    );
  }));

test('the listing in the holding’s currency is found and remembered; unknown symbols wait a week', async () =>
  setup(async store => {
    const calls = [];
    const history = service(
      store,
      market(
        listing =>
          listing === 'EXB.AS'
            ? chart(listing, 'EUR', [['2026-10-26', 7]])
            : listing === 'EXB.DE'
              ? chart(listing, 'USD', [['2026-10-26', 1]])
              : null,
        calls,
      ),
    );
    history.track('EXB', 'EUR', '2026-10-01');
    history.track('NOPE', 'USD', '2026-10-01');
    await history.sync();
    assert.equal(history.prices('EXB', 'EUR', '2026-10-01', '2026-10-31')[0].close, '7');
    assert.deepEqual(history.summary(), { total: 2, ready: 1, missing: 1, through: '2026-10-26', failing: false });
    const later = createPriceHistory(store, {
      fetchImpl: market(() => null, calls),
      now: () => new Date(NOW.getTime() + 2 * 86_400_000),
      pause: 0,
    });
    assert.equal((await later.sync()).updated, 1, 'only the found listing is due; the unknown one waits');
  }));

test('a failure stops the run, keeps saved prices, says so, and recovers', async () =>
  setup(async store => {
    let answer = l => (l === 'EXA' ? chart(l, 'USD', [['2026-10-26', 10]]) : 'offline');
    let clock = NOW;
    const calls = [];
    const history = createPriceHistory(store, {
      fetchImpl: (...a) => market(answer, calls)(...a),
      now: () => clock,
      pause: 0,
    });
    for (const s of ['EXA', 'EXB', 'EXC']) history.track(s, 'USD', '2026-10-01');
    const result = await history.sync();
    assert.deepEqual(result, { updated: 1, failed: true });
    assert.equal(calls.length, 2, 'stops at the first failure instead of waiting on every listing');
    assert.equal(history.prices('EXA', 'USD', '2026-10-01', '2026-10-31').length, 1);
    assert.equal(history.summary().failing, true);

    answer = l => chart(l, 'USD', [['2026-10-26', 20]]);
    clock = new Date(NOW.getTime() + 3_600_000);
    assert.equal((await history.sync()).updated, 2, 'the rest are picked up next time');
    assert.equal(history.summary().failing, false);

    answer = () => 'busy';
    clock = new Date(NOW.getTime() + 20 * 3_600_000);
    assert.equal((await history.sync()).failed, true, 'rate limits count as failures too');
  }));

test('off means nothing is contacted; a hundred listings fill within their batches', async () =>
  setup(async store => {
    const calls = [];
    const off = service(
      store,
      market(() => null, calls),
      { enabled: () => false },
    );
    off.track('EXA', 'USD', '2026-10-01');
    assert.equal((await off.sync()).skipped, true);
    assert.equal(calls.length, 0);

    const history = service(
      store,
      market(l => chart(l, 'USD', [['2026-10-26', 1]]), calls),
    );
    for (let i = 0; i < 100; i++) history.track(`EX${i}`, 'USD', '2026-10-01');
    let passes = 0;
    while ((await history.sync()).updated > 0 && passes < 10) passes++;
    assert.equal(history.summary().ready, 101);
    assert.equal(passes, 5, '25 at a time, so no single pass runs long');
  }));

test('one listing that reports another currency or broken splits never stops the rest of the run', async () =>
  setup(async store => {
    const history = createPriceHistory(store, {
      now: () => new Date('2026-10-30T00:00:00Z'),
      pause: 0,
      fetchImpl: async url => {
        const symbol = decodeURIComponent(new URL(url).pathname.split('/').at(-1));
        const body = chart(symbol, symbol === 'ODD' ? 'EUR' : 'USD', [['2026-10-28', 10]]);
        if (symbol === 'BROKEN') body.chart.result[0].events = { splits: { bad: null } };
        return new Response(JSON.stringify(body));
      },
    });
    for (const symbol of ['ODD', 'BROKEN', 'GOOD']) history.track(symbol, 'USD', '2026-10-01');
    for (const symbol of ['ODD', 'BROKEN', 'GOOD']) store.prices.update(symbol, 'USD', { listing: symbol });
    await history.sync();
    assert.equal(history.status('ODD', 'USD'), 'missing');
    assert.equal(store.prices.splitHistory('BROKEN'), null);
    assert.equal(history.prices('GOOD', 'USD', '2026-10-01', '2026-10-31').length, 1);
  }));

test('a broker’s session mark is not part of the listing: ABC.RTH is fetched as ABC, and a miss from before is asked again', () =>
  setup(async store => {
    const calls = [];
    const fetchImpl = market(listing => (listing === 'ABC' ? chart('ABC', 'USD', [['2026-10-29', 101]]) : null), calls);
    // Tracked under its session mark, not found, and not due for a week.
    store.prices.track('ABC.RTH', 'USD', '2026-10-28');
    store.prices.update('ABC.RTH', 'USD', { status: 'missing', checked_at: NOW.getTime() - 86_400_000 });
    const history = service(store, fetchImpl);
    await history.sync();
    assert.deepEqual(
      calls.map(c => c.listing),
      ['ABC'],
    );
    assert.equal(history.status('ABC.RTH', 'USD'), 'ready');
    assert.equal(history.prices('ABC.RTH', 'USD', '2026-10-01', '2026-10-30').at(-1).close, '101');

    // Only once: one still not found after that waits its week like any other.
    store.prices.track('ZZZ.RTH', 'USD', '2026-10-28');
    store.prices.update('ZZZ.RTH', 'USD', { status: 'missing', checked_at: NOW.getTime() - 86_400_000 });
    calls.length = 0;
    await history.sync();
    await history.sync();
    assert.deepEqual(calls, [], 'not asked again within the week');
  }));

test('a listing refused or answered with nonsense is left for later while the others go on', async () =>
  setup(async store => {
    let answer = listing =>
      listing.startsWith('REFUSED')
        ? new Response('{}', { status: 400 })
        : listing.startsWith('NONSENSE')
          ? new Response('<html>')
          : Response.json(chart(listing, 'USD', [['2026-10-26', 10]]));
    const calls = [];
    const history = service(store, async url => {
      const listing = decodeURIComponent(new URL(url).pathname.split('/').pop());
      calls.push(listing);
      return answer(listing);
    });
    for (const symbol of ['REFUSED', 'NONSENSE', 'GOOD']) history.track(symbol, 'USD', '2026-10-01');
    assert.deepEqual(await history.sync(), { updated: 1, failed: false });
    assert.equal(history.prices('GOOD', 'USD', '2026-10-01', '2026-10-31').length, 1);
    calls.length = 0;
    await history.sync();
    assert.deepEqual(calls, [], 'not asked again on every pass');

    // Refusing one after another is the service itself: the run stops and says so.
    answer = () => new Response('{}', { status: 403 });
    for (let i = 0; i < 5; i++) history.track(`EX${i}`, 'USD', '2026-10-01');
    assert.deepEqual(await history.sync(), { updated: 0, failed: true });
    assert.equal(new Set(calls.map(listing => listing.split('.')[0])).size, 3);
  }));
