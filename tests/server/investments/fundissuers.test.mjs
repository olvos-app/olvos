// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A fund's countries and sectors from its issuer: read whole, found by ISIN, asked rarely. Synthetic answers in each
// issuer's shape (not real fund data).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as XLSX from 'xlsx';

import {
  fromAmundi,
  fromIShares,
  fromSpdr,
  indexOf,
  issuerByTicker,
  issuerFacts,
  linesOf,
  spdrFile,
  standInFacts,
  summed,
  tickerOf,
} from '../../../server/investments/fundissuers.mjs';
import { createProviderFacts, PROVIDER_FACTS_KEY } from '../../../server/investments/providerfacts.mjs';
import { createProviders } from '../../../server/markets/providers.mjs';
import { withStore } from '../../lib/store.mjs';

const json = body => new Response(JSON.stringify(body));
const column = value => ({ value });
const holdings = (rows, asOf = 20261030) => ({
  componentsByNameMap: {
    holdings: {
      containersByNameMap: {
        all: {
          dataPointsByNameMap: {
            asOfDate: column(asOf),
            holdingPercent: column(rows.map(r => r[0])),
            countryOfRisk: column(rows.map(r => r[1])),
            sectorName: column(rows.map(r => r[2])),
            isin: column(rows.map(r => r[3] ?? '-')),
            marketCurrencyCode: column(rows.map(r => r[4] ?? '-')),
            issueName: column(rows.map(r => r[5] ?? 'Cash')),
          },
        },
      },
    },
  },
});
const ROWS = [
  [40, 'United States', 'Information Technology', 'XX0000000019', 'USD', 'Example One'],
  [20, 'United States', 'Financials', 'XX0000000027', 'USD', 'Example Two'],
  [25, 'Germany', 'Industrials', 'XX0000000035', 'EUR', 'Example Three'],
  [10, 'Japan', 'Information Technology', 'XX0000000043', 'JPY', 'Example Four'],
  [4.5, '-', 'Cash and/or Derivatives'],
];
const words = name =>
  ({ 'Information Technology': 'Technology', Financials: 'Financial Services', Industrials: 'Industrials' })[name] ??
  null;
const FUND = 'IE00B0000014';

test('weights are summed by name, as percentages, and refused when they pass the whole', () => {
  assert.deepEqual(
    summed([
      { name: 'a', weight: 0.25 },
      { name: 'b', weight: 0.5 },
      { name: 'a', weight: 0.125 },
      { name: '', weight: 0.1 },
      { name: 'c', weight: -1 },
      { name: 'b', weight: -0.1 },
    ]),
    [
      { name: 'b', weight: 40 },
      { name: 'a', weight: 37.5 },
    ],
    'a short line takes from its own name; a name left below nothing is left out',
  );
  assert.deepEqual(
    summed([
      { name: 'a', weight: 0.6 },
      { name: 'b', weight: 0.402 },
    ]).map(w => w.weight),
    [59.8802, 40.1198],
    'a rounding above the whole is brought back to it',
  );
  assert.equal(summed([{ name: 'a', weight: 1.2 }]), null);
  assert.equal(summed([]), null);
});

test('holdings become ISIN, currency and percent lines, largest first; lines with no ISIN stay outside', () => {
  assert.deepEqual(
    linesOf([
      { isin: 'XX0000000019', currency: 'USD', weight: 0.25 },
      { isin: ' xx0000000027 ', currency: 'eur', name: ' Example  Two ', weight: 0.5 },
      { isin: 'XX0000000019', currency: 'GBP', name: 'Example One', weight: 0.125 },
      { isin: '-', currency: 'USD', weight: 0.1 },
      { isin: 'XX0000000035', currency: '', weight: 0.05 },
      { isin: 'XX0000000043', currency: 'USD', weight: 0 },
      { isin: 'XX0000000050', currency: 'USD', weight: 'n/a' },
    ]),
    [
      ['XX0000000027', 'EUR', 50, 'Example Two'],
      ['XX0000000019', 'USD', 37.5, 'Example One'],
      ['XX0000000035', null, 5, null],
    ],
    'one security’s lines summed under its first currency and name; no weight, no line',
  );
  assert.deepEqual(
    linesOf([
      { isin: 'XX0000000019', weight: 0.6 },
      { isin: 'XX0000000027', weight: 0.402 },
    ]).map(line => line[2]),
    [59.8802, 40.1198],
    'a rounding above the whole is brought back to it',
  );
  assert.equal(linesOf([{ isin: 'XX0000000019', weight: 1.2 }]), null);
  assert.equal(linesOf([{ isin: '-', weight: 1 }]), null);
});

test('an iShares list becomes countries by code and sectors in the app’s words; cash stays outside', () => {
  const facts = fromIShares(holdings(ROWS), words);
  assert.equal(facts.asOf, '2026-10-30');
  assert.deepEqual(facts.countryWeights, [
    { name: 'US', weight: 60 },
    { name: 'DE', weight: 25 },
    { name: 'JP', weight: 10 },
  ]);
  assert.deepEqual(facts.sectorWeights, [
    { name: 'Technology', weight: 50 },
    { name: 'Industrials', weight: 25 },
    { name: 'Financial Services', weight: 20 },
  ]);
  assert.deepEqual(facts.lines, [
    ['XX0000000019', 'USD', 40, 'Example One'],
    ['XX0000000035', 'EUR', 25, 'Example Three'],
    ['XX0000000027', 'USD', 20, 'Example Two'],
    ['XX0000000043', 'JPY', 10, 'Example Four'],
  ]);
  assert.equal(fromIShares({}, words), null);
  assert.equal(fromIShares(holdings([]), words), null);
});

test('an Amundi breakdown is read for its own fund, the index before the basket', () => {
  const body = {
    products: [
      {
        productId: FUND,
        breakDowns: [
          { aggregationField: 'FUND_COUNTRIES', breakDownData: [{ aggregationName: 'France', weight: 1 }] },
          {
            aggregationField: 'INDEX_COUNTRIES',
            breakDownData: [
              { aggregationName: 'United States', weight: 0.7 },
              { aggregationName: 'Japan', weight: 0.2 },
            ],
          },
          { aggregationField: 'FUND_SECTORS', breakDownData: [{ aggregationName: 'Financials', weight: 0.4 }] },
        ],
      },
    ],
  };
  const facts = fromAmundi(body, FUND, words);
  assert.deepEqual(facts.countryWeights, [
    { name: 'US', weight: 70 },
    { name: 'JP', weight: 20 },
  ]);
  assert.deepEqual(facts.sectorWeights, [{ name: 'Financial Services', weight: 40 }]);
  assert.equal(facts.lines, null, 'no lines asked for, none read');
  assert.equal(fromAmundi(body, 'IE00B0000022', words), null);
});

/** An Amundi answer for `isin`, holding `lines` ([ISIN, currency, fraction]) by the given replication. */
const amundi = (isin, replication, lines) => ({
  products: [
    {
      productId: isin,
      characteristics: { ISIN: isin, FUND_REPLICATION_METHODOLOGY: replication },
      breakDowns: [
        {
          aggregationField: 'INDEX_COUNTRIES',
          breakDownData: [
            { aggregationName: 'United States', weight: 0.7 },
            { aggregationName: 'Japan', weight: 0.3 },
          ],
        },
      ],
      composition: {
        totalNumberOfInstruments: lines.length,
        compositionData: lines.map(([line, currency, weight]) => ({
          compositionCharacteristics: { isin: line, currency, weight, name: `Holding ${line.slice(-3)}` },
          weight,
        })),
      },
    },
  ],
});

test('an Amundi fund’s lines are its holdings when it holds the shares, and nothing when it holds a swap', () => {
  const lines = [
    ['XX0000000019', 'USD', 0.7],
    ['XX0000000043', 'JPY', 0.3],
  ];
  assert.deepEqual(fromAmundi(amundi(FUND, 'Direct(Physical)', lines), FUND, words).lines, [
    ['XX0000000019', 'USD', 70, 'Holding 019'],
    ['XX0000000043', 'JPY', 30, 'Holding 043'],
  ]);
  const swap = fromAmundi(amundi(FUND, 'Indirect(Swap Based)', [['XX0000000050', 'EUR', 1]]), FUND, words);
  assert.equal(swap.lines, null, 'a basket held for a swap is not what the fund follows');
  assert.equal(swap.countryWeights[0].name, 'US', 'its index still gives its countries');
});

/** Stand-ins for the issuers' services: iShares knows `known`, Amundi `amundiFunds` (answers by ISIN). */
function issuers({ known = [FUND], down = () => false, funds = [], amundiFunds = {} } = {}) {
  const asked = [];
  const fetchImpl = async (url, init) => {
    const { hostname, pathname, searchParams } = new URL(url);
    asked.push(`${hostname}${pathname.includes('search') ? ' find' : init?.method === 'POST' ? ' ask' : ' read'}`);
    if (down(hostname)) return new Response('', { status: 503 });
    assert.match(init.headers['User-Agent'], /^Olvos/);
    if (hostname === 'www.ishares.com' && pathname.includes('search')) {
      assert.equal(String(init.body ?? ''), '', 'only the ISIN is sent');
      const query = searchParams.get('query');
      // By ISIN: the fund itself. By words: every fund whose name holds them, as a search would.
      return json({
        results: known.includes(query)
          ? [{ portfolioId: '4242' }]
          : funds.filter(f => f.fundName.toLowerCase().includes(query)),
      });
    }
    if (hostname === 'www.ishares.com') {
      assert.equal(searchParams.get('portfolioId'), '4242');
      return json(holdings(ROWS));
    }
    if (hostname === 'www.ssga.com') return json({ data: { funds: { etfs: { datas: [] } } } });
    if (hostname === 'www.amundietf.de') {
      assert.deepEqual(Object.keys(JSON.parse(init.body)).sort(), [
        'breakDown',
        'characteristics',
        'composition',
        'context',
        'historics',
        'metrics',
        'productIds',
        'productType',
      ]);
      const [isin] = JSON.parse(init.body).productIds;
      return json(amundiFunds[isin] ?? { products: [] });
    }
    return assert.fail(`unexpected request to ${hostname}`);
  };
  return { asked, fetchImpl };
}

test('a fund is found at its issuer, a fund nobody has is "none", and an issuer being away is neither', async () => {
  const { asked, fetchImpl } = issuers();
  const found = await issuerFacts(FUND, null, { fetchImpl, sectorOf: words });
  assert.equal(found.issuer, 'ishares');
  assert.equal(found.facts.countryWeights[0].name, 'US');
  assert.deepEqual(asked, ['www.ishares.com find', 'www.ishares.com read']);
  asked.length = 0;
  await issuerFacts(FUND, { issuer: found.issuer, ref: found.ref }, { fetchImpl, sectorOf: words });
  assert.deepEqual(asked, ['www.ishares.com read']);
  assert.equal(await issuerFacts('IE00B0000022', null, { fetchImpl, sectorOf: words }), null);
  assert.equal(await issuerFacts('not an isin', null, { fetchImpl: () => assert.fail('nothing to ask') }), null);
  const away = issuers({ down: host => host === 'www.ishares.com' });
  await assert.rejects(
    issuerFacts('IE00B0000022', null, { fetchImpl: away.fetchImpl, sectorOf: words }),
    /Unavailable/,
  );
  assert.ok(away.asked.includes('www.amundietf.de ask'), 'the next issuer is still asked');
  const memo = new Map();
  const twice = issuers();
  await issuerFacts('IE00B0000022', null, { fetchImpl: twice.fetchImpl, memo });
  await issuerFacts('IE00B0000030', null, { fetchImpl: twice.fetchImpl, memo });
  assert.equal(twice.asked.filter(a => a.split(' ')[0] === 'www.ssga.com').length, 1);
});

test('the facts job: the issuer’s whole answer stands, is remembered, and spares the price service its lookups', async () => {
  await withStore(async store => {
    const providers = createProviders(store);
    providers.configure({ off: ['wikidata'] });
    const { asked, fetchImpl } = issuers();
    const looked = [];
    const yahooFacts = async ({ symbol }) => {
      looked.push(symbol);
      return symbol.endsWith('.DE')
        ? {
            data: {
              metrics: { expenseRatio: 0.002 },
              sectors: [{ name: 'energy', weight: 1 }],
              holdings: [{ symbol: symbol === 'FUND.DE' ? 'TOP' : 'ELSE', weight: 0.4 }],
            },
          }
        : { data: { country: 'France' } };
    };
    let now = new Date('2026-11-02T12:00:00Z');
    const job = createProviderFacts(store, { yahooFacts, providers, fetchImpl, now: () => now, pause: 0 });
    const held = [
      { key: 'fund', symbol: 'FUND', currency: 'EUR', isin: FUND, assetClass: 'ETF', listing: 'FUND.DE' },
      { key: 'other', symbol: 'OTHR', currency: 'EUR', isin: 'IE00B0000022', assetClass: 'ETF', listing: 'OTHR.DE' },
    ];
    await job.refresh(held);
    const facts = job.entries().fund;
    assert.deepEqual(
      facts.countryWeights.map(w => [w.name, w.weight]),
      [
        ['US', 60],
        ['DE', 25],
        ['JP', 10],
      ],
    );
    assert.equal(facts.sectorWeights[0].name, 'Technology', 'the issuer’s sectors stand before the price service’s');
    assert.equal(facts.annualCharge, '0.2');
    assert.equal(facts.asOf, '2026-10-30', 'dated as the issuer dates it');
    assert.match(facts.reference, /^iShares, /);
    assert.ok(!looked.includes('TOP'), 'no look-through of the largest holdings for a fund its issuer described');
    assert.deepEqual(
      job.entries().other.countryWeights.map(w => [w.name, w.weight]),
      [['FR', 40]],
    );
    asked.length = 0;
    now = new Date('2026-11-20T12:00:00Z');
    await job.refresh(held);
    assert.deepEqual(asked, [], 'nothing is due within the month');
    // A month on: the known fund is read at its issuer directly, and the other is looked for once more.
    now = new Date('2026-12-05T12:00:00Z');
    await job.refresh(held);
    assert.deepEqual(asked, [
      'www.ishares.com read',
      'www.ishares.com find',
      'www.amundietf.de ask',
      'www.ssga.com read',
    ]);
    // An issuer that can't be reached costs nothing already known.
    const away = issuers({ down: () => true });
    now = new Date('2027-01-10T12:00:00Z');
    await createProviderFacts(store, {
      yahooFacts,
      providers,
      fetchImpl: away.fetchImpl,
      now: () => now,
      pause: 0,
    }).refresh(held);
    assert.equal(job.entries().fund.countryWeights[0].weight, 60);
  });
});

test('SPDR: a fund’s file is found in the list of funds, and its sheet read for the fund it names', () => {
  const path = '/library-content/products/fund-data/etfs/emea/holdings-daily-emea-en-abcd-gy.xlsx';
  const list = (docs, keywords = `Sample fund, ABCD, ${FUND}, Core`) => ({
    data: {
      funds: {
        etfs: {
          datas: [
            {
              keywords,
              documentPdf: [
                { docType: 'Factsheet', docs: [{ path: '/x.pdf' }] },
                { docType: 'Holdings-daily', docs },
              ],
            },
          ],
        },
      },
    },
  });
  assert.equal(spdrFile(list([{ path }]), FUND), path);
  assert.equal(spdrFile(list([{ path }]), 'IE00B0000022'), null);
  assert.equal(
    spdrFile(list([{ path }], `Sample, X${FUND}`), FUND),
    null,
    'the ISIN whole, not a part of another word',
  );
  assert.equal(
    spdrFile(list([{ path: 'https://elsewhere.example/holdings.xlsx' }]), FUND),
    null,
    'only a file of its own',
  );
  assert.equal(spdrFile({}, FUND), null);
  const sheet = [
    ['Fund Name:', 'Sample fund'],
    ['ISIN:', FUND],
    ['Holdings As Of:', '03-Nov-2026'],
    [],
    ['ISIN', 'Security Name', 'Currency', 'Percent of Fund', 'Trade Country Name', 'Sector Classification'],
    ['XX0000000019', 'One', 'USD', '55.5', 'United States', 'Information Technology'],
    ['XX0000000027', 'Two', 'EUR', 30, 'Germany', 'Industrials'],
    ['XX0000000035', 'Three', 'RUB', 0, 'Russia', 'Energy'],
    ['-', 'Cash', 'USD', '0.5', '-', '-'],
    ['A closing note about the file'],
    ['[object Object]', '[object Object]', '[object Object]', '[object Object]'],
  ];
  const facts = fromSpdr(sheet, FUND, words);
  assert.equal(facts.asOf, '2026-11-03');
  assert.deepEqual(facts.countryWeights, [
    { name: 'US', weight: 55.5 },
    { name: 'DE', weight: 30 },
  ]);
  assert.deepEqual(facts.sectorWeights, [
    { name: 'Technology', weight: 55.5 },
    { name: 'Industrials', weight: 30 },
  ]);
  assert.deepEqual(
    facts.lines,
    [
      ['XX0000000019', 'USD', 55.5, 'One'],
      ['XX0000000027', 'EUR', 30, 'Two'],
    ],
    'a line held at nothing, cash and the rows after the table are left out',
  );
  assert.equal(fromSpdr(sheet, 'IE00B0000022', words), null, 'another fund’s file is no answer');
  assert.equal(fromSpdr([['ISIN:', FUND]], FUND, words), null);
});

/** Runs `fn` over a fresh store and its providers. */
async function job(fn) {
  await withStore(async store => {
    const providers = createProviders(store);
    providers.configure({ off: ['wikidata'] });
    await fn(store, providers);
  });
}
const isins = ['IE00B0000014', 'IE00B0000022', 'IE00B0000030', 'IE00B0000048', 'IE00B0000055'];
const five = isins.map((isin, i) => ({
  key: `f${i}`,
  symbol: `F${i}`,
  currency: 'EUR',
  isin,
  assetClass: 'ETF',
  listing: `F${i}.DE`,
}));
const priced = async ({ symbol }) =>
  symbol.endsWith('.DE')
    ? {
        data: {
          metrics: { expenseRatio: 0.002 },
          sectors: [{ name: 'energy', weight: 1 }],
          holdings: [{ symbol: 'TOP', weight: 0.05 }],
        },
      }
    : { data: { country: 'France' } };

test('issuers away for a whole run: no fund trades its whole answer for a lesser one', () =>
  job(async (store, providers) => {
    let now = new Date('2026-11-02T12:00:00Z');
    const up = issuers({ known: isins });
    await createProviderFacts(store, {
      yahooFacts: priced,
      providers,
      fetchImpl: up.fetchImpl,
      now: () => now,
      pause: 0,
    }).refresh(five);
    now = new Date('2026-12-05T12:00:00Z');
    const away = issuers({ down: () => true });
    const later = createProviderFacts(store, {
      yahooFacts: priced,
      providers,
      fetchImpl: away.fetchImpl,
      now: () => now,
      pause: 0,
    });
    await later.refresh(five);
    for (const fund of five) {
      assert.equal(later.entries()[fund.key].countryWeights[0].weight, 60, `${fund.key} keeps the issuer’s answer`);
    }
    assert.equal(away.asked.length, 3, 'after three in a row the rest wait for the next run');
    now = new Date('2026-12-06T12:00:00Z');
    up.asked.length = 0;
    await createProviderFacts(store, {
      yahooFacts: priced,
      providers,
      fetchImpl: up.fetchImpl,
      now: () => now,
      pause: 0,
    }).refresh(five);
    assert.equal(up.asked.filter(a => a.endsWith('read')).length, 5);
  }));

test('the price service away: a new fund is read again next run; a known one keeps its charge and sectors', () =>
  job(async (store, providers) => {
    let now = new Date('2026-11-02T12:00:00Z');
    const up = issuers({ known: isins });
    const silent = async () => {
      throw Error('unavailable');
    };
    const one = five.slice(0, 1);
    const first = createProviderFacts(store, {
      yahooFacts: silent,
      providers,
      fetchImpl: up.fetchImpl,
      now: () => now,
      pause: 0,
    });
    await first.refresh(one);
    assert.equal(first.entries().f0.countryWeights[0].name, 'US', 'what the issuer said is shown meanwhile');
    assert.equal(first.entries().f0.annualCharge, null);
    now = new Date('2026-11-03T12:00:00Z');
    const second = createProviderFacts(store, {
      yahooFacts: priced,
      providers,
      fetchImpl: up.fetchImpl,
      now: () => now,
      pause: 0,
    });
    assert.equal((await second.refresh(one)).checked, 1, 'due again the next day');
    assert.equal(second.entries().f0.annualCharge, '0.2');
    // A month on, with the price service away again: nothing known is lost.
    now = new Date('2026-12-10T12:00:00Z');
    const third = createProviderFacts(store, {
      yahooFacts: silent,
      providers,
      fetchImpl: up.fetchImpl,
      now: () => now,
      pause: 0,
    });
    await third.refresh(one);
    assert.equal(third.entries().f0.annualCharge, '0.2');
    assert.equal(third.entries().f0.countryWeights[0].weight, 60);
    now = new Date('2026-12-11T12:00:00Z');
    assert.equal((await third.refresh(one)).checked, 0, 'and it waits its month');
  }));

test('a remembered place that keeps failing is looked for afresh, and a fund no longer held is forgotten', () =>
  job(async (store, providers) => {
    let now = new Date('2026-11-02T12:00:00Z');
    const up = issuers({ known: isins });
    await createProviderFacts(store, {
      yahooFacts: priced,
      providers,
      fetchImpl: up.fetchImpl,
      now: () => now,
      pause: 0,
    }).refresh(five.slice(0, 2));
    const remembered = () => store.cache.get(PROVIDER_FACTS_KEY).issuers;
    assert.deepEqual(Object.keys(remembered()), isins.slice(0, 2));
    const one = five.slice(0, 1);
    const away = issuers({ down: () => true });
    for (const day of ['2026-12-05', '2026-12-06', '2026-12-07']) {
      now = new Date(`${day}T12:00:00Z`);
      await createProviderFacts(store, {
        yahooFacts: priced,
        providers,
        fetchImpl: away.fetchImpl,
        now: () => now,
        pause: 0,
      }).refresh(one);
    }
    assert.deepEqual(remembered(), {}, 'the failing place is dropped, and the fund that left with it');
    now = new Date('2026-12-08T12:00:00Z');
    up.asked.length = 0;
    const back = createProviderFacts(store, {
      yahooFacts: priced,
      providers,
      fetchImpl: up.fetchImpl,
      now: () => now,
      pause: 0,
    });
    await back.refresh(one);
    assert.deepEqual(up.asked, ['www.ishares.com find', 'www.ishares.com read']);
    assert.equal(back.entries().f0.countryWeights[0].weight, 60);
  }));

test('an issuer’s sector list that leaves part of the fund out gives way to a fuller one', () =>
  job(async (store, providers) => {
    const now = new Date('2026-11-02T12:00:00Z');
    // The job's own words don't know this sector name: that part drops out of the issuer's list.
    const fetchImpl = async url => {
      const { pathname } = new URL(url);
      if (pathname.includes('search')) return json({ results: [{ portfolioId: '7' }] });
      return json(
        holdings([
          [60, 'United States', 'Information Technology'],
          [40, 'Germany', 'A sector nobody maps'],
        ]),
      );
    };
    const made = createProviderFacts(store, { yahooFacts: priced, providers, fetchImpl, now: () => now, pause: 0 });
    await made.refresh(five.slice(0, 1));
    assert.deepEqual(made.entries().f0.sectorWeights, [{ name: 'Energy', weight: 100 }], 'the fuller list stands');
    assert.equal(made.entries().f0.countryWeights.length, 2, 'beside the issuer’s countries');
    const alone = createProviderFacts(store, {
      yahooFacts: async () => ({ data: {} }),
      providers,
      fetchImpl,
      now: () => new Date('2026-12-10T12:00:00Z'),
      pause: 0,
    });
    await alone.refresh(five.slice(0, 1));
    assert.deepEqual(alone.entries().f0.sectorWeights, [{ name: 'Technology', weight: 60 }]);
  }));

test('the index a fund follows is read from its name, and only a known maker’s index counts', () => {
  assert.equal(indexOf('Vanguard S&P 500 UCITS ETF (USD) Distributing'), 's&p 500');
  assert.equal(indexOf('Amundi Core S&P 500® UCITS ETF USD (Acc)'), 's&p 500');
  assert.equal(indexOf('Invesco EQQQ NASDAQ-100 UCITS ETF Dist'), 'nasdaq 100');
  assert.equal(indexOf('Vanguard FTSE All-World UCITS ETF USD Acc'), 'ftse all world');
  assert.equal(
    indexOf('Vanguard S&P 500 Information Technology Sector UCITS ETF'),
    's&p 500 information technology sector',
  );
  assert.equal(
    indexOf('Xtrackers II Global Government Bond UCITS ETF 5C EUR Hedged'),
    null,
    'no maker named: not guessed',
  );
  assert.equal(indexOf('Example Growth Fund'), null);
  assert.equal(indexOf(null), null);
  assert.equal(indexOf('Xtrackers DAX UCITS ETF 1C'), 'dax', 'the maker’s name may be the whole of it');
  // A word before the maker's name says something this can't weigh: no index is read.
  for (const name of [
    'WisdomTree Short S&P 500',
    'Invesco Equal Weight S&P 500 UCITS ETF',
    'iShares ESG Screened S&P 500 ETF',
    'Xtrackers ESG MSCI World UCITS ETF 1C',
    'Somebody Else S&P 500 UCITS ETF',
  ]) {
    assert.equal(indexOf(name), null, name);
  }
  assert.equal(indexOf('iShares S&P 500 Equal Weight UCITS ETF'), 's&p 500 equal weight');
  assert.equal(
    indexOf('Vanguard MSCI World (my savings plan, the joint one with a friend)'),
    null,
    'somebody’s own wording is no index',
  );
});

const OTHERS = [
  { fundName: 'iShares S&P 500 Information Technology Sector UCITS ETF', portfolioId: '1' },
  // Funds that don't hold the index's own shares at their own weights stand in for nobody.
  { fundName: 'iShares S&P 500 Swap UCITS ETF USD (Acc)', portfolioId: '2' },
  { fundName: 'iShares S&P 500 EUR Hedged UCITS ETF (Acc)', portfolioId: '3' },
  { fundName: 'iShares Core S&P 500 UCITS ETF USD (Acc)', portfolioId: '4242' },
  { fundName: 'iShares MSCI ACWI UCITS ETF', portfolioId: '4242' },
];

test('a fund nobody here runs takes its countries from another fund on the same index, or a similar one', async () => {
  const { asked, fetchImpl } = issuers({ known: [], funds: OTHERS });
  const same = await standInFacts('Vanguard S&P 500 UCITS ETF (USD) Distributing', null, {
    fetchImpl,
    sectorOf: words,
  });
  assert.deepEqual(
    [same.issuer, same.via, same.ref.id],
    ['ishares', 'same', '4242'],
    'the whole index, not a part of it',
  );
  assert.equal(same.facts.countryWeights[0].name, 'US');
  assert.equal(same.index, 's&p 500');
  asked.length = 0;
  await standInFacts('Vanguard S&P 500 UCITS ETF (USD) Accumulating', same, { fetchImpl, sectorOf: words });
  assert.deepEqual(asked, ['www.ishares.com read']);
  asked.length = 0;
  const moved = await standInFacts('Vanguard MSCI ACWI UCITS ETF', same, { fetchImpl, sectorOf: words });
  assert.equal(moved.index, 'msci acwi');
  assert.deepEqual(asked, ['www.ishares.com find', 'www.ishares.com read']);
  const similar = await standInFacts('Vanguard FTSE All-World UCITS ETF', null, { fetchImpl, sectorOf: words });
  assert.equal(similar.via, 'similar');
  assert.equal(
    await standInFacts('Vanguard S&P 400 UCITS ETF', null, { fetchImpl, sectorOf: words }),
    null,
    'no fund on it here',
  );
  assert.equal(
    await standInFacts('Example Growth Fund', null, { fetchImpl: () => assert.fail('nothing to ask') }),
    null,
  );
  const away = issuers({ down: () => true });
  await assert.rejects(standInFacts('Vanguard S&P 500 UCITS ETF', null, { fetchImpl: away.fetchImpl }), /Unavailable/);
});

test('the facts job: a fund no issuer here runs is described by its index, says so, and is remembered', () =>
  job(async (store, providers) => {
    let now = new Date('2026-11-02T12:00:00Z');
    const { asked, fetchImpl } = issuers({ known: [], funds: OTHERS });
    const held = [
      {
        key: 'sp',
        name: 'Vanguard S&P 500 UCITS ETF (USD) Distributing',
        symbol: 'F0',
        currency: 'EUR',
        isin: isins[0],
        assetClass: 'ETF',
        listing: 'F0.DE',
      },
      {
        key: 'bond',
        name: 'Xtrackers II Global Government Bond UCITS ETF',
        symbol: 'F1',
        currency: 'EUR',
        isin: isins[1],
        assetClass: 'ETF',
        listing: 'F1.DE',
      },
    ];
    const made = createProviderFacts(store, { yahooFacts: priced, providers, fetchImpl, now: () => now, pause: 0 });
    await made.refresh(held);
    const facts = made.entries().sp;
    assert.equal(facts.countryWeights[0].weight, 60);
    assert.match(facts.reference, /^iShares \(the same index\), /);
    assert.equal(facts.annualCharge, '0.2', 'the charge is still the fund’s own');
    assert.deepEqual(
      made.entries().bond.countryWeights,
      [{ name: 'FR', weight: 5 }],
      'no index in the name: its largest holdings',
    );
    asked.length = 0;
    now = new Date('2026-12-05T12:00:00Z');
    await made.refresh(held.slice(0, 1));
    assert.deepEqual(
      asked.filter(a => a.split(' ')[0] === 'www.ishares.com'),
      ['www.ishares.com find', 'www.ishares.com read'],
    );
    assert.deepEqual(
      Object.keys(store.cache.get(PROVIDER_FACTS_KEY).standIns),
      ['sp'],
      'the fund no longer held is forgotten',
    );
  }));

test('the facts job: a fund with no ISIN is described by its index; a stand-in that says nothing isn’t kept', () =>
  job(async (store, providers) => {
    const now = new Date('2026-11-02T12:00:00Z');
    const sent = [];
    const up = issuers({ known: [], funds: OTHERS });
    const fetchImpl = (url, init) => {
      sent.push(String(url));
      return up.fetchImpl(url, init);
    };
    const held = [
      {
        key: 'sp',
        name: 'Vanguard S&P 500 UCITS ETF',
        symbol: 'F0',
        currency: 'EUR',
        isin: null,
        assetClass: 'ETF',
        listing: 'F0.DE',
      },
    ];
    const made = createProviderFacts(store, { yahooFacts: priced, providers, fetchImpl, now: () => now, pause: 0 });
    await made.refresh(held);
    assert.equal(made.entries().sp.countryWeights[0].weight, 60);
    assert.equal(new URL(sent[0]).searchParams.get('query'), 's&p 500', 'the index’s name is all that is asked');
    const empty = async url =>
      new URL(url).pathname.includes('search') ? json({ results: OTHERS }) : json(holdings([[100, '-', '-']]));
    const none = createProviderFacts(store, {
      yahooFacts: priced,
      providers,
      fetchImpl: empty,
      now: () => new Date('2026-12-10T12:00:00Z'),
      pause: 0,
    });
    await none.refresh([{ ...held[0], key: 'other' }]);
    assert.equal(store.cache.get(PROVIDER_FACTS_KEY).standIns.other.none, true);
    assert.deepEqual(none.entries().other.countryWeights, [{ name: 'FR', weight: 5 }], 'its largest holdings');
  }));

test('the facts job: a fund on a swap keeps its own countries and takes its holdings from a fund on its index', () =>
  job(async (store, providers) => {
    const now = new Date('2026-11-02T12:00:00Z');
    const own = [['XX0000000027', 'EUR', 1]];
    const { fetchImpl } = issuers({
      known: [],
      funds: OTHERS,
      amundiFunds: {
        [isins[0]]: amundi(isins[0], 'Indirect(Swap Based)', [['XX0000000050', 'EUR', 1]]),
        [isins[1]]: amundi(isins[1], 'Direct(Physical)', own),
      },
    });
    const held = [
      { key: 'swap', name: 'Amundi S&P 500 Swap UCITS ETF', isin: isins[0] },
      { key: 'held', name: 'Amundi Example Physical UCITS ETF', isin: isins[1] },
      { key: 'gone', name: 'Example Growth Fund', isin: isins[2] },
    ].map((h, i) => ({ ...h, symbol: `F${i}`, currency: 'EUR', assetClass: 'ETF', listing: `F${i}.DE` }));
    const made = createProviderFacts(store, { yahooFacts: priced, providers, fetchImpl, now: () => now, pause: 0 });
    await made.refresh(held);
    assert.equal(made.entries().swap.countryWeights[0].name, 'US', 'its countries are its own issuer’s');
    assert.match(made.entries().swap.reference, /^Amundi/);
    const lines = made.lines();
    assert.deepEqual(
      lines.swap.lines[0],
      ['XX0000000019', 'USD', 40, 'Example One'],
      'the stand-in’s holdings, not the basket',
    );
    assert.equal(lines.swap.source, 'iShares (the same index)');
    assert.equal(lines.swap.via, 'same');
    assert.deepEqual(lines.held.lines, [['XX0000000027', 'EUR', 100, 'Holding 027']]);
    assert.equal(lines.held.source, 'Amundi');
    assert.equal(lines.gone, undefined, 'no holdings known, none kept');
    const standIns = store.cache.get(PROVIDER_FACTS_KEY).standIns;
    assert.equal(standIns.swap.issuer, 'ishares', 'remembered for next time');
    assert.equal(standIns.held, undefined, 'a fund holding its own shares needs none');
    await made.refresh(held.slice(1));
    assert.deepEqual(Object.keys(made.lines()), ['held'], 'a fund no longer held is forgotten');
  }));

test('a fund held without an ISIN is found at its issuer by ticker, only at the issuer its name says runs it', async () => {
  assert.deepEqual(['ABCD.L', 'abcd', 'ABCD:LN', '', '.L', 'TOOLONGNAME.L'].map(tickerOf), [
    'ABCD',
    'ABCD',
    'ABCD',
    null,
    null,
    null,
  ]);
  const sent = [];
  const fetchImpl = async url => {
    const { hostname, pathname, searchParams } = new URL(url);
    sent.push(`${hostname} ${pathname.includes('search') ? searchParams.get('query') : 'read'}`);
    if (pathname.includes('search')) {
      // A near miss first, as the search answers: only the share class trading under the ticker counts.
      return json({
        results: [
          { fundName: 'iShares Other UCITS ETF', fundTicker: [], portfolioId: '1' },
          { fundName: 'iShares Example UCITS ETF USD (Acc)', fundTicker: ['ABCD', 'ABCDX'], portfolioId: '4242' },
        ],
      });
    }
    assert.equal(searchParams.get('portfolioId'), '4242');
    return json(holdings(ROWS));
  };
  const found = await issuerByTicker('ABCD.L', 'iShares Example UCITS ETF', null, { fetchImpl, sectorOf: words });
  assert.deepEqual([found.issuer, found.ref.id, found.isin], ['ishares', '4242', null]);
  assert.equal(found.facts.lines[0][0], 'XX0000000019');
  assert.deepEqual(sent, ['www.ishares.com ABCD', 'www.ishares.com read'], 'only the ticker is asked');
  sent.length = 0;
  assert.equal(await issuerByTicker('ABCD.L', 'Example Defence UCITS ETF', null, { fetchImpl }), null);
  assert.equal(await issuerByTicker('', 'iShares Example', null, { fetchImpl }), null);
  assert.deepEqual(sent, [], 'a fund whose name names no issuer here is asked about nowhere');
  // Remembered: read again where it was found, without a search.
  const again = await issuerByTicker('ABCD.L', 'iShares Example UCITS ETF', found, { fetchImpl, sectorOf: words });
  assert.equal(again.ref.id, '4242');
  assert.deepEqual(sent, ['www.ishares.com read']);
});

test('SPDR knows a fund by ticker in its list of funds, and its file is read for the ISIN the list gives', async () => {
  const path = '/library-content/products/fund-data/etfs/emea/holdings-daily-emea-en-abcd-gy.xlsx';
  const asked = [];
  let file = () => new Response('', { status: 503 });
  const fetchImpl = async url => {
    const { pathname } = new URL(url);
    asked.push(pathname);
    if (pathname.includes('fundfinder')) {
      return json({
        data: {
          funds: {
            etfs: {
              datas: [
                { keywords: `Sample fund, ABCDX, IE00B0000022`, documentPdf: [] },
                {
                  keywords: `Sample fund, ABCD, ABCD GY, ${FUND}`,
                  documentPdf: [{ docType: 'Holdings-daily', docs: [{ path }] }],
                },
              ],
            },
          },
        },
      });
    }
    return file();
  };
  await assert.rejects(issuerByTicker('ABCD.L', 'SS SPDR Example UCITS ETF', null, { fetchImpl }), /Unavailable/);
  assert.deepEqual(asked.slice(1), [path], 'the file of the fund trading under that ticker');
  // The file itself, as the workbook it is.
  const workbook = isin => {
    const book = XLSX.utils.book_new();
    const rows = [
      ['ISIN:', isin],
      ['Holdings As Of:', '30-Oct-2026'],
      ['ISIN', 'Security Name', 'Currency', 'Percent of Fund', 'Trade Country Name', 'Sector Classification'],
      ['XX0000000019', 'Synthetic One', 'USD', 60, 'United States', 'Energy'],
      ['XX0000000027', 'Synthetic Two', 'EUR', 40, 'Germany', 'Utilities'],
    ];
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'holdings');
    return () => new Response(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }));
  };
  const read = () => issuerByTicker('ABCD.L', 'SS SPDR Example UCITS ETF', null, { fetchImpl });
  file = workbook(FUND);
  const found = await read();
  assert.deepEqual([found.issuer, found.isin, found.ref.path], ['spdr', FUND, path]);
  assert.equal(found.facts.asOf, '2026-10-30');
  assert.equal(found.facts.lines.length, 2);
  assert.ok(found.facts.countryWeights && found.facts.sectorWeights);
  file = workbook('IE00B0000022');
  assert.equal((await read())?.facts ?? null, null, 'a file about another fund is no answer');
});

test('the facts job: a fund held without an ISIN takes its issuer’s whole answer, found by ticker and remembered', () =>
  job(async (store, providers) => {
    const now = new Date('2026-11-02T12:00:00Z');
    let searches = 0;
    const fetchImpl = async url => {
      const { pathname } = new URL(url);
      if (pathname.includes('search')) {
        searches++;
        return json({ results: [{ fundName: 'iShares Example', fundTicker: ['ABCD'], portfolioId: '4242' }] });
      }
      return json(holdings(ROWS));
    };
    const held = [
      { key: 'x', name: 'iShares Example UCITS ETF', symbol: 'ABCD.L', currency: 'USD', isin: null, assetClass: 'ETF' },
    ];
    // Another fund under the same ticker on another exchange, whose issuer isn't asked: its "none" is its own.
    const elsewhere = { ...held[0], key: 'y', name: 'Example Defence UCITS ETF', symbol: 'ABCD.DE' };
    const made = createProviderFacts(store, { yahooFacts: priced, providers, fetchImpl, now: () => now, pause: 0 });
    await made.refresh([elsewhere, ...held]);
    assert.equal(made.entries().x.countryWeights[0].name, 'US');
    assert.equal(store.cache.get(PROVIDER_FACTS_KEY).issuers['ticker:ABCD.DE::USD'].none, true);
    assert.equal(made.lines().x.lines.length, 4);
    assert.deepEqual(store.cache.get(PROVIDER_FACTS_KEY).issuers['ticker:ABCD.L::USD'].ref.id, '4242');
    await createProviderFacts(store, {
      yahooFacts: priced,
      providers,
      fetchImpl,
      now: () => new Date('2026-12-10T12:00:00Z'),
      pause: 0,
    }).refresh(held);
    assert.equal(searches, 1, 'found once, then read where it was found');
  }));
