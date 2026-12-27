// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Public facts are validated, cached and disabled without any network or real workspace access.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createHandler } from '../../../server/http/handler.mjs';
import { FACT_MODULES, normalizeFacts } from '../../../server/markets/marketfacts.mjs';
import { normalizeSearch } from '../../../server/markets/marketformats.mjs';
import { createMarkets } from '../../../server/markets/markets.mjs';
import { pricesAllowed } from '../../../server/markets/prices.mjs';
import { marketFactsFixture } from '../../fixtures/marketfacts.mjs';
import { localClient } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

test('stock modules retain validated figures, decimal money, profile and reporting date', () => {
  const facts = normalizeFacts(marketFactsFixture(), 'SMPL');
  assert.equal(facts.kind, 'Stock');
  assert.equal(facts.metrics.marketCap, '1234567890');
  assert.equal(facts.metrics.trailingPE, 21.5);
  assert.equal(facts.metrics.forwardPE, 18);
  assert.equal(facts.metrics.priceToSales, 4.25);
  assert.equal(facts.metrics.priceToBook, 3.5);
  assert.equal(facts.metrics.eps, '6.25000000');
  assert.equal(facts.metrics.beta, 1.1);
  assert.equal(facts.metrics.profitMargin, 0.12);
  assert.equal(facts.metrics.revenueGrowth, -0.05);
  assert.equal(facts.metrics.dividendYield, 0.025);
  assert.equal(facts.metrics.payoutRatio, 0.4);
  assert.equal(facts.metrics.yearLow, '90');
  assert.equal(facts.metrics.yearHigh, '140');
  assert.equal(facts.metrics.averageVolume, 123456);
  assert.equal(facts.employees, 12345);
  assert.equal(facts.sector, 'Industrials');
  assert.equal(facts.industry, 'Example equipment');
  assert.equal(facts.country, 'Example country');
  assert.match(facts.summary, /^Sample Shares/);
  assert.equal(facts.website, 'https://example.com/business');
  assert.equal(facts.source, 'Yahoo Finance');
  assert.match(facts.asOf, /^2026-10-/);
});

test('next dates, reported quarters and the analyst survey are validated; funds and coins have none', () => {
  const facts = normalizeFacts(marketFactsFixture(), 'SMPL');
  assert.deepEqual(facts.events, {
    earningsFrom: '2026-12-11',
    earningsTo: '2026-12-18',
    exDividendDate: '2026-11-27',
    dividendDate: '2026-12-04',
  });
  assert.deepEqual(facts.earnings, [
    { quarter: '2026-06-30', estimate: 1.4, actual: 1.5, surprise: 0.071 },
    { quarter: '2026-09-30', estimate: 1.3, actual: 1.2, surprise: -0.077 },
  ]);
  assert.deepEqual(facts.analysts, {
    count: 14,
    view: 'buy',
    views: null,
    targetLow: '100',
    targetMean: '125',
    targetHigh: '150',
  });
  const fund = normalizeFacts(marketFactsFixture('EXON.DE'), 'EXON.DE');
  assert.deepEqual(fund.events, { earningsFrom: null, earningsTo: null, exDividendDate: null, dividendDate: null });
  assert.deepEqual(fund.earnings, []);
  assert.equal(fund.analysts, null);

  const body = marketFactsFixture();
  const data = body.quoteSummary.result[0];
  data.calendarEvents.earnings.earningsDate = [{ raw: 1797552000 }];
  data.calendarEvents.exDividendDate = { raw: -5 };
  data.earningsHistory.history.push(
    { quarter: null, epsActual: { raw: 2 } },
    { quarter: { raw: 1774915200 }, surprisePercent: { raw: 9 } },
  );
  data.earningsHistory.history[0].surprisePercent = { raw: 500 };
  data.financialData.recommendationKey = 'none';
  data.financialData.targetHighPrice = { raw: 'high' };
  const odd = normalizeFacts(body, 'SMPL');
  assert.deepEqual(odd.events, {
    earningsFrom: '2026-12-18',
    earningsTo: null,
    exDividendDate: null,
    dividendDate: '2026-12-04',
  });
  assert.deepEqual(
    odd.earnings.map(row => [row.quarter, row.surprise]),
    [
      ['2026-06-30', 0.071],
      ['2026-09-30', null],
    ],
  );
  assert.deepEqual(odd.analysts, {
    count: 14,
    view: null,
    views: null,
    targetLow: '100',
    targetMean: '125',
    targetHigh: null,
  });
  // How many say what, for the current month only; a breakdown with anything odd in it is left out whole.
  data.recommendationTrend = {
    trend: [
      { period: '-1m', strongBuy: 9, buy: 9, hold: 9, sell: 9, strongSell: 9 },
      { period: '0m', strongBuy: 4, buy: 6, hold: 3, sell: 1, strongSell: 0 },
    ],
  };
  assert.deepEqual(normalizeFacts(body, 'SMPL').analysts.views, {
    strongBuy: 4,
    buy: 6,
    hold: 3,
    sell: 1,
    strongSell: 0,
  });
  for (const bad of [
    { trend: [{ period: '0m', strongBuy: 4, buy: 6, hold: 3, sell: -1, strongSell: 0 }] },
    { trend: [{ period: '0m', strongBuy: 4, buy: '6', hold: 3, sell: 1, strongSell: 0 }] },
    { trend: [{ period: '0m', strongBuy: 0, buy: 0, hold: 0, sell: 0, strongSell: 0 }] },
    { trend: [{ period: '-1m', strongBuy: 4, buy: 6, hold: 3, sell: 1, strongSell: 0 }] },
    { trend: 'none' },
    null,
  ]) {
    data.recommendationTrend = bad;
    assert.equal(normalizeFacts(body, 'SMPL').analysts.views, null);
  }
  data.financialData.numberOfAnalystOpinions = { raw: 0 };
  assert.equal(normalizeFacts(body, 'SMPL').analysts, null);
  data.price.currency = 'GBp';
  data.financialData.numberOfAnalystOpinions = { raw: 3 };
  assert.equal(normalizeFacts(body, 'SMPL').analysts.targetMean, '1.25');
});

test('fund modules normalise raw fractions once, ignoring formatted percent strings', () => {
  const facts = normalizeFacts(marketFactsFixture('EXON.DE'), 'EXON.DE');
  assert.equal(facts.metrics.expenseRatio, 0.002);
  assert.equal(facts.metrics.yield, 0.035);
  assert.equal(facts.metrics.totalAssets, '987654321');
  assert.equal(facts.inceptionDate, '2000-01-01');
  assert.equal(facts.category, 'Global equity');
  assert.equal(facts.holdings[0].weight, 0.06);
  assert.equal(facts.sectors[0].weight, 0.25);
  const body = marketFactsFixture('EXON.DE');
  body.quoteSummary.result[0].price.quoteType = 'MUTUALFUND';
  body.quoteSummary.result[0].fundProfile.feesExpensesInvestment.annualReportExpenseRatio = { fmt: '0.20%' };
  assert.equal(normalizeFacts(body, 'EXON.DE').kind, 'Fund');
  assert.equal(normalizeFacts(body, 'EXON.DE').metrics.expenseRatio, null);
});

test('crypto supply and volume and explicitly reported bond duration and maturity stay distinct', () => {
  const crypto = normalizeFacts(marketFactsFixture('EXCN-EUR'), 'EXCN-EUR');
  assert.equal(crypto.kind, 'Crypto');
  assert.equal(crypto.metrics.circulatingSupply, 18000000);
  assert.equal(crypto.metrics.maxSupply, 21000000);
  assert.equal(crypto.metrics.volume24h, '87654321');
  const bond = normalizeFacts(marketFactsFixture('EXON.MI'), 'EXON.MI');
  assert.equal(bond.metrics.duration, 6.5);
  assert.equal(bond.metrics.averageMaturity, 8.25);
  assert.equal(bond.metrics.yield, 0.035);
  assert.equal(normalizeFacts(marketFactsFixture('EXON.DE'), 'EXON.DE').metrics.duration, null);
  const direct = marketFactsFixture('EXON.MI');
  direct.quoteSummary.result[0].price.quoteType = 'BOND';
  assert.equal(normalizeFacts(direct, 'EXON.MI').kind, 'Bond');
  assert.equal(
    normalizeSearch({ quotes: [{ symbol: 'EXBND', shortname: 'Example bond', quoteType: 'BOND' }] })[0].kind,
    'Bond',
  );
});

test('missing modules and malformed numbers remain null, unsafe sites and wrong symbols are rejected', () => {
  assert.equal(normalizeFacts({}, 'SMPL'), null);
  assert.equal(normalizeFacts({ quoteSummary: { result: [], error: null } }, 'SMPL'), null);
  assert.equal(normalizeFacts(marketFactsFixture(), 'OTHER'), null);
  const missing = normalizeFacts(marketFactsFixture('EMPTY'), 'EMPTY');
  assert.ok(Object.values(missing.metrics).every(value => value === null));
  const body = marketFactsFixture();
  const data = body.quoteSummary.result[0];
  Object.assign(data.summaryDetail, {
    trailingPE: { raw: Infinity },
    dividendYield: { raw: 2.5 },
    payoutRatio: '40%',
    averageVolume: { raw: -1 },
    fiftyTwoWeekHigh: { raw: NaN },
  });
  data.price.marketCap = { raw: 1e30 };
  data.defaultKeyStatistics.trailingEps = { raw: '6.25' };
  data.assetProfile.website = 'javascript:alert(1)';
  const facts = normalizeFacts(body, 'SMPL');
  for (const field of ['trailingPE', 'dividendYield', 'averageVolume', 'yearHigh', 'marketCap', 'eps', 'payoutRatio']) {
    assert.equal(facts.metrics[field], null, field);
  }
  assert.equal(facts.website, null);
  data.summaryDetail.dividendYield = { raw: 0, fmt: '0%' };
  assert.equal(normalizeFacts(body, 'SMPL').metrics.dividendYield, 0);
  data.price.currency = 'GBp';
  assert.equal(normalizeFacts(body, 'SMPL').metrics.yearLow, '0.9');
  assert.equal(normalizeFacts(body, 'SMPL').currency, 'GBP');
  data.financialData = null;
  assert.equal(normalizeFacts(body, 'SMPL').epsCurrency, null);
  assert.equal(normalizeFacts(body, 'SMPL').metrics.eps, null);
});

async function workspace(run) {
  await withStore(async store => {
    await run(store);
  });
}

test('facts cache is fresh for 24 hours, stale-while-revalidate deduplicates and preserves data on failure', async () =>
  workspace(async store => {
    let clock = new Date('2026-11-05T12:00:00Z');
    let calls = 0;
    let finish;
    let failing = false;
    const markets = createMarkets(store, {
      now: () => clock,
      fetchImpl: async (url, options) => {
        calls++;
        assert.equal(new URL(url).hostname, 'query2.finance.yahoo.com');
        assert.deepEqual(new URL(url).searchParams.get('modules').split(','), FACT_MODULES);
        assert.equal(options.redirect, 'error');
        assert.ok(options.signal instanceof AbortSignal);
        if (calls > 1) {
          await new Promise(resolve => {
            finish = resolve;
          });
        }
        if (failing) throw Error('synthetic unavailable');
        return new Response(JSON.stringify(marketFactsFixture()));
      },
    });
    const first = await markets.facts({ symbol: 'SMPL' });
    assert.equal(first.stale, false);
    await markets.facts({ symbol: 'smpl' });
    assert.equal(calls, 1);
    clock = new Date('2026-11-06T12:00:01Z');
    assert.equal((await markets.facts({ symbol: 'SMPL' })).stale, true);
    assert.equal((await markets.facts({ symbol: 'SMPL' })).data.metrics.trailingPE, 21.5);
    assert.equal(calls, 2);
    failing = true;
    finish();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(store.cache.get('market-facts:v2:SMPL').fetchedAt, first.fetchedAt);
    await markets.facts({ symbol: 'SMPL' });
    assert.equal(calls, 2);
    await assert.rejects(markets.facts({ symbol: 'bad / symbol' }), { status: 400 });
  }));

test('both price switches prevent outbound facts reads, including stale refreshes', async () =>
  workspace(async store => {
    let calls = 0;
    let clock = new Date('2026-11-05T12:00:00Z');
    const config = { prices: false };
    const markets = createMarkets(store, {
      now: () => clock,
      enabled: () => pricesAllowed(config, store),
      fetchImpl: async () => {
        calls++;
        return new Response(JSON.stringify(marketFactsFixture()));
      },
    });
    assert.equal((await markets.facts({ symbol: 'SMPL' })).data, null);
    config.prices = true;
    await markets.facts({ symbol: 'SMPL' });
    clock = new Date('2026-11-07T12:00:00Z');
    store.cache.put('settings', { prices: false });
    assert.equal((await markets.facts({ symbol: 'SMPL' })).data.metrics.trailingPE, 21.5);
    assert.equal((await markets.facts({ symbol: 'SMPL' })).online, false);
    assert.equal((await markets.facts({ symbol: 'SMPL' })).stale, true);
    store.cache.put('settings', { prices: true });
    config.prices = false;
    assert.equal((await markets.facts({ symbol: 'SMPL' })).online, false);
    assert.equal(calls, 1);
  }));

test('successful stale refresh advances retrieval time and missing data is cached without invented zeroes', async () =>
  workspace(async store => {
    let clock = new Date('2026-11-05T12:00:00Z');
    let calls = 0;
    const markets = createMarkets(store, {
      now: () => clock,
      fetchImpl: async url => {
        calls++;
        const symbol = decodeURIComponent(new URL(url).pathname.split('/').pop());
        return new Response(JSON.stringify(marketFactsFixture(symbol)));
      },
    });
    await markets.facts({ symbol: 'SMPL' });
    clock = new Date('2026-11-07T12:00:00Z');
    assert.equal((await markets.facts({ symbol: 'SMPL' })).stale, true);
    await new Promise(resolve => setImmediate(resolve));
    const refreshed = await markets.facts({ symbol: 'SMPL' });
    assert.equal(refreshed.fetchedAt, clock.toISOString());
    assert.equal(refreshed.stale, false);
    const empty = await markets.facts({ symbol: 'EMPTY' });
    assert.ok(Object.values(empty.data.metrics).every(value => value === null));
    await markets.facts({ symbol: 'EMPTY' });
    assert.equal(calls, 3);
  }));

test('turning prices off during a request discards its result rather than saving it', async () =>
  workspace(async store => {
    let enabled = true;
    let finish;
    const markets = createMarkets(store, {
      enabled: () => enabled,
      fetchImpl: async () => {
        await new Promise(resolve => {
          finish = resolve;
        });
        return new Response(JSON.stringify(marketFactsFixture()));
      },
    });
    const result = markets.facts({ symbol: 'SMPL' });
    enabled = false;
    finish();
    assert.equal((await result).data, null);
    assert.equal(store.cache.get('market-facts:v2:SMPL'), null);
  }));

test('facts refuse oversized responses and redirects, and use an ephemeral bounded Yahoo session after 401', async () =>
  workspace(async store => {
    let calls = 0;
    const markets = createMarkets(store, {
      fetchImpl: async (url, options) => {
        calls++;
        const path = new URL(url);
        if (path.hostname === 'fc.yahoo.com') {
          assert.equal(options.redirect, 'manual');
          return new Response('', {
            status: 302,
            headers: { 'set-cookie': 'A3=synthetic-session; Secure', location: 'https://untrusted.example' },
          });
        }
        if (path.pathname.endsWith('getcrumb')) {
          assert.equal(options.headers.Cookie, 'A3=synthetic-session');
          // As the service does: the crumb is text, and asking for JSON is refused.
          if (options.headers.Accept !== 'text/plain') return new Response('', { status: 406 });
          return new Response('synthetic-crumb');
        }
        assert.equal(options.redirect, 'error');
        if (!path.searchParams.has('crumb')) return new Response('', { status: 401 });
        assert.equal(path.searchParams.get('crumb'), 'synthetic-crumb');
        return new Response(JSON.stringify(marketFactsFixture()));
      },
    });
    assert.equal((await markets.facts({ symbol: 'SMPL' })).data.kind, 'Stock');
    assert.equal(calls, 4);
    assert.ok(!JSON.stringify(store.cache.get('market-facts:v2:SMPL')).includes('synthetic-session'));
    const large = createMarkets(store, { fetchImpl: async () => new Response('x'.repeat(4000001)) });
    assert.equal((await large.facts({ symbol: 'LARGE' })).data, null);
    const redirect = createMarkets(store, {
      fetchImpl: async () => new Response('', { status: 302, headers: { location: 'https://untrusted.example' } }),
    });
    assert.equal((await redirect.facts({ symbol: 'REDIRECT' })).data, null);
  }));

test('facts API returns validated public data through the normal handler without opening a server', async () =>
  workspace(async store => {
    const markets = createMarkets(store, { fetchImpl: async () => new Response(JSON.stringify(marketFactsFixture())) });
    const handler = createHandler(store, null, undefined, undefined, undefined, { markets });
    const { status, json } = await localClient(handler)('markets/facts', { symbol: 'SMPL' });
    assert.equal(status, 200);
    assert.equal(json.data.metrics.marketCap, '1234567890');
  }));
