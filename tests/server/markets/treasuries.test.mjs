// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// US Treasuries priced from the public yield curve: identifiers, units, terms and what stays unpriced.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createMarkets } from '../../../server/markets/markets.mjs';
import { createPriceHistory } from '../../../server/markets/pricehistory.mjs';
import { createPrices } from '../../../server/markets/prices.mjs';
import {
  cleanPrice,
  createTreasuries,
  cusipValid,
  parseCurve,
  termsOf,
  treasuryCusip,
  unitSize,
  yieldAt,
} from '../../../server/markets/treasuries.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

const near = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) < tolerance, `${a} ≠ ${b}`);

test('a Treasury is known by its CUSIP or ISIN, check digits included', () => {
  assert.equal(cusipValid('91282CJL6'), true);
  assert.equal(cusipValid('91282CJL7'), false);
  assert.equal(treasuryCusip('91282cjl6'), '91282CJL6');
  assert.equal(treasuryCusip('US91282CJL63'), '91282CJL6');
  assert.equal(treasuryCusip('US91282CJL61'), null, 'a wrong ISIN check digit');
  assert.equal(treasuryCusip('037833100'), null, 'a valid CUSIP, but not a Treasury');
  assert.equal(treasuryCusip('AAPL'), null);
  assert.equal(treasuryCusip(undefined), null);
});

const CSV = `Date,"1 Mo","1.5 Month","2 Mo","3 Mo","4 Mo","6 Mo","1 Yr","2 Yr","3 Yr","5 Yr","7 Yr","10 Yr","20 Yr","30 Yr"
11/09/2026,4.04,4.13,4.19,4.24,4.20,4.26,4.38,4.56,4.58,4.67,4.76,4.88,5.29,5.26
11/06/2026,4.02,4.07,4.15,4.19,4.19,4.23,4.33,4.51,4.59,4.64,4.74,4.86,5.29,5.26
bad,row
`;

test('the curve is read newest first, and a yield is drawn between its tenors', () => {
  const rows = parseCurve(CSV);
  assert.deepEqual(
    rows.map(r => r.date),
    ['2026-11-09', '2026-11-06'],
  );
  const { yields } = rows[0];
  assert.equal(yieldAt(yields, 0.01), 4.04, 'shorter than a month: the shortest yield');
  assert.equal(yieldAt(yields, 2), 4.56);
  near(yieldAt(yields, 4), (4.58 + 4.67) / 2);
  assert.equal(yieldAt(yields, 40), 5.26, 'longer than 30 years: the longest');
  assert.deepEqual(parseCurve('nothing,here\n1,2'), []);
});

test('prices: a bond at its own yield is worth par on a coupon day; a bill is its discounted 100', () => {
  const bond = { coupon: 4.5, maturity: '2031-11-15', perYear: 2 };
  near(cleanPrice(bond, 4.5, '2026-11-15'), 100);
  near(cleanPrice(bond, 4.5, '2027-02-15'), 100, 0.05); // between coupons, clean stays near par
  assert.ok(cleanPrice(bond, 5.5, '2026-11-15') < 100, 'a higher yield, a lower price');
  assert.ok(cleanPrice(bond, 3.5, '2026-11-15') > 100);
  near(cleanPrice({ coupon: 0, maturity: '2027-11-09', perYear: 0 }, 4, '2026-11-09'), 100 / (1 + 0.04), 1e-9);
  assert.equal(cleanPrice(bond, 4.5, '2031-11-15'), null, 'matured');
});

test('a broker’s unit is told by what was paid; with nothing to compare, the price stays unknown', () => {
  assert.equal(unitSize(98, 0.97), 1, 'quantity in dollars of face value');
  assert.equal(unitSize(98, 97.5), 100);
  assert.equal(unitSize(98, 990), 1000);
  assert.equal(unitSize(98, 0), null);
  assert.equal(unitSize(98, 30), null, 'no unit within a factor of two');
});

test('terms: fixed-rate notes and bills; inflation-protected and floating-rate ones are left out', () => {
  assert.deepEqual(
    termsOf([
      {
        securityType: 'Note',
        type: 'Note',
        interestRate: '4.875',
        maturityDate: '2025-11-30T00:00:00',
        issueDate: '2023-11-30T00:00:00',
        frequencyOfInterestPayments: 'Semi-Annual',
      },
    ]),
    { coupon: 4.875, maturity: '2025-11-30', perYear: 2 },
  );
  assert.deepEqual(
    termsOf([
      {
        securityType: 'Bill',
        type: 'Bill',
        interestRate: '',
        maturityDate: '2026-12-31T00:00:00',
        issueDate: '2026-07-02T00:00:00',
      },
    ]),
    {
      coupon: 0,
      maturity: '2026-12-31',
      perYear: 0,
    },
  );
  assert.equal(
    termsOf([
      {
        securityType: 'Note',
        type: 'TIPS',
        inflationProtected: 'Yes',
        interestRate: '1.5',
        maturityDate: '2034-01-15T00:00:00',
      },
    ]),
    null,
  );
  assert.equal(
    termsOf([
      { securityType: 'Note', type: 'FRN', floatingRate: 'Yes', interestRate: '', maturityDate: '2028-10-31T00:00:00' },
    ]),
    null,
  );
  assert.equal(termsOf([]), null);
  assert.equal(termsOf({ error: 'x' }), null);
});

test('quotes: only dollar holdings of Treasuries, sending CUSIPs only, cached, and nothing while prices are off', async () => {
  await withStore(async store => {
    const calls = [];
    const fetchImpl = async url => {
      calls.push(url);
      if (url.includes('daily_treasury_yield_curve')) return new Response(CSV, { status: 200 });
      if (url.includes('cusip=91282CJL6')) {
        return Response.json([
          {
            securityType: 'Note',
            type: 'Note',
            interestRate: '4.875',
            maturityDate: '2028-11-30T00:00:00',
            issueDate: '2025-11-30T00:00:00',
            frequencyOfInterestPayments: 'Semi-Annual',
          },
        ]);
      }
      return Response.json([]);
    };
    let on = true;
    const treasuries = createTreasuries(store, {
      fetchImpl,
      now: () => new Date('2026-11-10T12:00:00Z'),
      enabled: () => on,
    });
    const positions = [
      { symbol: '91282CJL6', quantity: '10000', invested: '9950.00' },
      { symbol: 'AAPL', quantity: '3', invested: '600.00' },
      { symbol: '912797NA1', quantity: '5', invested: '4900.00' }, // unknown to the lookup
      { symbol: 'US91282CJL63', quantity: '10', invested: '0' }, // nothing paid: no unit to tell
    ];
    const quotes = await treasuries.quotes(positions, 'USD');
    assert.deepEqual(Object.keys(quotes), ['91282CJL6']);
    const q = quotes['91282CJL6'];
    assert.equal(q.date, '2026-11-09');
    assert.equal(q.estimated, 'treasury-curve');
    assert.ok(Number(q.price) > 0.95 && Number(q.price) < 1.05, `per dollar of face value: ${q.price}`);
    assert.ok(
      calls.every(url => !url.includes('10000') && !url.includes('9950')),
      'never quantities or amounts',
    );
    const asked = calls.length;
    await treasuries.quotes(positions, 'USD');
    assert.equal(calls.length, asked, 'cached');
    // Maturities: for every Treasury held, priced or not, by its CUSIP (an ISIN names the same one); nothing for the
    // rest or for one the lookup doesn't know; from the same kept records, so nothing more is asked.
    assert.deepEqual(await treasuries.maturities(positions.map(p => p.symbol)), {
      '91282CJL6': '2028-11-30',
      US91282CJL63: '2028-11-30',
    });
    assert.equal(calls.length, asked, 'every record already kept, the unknown one too');
    assert.deepEqual(await treasuries.quotes(positions, 'EUR'), {}, 'only holdings in dollars');
    on = false;
    store.cache.clear?.();
    const whileOff = [];
    const off = createTreasuries(store, {
      fetchImpl: async url => {
        whileOff.push(url);
        return new Response('', { status: 500 });
      },
      enabled: () => on,
    });
    assert.deepEqual(await off.quotes(positions, 'USD'), {});
    assert.deepEqual(whileOff, [], 'nothing asked while prices are off');
  });
});

test('a Treasury added by hand is valued from the curve, labelled an estimate, and never sent to the quote service', async () => {
  await withStore(async store => {
    const now = () => new Date('2026-11-10T12:00:00Z');
    const asked = [];
    store.save(emptyWorkspace());
    const prices = createPrices(store, {
      fetchImpl: async url => {
        asked.push(url);
        return new Response('{}', { status: 404 });
      },
      now,
    });
    const treasuries = createTreasuries(store, {
      fetchImpl: async url =>
        url.includes('daily_treasury_yield_curve')
          ? new Response(CSV)
          : Response.json([
              {
                securityType: 'Note',
                type: 'Note',
                interestRate: '4.875',
                maturityDate: '2028-11-30T00:00:00',
                issueDate: '2025-11-30T00:00:00',
                frequencyOfInterestPayments: 'Semi-Annual',
              },
            ]),
      now,
    });
    const fx = { toEUR: async () => ({ fx: '0.9', fxDate: '2026-11-09' }) };
    const tracked = [];
    const priceHistory = { track: symbol => tracked.push(symbol), sync: async () => {} };
    const sources = createSources(store, { fx, prices, treasuries, priceHistory, now });
    // Ten bonds of $1,000 face, bought at 99.
    const added = await sources.holdings.add({
      symbol: '91282CJL6',
      name: 'US Treasury 4.875% 2028',
      currency: 'USD',
      quantity: 10,
      price: 990,
      date: '2026-01-05',
    });
    const account = store.accounts().accounts.find(a => a.id === added.accountId);
    const value = Number(account.amount);
    assert.ok(value > 10_000 && value < 10_200, `about par and a little over: ${value}`);
    assert.equal(account.source.atCost, false);
    assert.equal(account.source.pricedAt, '2026-11-09');
    const details = await sources.details({ connectionId: account.source.connectionId });
    assert.equal(details.positions[0].priceEstimated, true);
    assert.ok(details.warnings.some(w => /US Treasury yield curve, an estimate/.test(w)));
    assert.ok(!asked.some(url => url.includes('91282CJL6')), 'the CUSIP never goes to the quote service');
    assert.deepEqual(tracked, [], 'nor to daily price history');
    // A unit price of the person's own wins over the estimate.
    await sources.holdings.setPrice({ symbol: '91282CJL6', currency: 'USD', price: 1050, date: '2026-11-09' });
    const priced = store.accounts().accounts.find(a => a.id === added.accountId);
    assert.equal(priced.amount, '10500.00');
    const after = await sources.details({ connectionId: priced.source.connectionId });
    assert.equal(after.positions[0].priceEstimated, undefined);
    assert.ok(!after.warnings.some(w => /yield curve/.test(w)));
  });
});

test('month-end coupons stay at month end, and a note without its coupon is unknown, not 0%', () => {
  const august = { coupon: 4.5, maturity: '2031-08-31', perYear: 2 };
  near(cleanPrice(august, 4.5, '2027-02-28'), 100, 1e-9);
  near(cleanPrice(august, 4.5, '2027-08-31'), 100, 1e-9);
  const november = { coupon: 4, maturity: '2030-11-30', perYear: 2 };
  near(cleanPrice(november, 4, '2027-05-31'), 100, 1e-9);
  const note = {
    securityType: 'Note',
    type: 'Note',
    maturityDate: '2035-11-15T00:00:00',
    issueDate: '2025-11-15T00:00:00',
  };
  for (const interestRate of [null, '', undefined, 'n/a']) {
    assert.equal(termsOf([{ ...note, interestRate }]), null, String(interestRate));
  }
  assert.equal(termsOf([{ ...note, securityType: 'Strip', interestRate: '4' }]), null, 'only bills, notes and bonds');
});

test('erased or switched off mid-batch: nothing more is asked, kept or returned', async () => {
  const cache = new Map();
  let generation = 1;
  let on = true;
  const store = {
    generation: () => generation,
    cache: { get: key => cache.get(key), put: (key, value) => cache.set(key, value) },
  };
  const asked = [];
  const fetchImpl = async url => {
    asked.push(url);
    if (url.includes('daily_treasury_yield_curve')) {
      generation++; // the workspace is erased while the curve downloads
      return new Response(CSV);
    }
    return Response.json([]);
  };
  const positions = [{ symbol: '91282CJL6', quantity: '10', invested: '9900' }];
  const treasuries = createTreasuries(store, {
    fetchImpl,
    now: () => new Date('2026-11-10T12:00:00Z'),
    enabled: () => on,
  });
  assert.deepEqual(await treasuries.quotes(positions, 'USD'), {});
  assert.equal(asked.filter(url => url.includes('cusip=')).length, 0, 'no security looked up after the erase');
  assert.equal(cache.size, 0, 'nothing from before the erase is kept');
  on = false;
  assert.deepEqual(await treasuries.quotes(positions, 'USD'), {});
});

test('the quote service is never asked for a Treasury: not for a chart, not for daily history', async () => {
  await withStore(async store => {
    const fetchImpl = () => assert.fail('nothing to ask');
    await assert.rejects(
      createMarkets(store, { fetchImpl }).chart({ symbol: '91282CJL6' }),
      error => error.status === 404,
    );
    const history = createPriceHistory(store, { fetchImpl, pause: 0 });
    history.track('91282CJL6', 'USD', '2026-01-01');
    assert.equal(history.status('91282CJL6', 'USD'), 'waiting');
    store.prices.track('912797NA1', 'USD', '2026-01-01'); // already tracked in the quote service's list
    assert.deepEqual(await history.sync(), { updated: 0, failed: false });
  });
});

test('cancellation is checked after every wait: no partial batch, no fallback year, no stale caller', async () => {
  const fake = () => {
    const cache = new Map();
    const state = { generation: 1, on: true, cache };
    state.store = {
      generation: () => state.generation,
      cache: { get: key => cache.get(key), put: (key, value) => cache.set(key, value) },
    };
    return state;
  };
  const note = [
    {
      securityType: 'Note',
      type: 'Note',
      interestRate: '4',
      maturityDate: '2029-11-15T00:00:00',
      issueDate: '2025-11-15T00:00:00',
    },
  ];
  const positions = [
    { symbol: '91282CJL6', quantity: '10', invested: '9900' },
    { symbol: '912797NA1', quantity: '10', invested: '9900' },
  ];
  const now = () => new Date('2026-11-10T12:00:00Z');

  // Switched off while the second holding's terms download: the first quote isn't returned either.
  const a = fake();
  const off = createTreasuries(a.store, {
    now,
    enabled: () => a.on,
    fetchImpl: async url => {
      if (url.includes('yield_curve')) return new Response(CSV);
      if (url.includes('912797NA1')) a.on = false;
      return Response.json(note);
    },
  });
  assert.deepEqual(await off.quotes(positions, 'USD'), {});

  // Erased during this year's curve download: last year's isn't asked for.
  const b = fake();
  const asked = [];
  const erased = createTreasuries(b.store, {
    now,
    fetchImpl: async url => {
      asked.push(url);
      b.generation++;
      return new Response('Date\n');
    },
  });
  assert.deepEqual(await erased.quotes(positions, 'USD'), {});
  assert.equal(asked.length, 1);

  // A caller whose own generation is already out of date: nothing is asked at all.
  const c = fake();
  c.generation = 2;
  const askedStale = [];
  const stale = createTreasuries(c.store, {
    now,
    fetchImpl: async url => {
      askedStale.push(url);
      return new Response('', { status: 500 });
    },
  });
  assert.deepEqual(await stale.quotes(positions, 'USD', { generation: 1 }), {});
  assert.deepEqual(askedStale, []);
});
