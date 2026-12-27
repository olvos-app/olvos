// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Overlap between held funds from their own holdings, and the securities held through more than one holding.
// Synthetic lines only.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { currencyMix, fundOverlap, overlapOf, tidyName } from '../../../server/investments/fundoverlap.mjs';
import { currencyOfCountry } from '../../../shared/core/countries.mjs';
import { exposureOf, factGaps } from '../../../shared/investments/exposure.mjs';

const A = 'XX0000000019';
const B = 'XX0000000027';
const C = 'XX0000000035';
const D = 'XX0000000043';
const world = [
  [A, 'USD', 50, 'Example One'],
  [B, 'USD', 30, 'Example Two'],
  [C, 'EUR', 20, 'Example Three'],
];
const usa = [
  [A, 'USD', 70, 'Example One'],
  [B, 'USD', 10, 'Example Two'],
  [D, 'USD', 20, 'Example Four'],
];

test('two funds overlap by the smaller weight of every security both hold', () => {
  assert.deepEqual(overlapOf(world, usa), { percent: 60, shared: 2 });
  assert.deepEqual(overlapOf(usa, world), { percent: 60, shared: 2 }, 'the same either way round');
  assert.deepEqual(overlapOf(world, world), { percent: 100, shared: 3 });
  assert.deepEqual(overlapOf(world, [[D, 'USD', 100, null]]), { percent: 0, shared: 0 });
  assert.deepEqual(overlapOf([], world), { percent: 0, shared: 0 });
});

test('only lines held somewhere else leave the server, with their names, and every pair is compared', () => {
  const lines = {
    w: { lines: world, source: 'iShares', asOf: '2026-11-20' },
    u: { lines: usa, source: 'iShares (the same index)', via: 'same', asOf: null },
    bond: { lines: [[D, 'EUR', 100, 'Example Bond']], source: 'Amundi' },
    none: { lines: [] },
  };
  const result = fundOverlap(lines, ['w', 'u', 'bond', 'none', 'missing', '__proto__'], new Set([C]));
  assert.deepEqual(Object.keys(result.funds), ['w', 'u', 'bond']);
  assert.deepEqual(
    result.funds.w,
    {
      source: 'iShares',
      via: null,
      asOf: '2026-11-20',
      count: 3,
      currencies: [
        ['USD', 80],
        ['EUR', 20],
      ],
      lines: [
        [A, 50],
        [B, 30],
        [C, 20],
      ],
    },
    'a line also held directly stays, its currency counted in the fund’s mix and its name given once',
  );
  assert.deepEqual(result.funds.u.lines, [
    [A, 70],
    [B, 10],
    [D, 20],
  ]);
  assert.equal(result.funds.u.via, 'same');
  assert.deepEqual(result.funds.bond.lines, [[D, 100]]);
  assert.deepEqual(result.names, { [A]: 'Example One', [B]: 'Example Two', [C]: 'Example Three', [D]: 'Example Four' });
  assert.deepEqual(
    result.pairs.map(p => [p.a, p.b, p.percent]),
    [
      ['w', 'u', 60],
      ['u', 'bond', 20],
      ['w', 'bond', 0],
    ],
    'most shared first',
  );
  const alone = fundOverlap({ w: lines.w }, ['w']);
  assert.deepEqual(alone.funds.w.lines, [], 'held once, nothing to send');
  assert.deepEqual(alone.pairs, []);
});

test('the same security through two funds and directly is one row with three routes; saved contents come first', () => {
  const fund = (key, metadataKey, extra = {}) => ({
    key,
    metadataKeys: [metadataKey],
    name: `Fund ${key}`,
    assetClass: 'ETF',
    value: 1000,
    facts: { asOf: '2026-11-20', countryWeights: [{ name: 'US', weight: 100 }], ...extra },
  });
  // As the server sends it: D is held in the third fund's holdings saved by hand, so the second fund's D line is kept.
  const overlap = fundOverlap(
    { m1: { lines: world, asOf: '2026-11-24' }, m2: { lines: usa, via: 'same', asOf: null }, m3: { lines: world } },
    ['m1', 'm2', 'm3'],
    new Set([D]),
  );
  const holdings = [
    fund('one', 'm1'),
    fund('two', 'm2'),
    // Contents saved by hand stand before the issuer's: this fund is read from them alone.
    fund('three', 'm3', {
      constituents: [{ name: 'Mine', isin: D, sector: 'Energy', country: 'US', weight: '10' }],
    }),
    { key: 'direct', name: 'Example One', isin: A, assetClass: 'Stock', value: 200, facts: null },
  ];
  const data = exposureOf(holdings, 3200, overlap);
  const one = data.overlaps.find(r => r.key === A);
  assert.equal(one.name, 'Example One');
  assert.equal(one.value, 500 + 700 + 200);
  assert.deepEqual(
    one.routes.map(r => [r.kind, r.name, r.asOf, r.standIn]),
    [
      ['fund', 'Fund one', '2026-11-24', null],
      ['fund', 'Fund two', null, 'same'],
      ['direct', 'Example One', null, null],
    ],
    'each route dated by what it was read from, and a stand-in said',
  );
  const four = data.overlaps.find(r => r.key === D);
  assert.equal(four.value, 200 + 100, 'the issuer’s line meets the holdings saved by hand');
  assert.deepEqual(
    four.routes.map(r => [r.name, r.asOf]),
    [
      ['Fund two', null],
      ['Fund three', '2026-11-20'],
    ],
  );
  assert.deepEqual(data.overlapCoverage, { funds: 3, unchecked: 0 });
  assert.deepEqual(exposureOf(holdings, 3200).overlapCoverage, { funds: 1, unchecked: 2 }, 'without the lines');
  assert.equal(
    data.countries.find(r => r.name === 'US').value,
    2000 + 100,
    'lines change no countries: those still come from the facts',
  );
});

test('a fund earning the overnight rate is cash in all but name: nothing to know, nothing left unchecked', () => {
  const holding = (key, name) => ({ key, name, assetClass: 'ETF', value: 500, positions: 1, facts: null });
  const cash = holding('cash', 'Example EUR Overnight Rate Swap UCITS ETF 1C');
  const money = holding('mm', 'Example USD Money Market Fund');
  const other = holding('bond', 'Example Short Bond UCITS ETF');
  const data = exposureOf([cash, money, other], 1500);
  assert.deepEqual(
    data.sectors.map(r => [r.name, r.kind, r.value]),
    [
      ['Not applicable', 'not-applicable', 1000],
      ['Unknown', 'unknown', 500],
    ],
  );
  assert.deepEqual(data.coverage.country, { known: 0, eligible: 500 });
  assert.deepEqual(data.overlapCoverage, { funds: 0, unchecked: 1 });
  const saved = { ...money, facts: { countryWeights: [{ name: 'US', weight: 100 }] } };
  assert.equal(
    exposureOf([saved], 500).countries.find(r => r.name === 'US')?.value,
    500,
    'weights saved for it still stand',
  );
  assert.deepEqual(
    factGaps([cash, money, other]).map(h => h.key),
    ['bond'],
  );
});

test('names an issuer writes in capitals read in ordinary case; short forms and other names stay', () => {
  assert.deepEqual(
    ['SAMPLE.COM INC', 'EXAMPLE HOLDING NV', 'EXAMPLE CLASS A', 'S&P GLOBAL INC', 'Example Mixed Name', 'ABC PLC'].map(
      tidyName,
    ),
    ['Sample.com Inc', 'Example Holding NV', 'Example Class A', 'S&P Global Inc', 'Example Mixed Name', 'Abc PLC'],
  );
});

test('currencies: a fund by what it holds, a share by its home market, a cash-like fund by the rate it earns', () => {
  assert.deepEqual(currencyMix(world), [
    ['USD', 80],
    ['EUR', 20],
  ]);
  assert.deepEqual(
    currencyMix([
      [A, '-', 50],
      [B, 'USD', 0],
      [C, 'GBP', 10],
    ]),
    [['GBP', 10]],
    'no currency, no weight: outside',
  );
  const overlap = fundOverlap({ m1: { lines: world } }, ['m1']);
  assert.deepEqual(overlap.funds.m1.currencies, [
    ['USD', 80],
    ['EUR', 20],
  ]);
  const holdings = [
    { key: 'f', metadataKeys: ['m1'], name: 'Fund', assetClass: 'ETF', value: 1000, facts: null },
    { key: 's', name: 'Share', assetClass: 'Stock', value: 300, facts: { country: 'NL' } },
    { key: 'u', name: 'Unplaced', assetClass: 'Stock', value: 100, facts: { country: 'XK' } },
    {
      key: 'c',
      name: 'Example EUR Overnight Rate UCITS ETF',
      assetClass: 'ETF',
      value: 200,
      listings: [{ currency: 'EUR' }],
      facts: null,
    },
    { key: 'b', name: 'Coin', assetClass: 'Crypto', value: 50, facts: null },
    // The rate it earns names it, whatever currency it trades in.
    {
      key: 'g',
      name: 'Example SONIA Money Market Fund',
      assetClass: 'Fund',
      value: 40,
      listings: [{ currency: 'EUR' }],
      facts: null,
    },
    // A bond issuer's country isn't the bond's currency.
    { key: 'd', name: 'Example Bond', assetClass: 'Bond', value: 10, facts: { country: 'US' } },
  ];
  const rows = exposureOf(holdings, 1800, overlap).currencies;
  const of = name => rows.find(r => r.name === name)?.value;
  assert.equal(of('USD'), 800);
  assert.equal(of('EUR'), 200 + 300 + 200);
  assert.equal(
    rows.find(r => r.kind === 'unknown')?.value,
    110,
    'a country without a listed currency, and the bond: unknown',
  );
  assert.equal(rows.find(r => r.kind === 'not-applicable')?.value, 50);
  assert.equal(
    exposureOf(holdings, 1800).currencies.find(r => r.kind === 'unknown')?.value,
    1110,
    'no lines, no guess',
  );
});

test('a country’s market currency: the euro area as it is now, others by their own, unlisted ones unknown', () => {
  assert.deepEqual(['DE', 'BG', 'HR', 'us', 'GB', 'XK', null].map(currencyOfCountry), [
    'EUR',
    'EUR',
    'EUR',
    'USD',
    'GBP',
    null,
    null,
  ]);
});
