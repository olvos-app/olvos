// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Provider facts fill gaps only, say where they came from, and keep unknown unknown. Synthetic answers in each
// provider's shape (not real market data).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createAnalytics } from '../../../server/investments/analytics.mjs';
import {
  countryFromWikidata,
  factsFromAlphaVantage,
  factsFromYahoo,
  paymentsFromAlphaVantage,
} from '../../../server/investments/factformats.mjs';
import { createInstruments } from '../../../server/investments/instruments.mjs';
import { createProviderFacts, PROVIDER_FACTS_KEY } from '../../../server/investments/providerfacts.mjs';
import { createProviders } from '../../../server/markets/providers.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { exposureOf } from '../../../shared/investments/exposure.mjs';
import { withStore } from '../../lib/store.mjs';

const json = body => new Response(JSON.stringify(body));
async function setup(fn) {
  await withStore(async store => {
    await fn(store);
  });
}

test('Yahoo facts: a share’s sector and country code; a fund’s charge and sector split in the same words', () => {
  assert.deepEqual(factsFromYahoo({ sector: 'Technology', country: 'United States' }, false), {
    sector: 'Technology',
    country: 'US',
  });
  assert.deepEqual(factsFromYahoo({ sector: null, country: 'Atlantis' }, false), {}, 'unknown stays unknown');
  const fund = factsFromYahoo(
    {
      metrics: { expenseRatio: 0.0022 },
      sectors: [
        { name: 'technology', weight: 0.25 },
        { name: 'financial_services', weight: 0.15 },
        { name: 'mystery', weight: 0.1 },
      ],
    },
    true,
  );
  assert.equal(fund.annualCharge, '0.22');
  assert.deepEqual(
    fund.sectorWeights.map(s => [s.name, s.weight]),
    [
      ['Technology', 25],
      ['Financial Services', 15],
    ],
  );
});

test('Alpha Vantage facts: fund profiles in GICS words, broad filing groups left unknown, upcoming dividends only', () => {
  const fund = factsFromAlphaVantage(
    {
      net_expense_ratio: '0.0003',
      sectors: [
        { sector: 'INFORMATION TECHNOLOGY', weight: '0.312' },
        { sector: 'HEALTH CARE', weight: '9.8%' },
      ],
    },
    true,
  );
  assert.equal(fund.annualCharge, '0.03');
  assert.deepEqual(
    fund.sectorWeights.map(s => [s.name, s.weight]),
    [
      ['Technology', 31.2],
      ['Healthcare', 9.8],
    ],
  );
  assert.deepEqual(factsFromAlphaVantage({ Sector: 'MANUFACTURING', Country: 'USA' }, false), { country: 'US' });
  assert.equal(factsFromAlphaVantage({ Information: 'rate limit' }, false), null);
  const payments = paymentsFromAlphaVantage(
    {
      data: [
        { ex_dividend_date: '2026-11-10', payment_date: '2026-11-20', amount: '0.25' },
        { ex_dividend_date: '2026-08-10', payment_date: '2026-08-20', amount: '0.24' },
        { ex_dividend_date: '2026-12-01', payment_date: 'None', amount: '0.25' },
      ],
    },
    'USD',
    '2026-10-31',
  );
  assert.deepEqual(payments, [{ exDate: '2026-11-10', payDate: '2026-11-20', currency: 'USD', perShare: '0.25' }]);
});

test('Wikidata: one country is an answer, two are not', async () => {
  const answer = codes => async (url, init) => {
    assert.match(init.headers['User-Agent'], /^Olvos/);
    assert.ok(decodeURIComponent(url).includes('"US0000000001"'));
    return json({ results: { bindings: codes.map(value => ({ code: { value } })) } });
  };
  assert.equal(await countryFromWikidata('US0000000001', answer(['US'])), 'US');
  assert.equal(await countryFromWikidata('US0000000001', answer(['US', 'NL'])), null);
});

test('a fund’s sector split counts in exposure; countries stay unknown', () => {
  const fund = {
    key: 'f',
    name: 'World fund',
    assetClass: 'ETF',
    value: 1000,
    positions: 1,
    facts: { sectorWeights: [{ name: 'Technology', weight: 30 }] },
  };
  const result = exposureOf([fund], 1000);
  assert.equal(result.sectors.find(r => r.name === 'Technology').value, 300);
  assert.equal(result.sectors.find(r => r.name === 'Unknown').value, 700);
  assert.equal(result.countries.find(r => r.name === 'Unknown').value, 1000);
});

test('the job fills gaps once a month, never over saved facts, and only for what is still held', () =>
  setup(async store => {
    store.save(demoWorkspace(new Date('2026-10-31T12:00:00Z')));
    const analytics = createAnalytics(store, { today: () => '2026-10-31' });
    const query = { from: '2026-10-01', to: '2026-10-31' };
    const held = analytics.instrumentsToDescribe();
    assert.ok(held.length > 0);
    assert.ok(held.every(h => ['Stock', 'ETF', 'Fund'].includes(h.assetClass)));
    const asked = [];
    const yahooFacts = async ({ symbol }) => {
      asked.push(symbol);
      return { data: { sector: 'Technology', country: 'United States', metrics: {}, sectors: [] } };
    };
    let now = new Date('2026-10-31T12:00:00Z');
    const providers = createProviders(store);
    providers.configure({ off: ['wikidata', 'issuers'] });
    const job = createProviderFacts(store, {
      yahooFacts,
      providers,
      now: () => now,
      fetchImpl: () => assert.fail('no keyed provider'),
    });
    await job.refresh(held);
    const stock = held.find(h => h.assetClass === 'Stock');
    assert.equal(job.entries()[stock.key].country, 'US');
    assert.match(job.entries()[stock.key].reference, /Yahoo Finance/);

    const account = store.accounts().accounts.find(a => a.kind === 'Investments');
    const shown = analytics.insights(query).accounts[account.id].holdings.find(h => h.key === stock.key);
    assert.deepEqual([shown.facts.sector, shown.factsFrom], ['Technology', 'provider']);

    // A month later at most: no second lookup inside it.
    asked.length = 0;
    await job.refresh(held);
    assert.equal(asked.length, 0);
    // Unless its ISIN was corrected since: what was found belonged to another instrument.
    const corrected = held.map(h => (h.key === stock.key ? { ...h, isin: 'XX0000000027' } : h));
    await job.refresh(corrected);
    assert.equal(asked.length, 1);
    asked.length = 0;
    await job.refresh(corrected);
    assert.equal(asked.length, 0);

    // Facts someone saves win and the holding is no longer looked up.
    const registry = createInstruments(store);
    registry.save({
      keys: [stock.key],
      facts: {
        sector: 'Utilities',
        country: 'NL',
        asOf: '2026-10-31',
        reference: 'My notes',
        constituents: [],
        payments: [],
      },
      expectedRevision: registry.get().revision,
    });
    const mine = analytics
      .insights(query)
      .accounts[account.id].holdings.find(h => h.metadataKeys?.includes(stock.key) || h.key === stock.key);
    assert.deepEqual([mine.facts.sector, mine.factsFrom], ['Utilities', 'you']);
    assert.ok(!analytics.instrumentsToDescribe().some(h => h.key === stock.key));

    // Dropped from the portfolio: dropped from the store.
    now = new Date('2026-12-15T12:00:00Z');
    await job.refresh([]);
    assert.deepEqual(store.cache.get(PROVIDER_FACTS_KEY).entries, {});
  }));

test('a fund’s regions come from its largest holdings, as a part of the fund; the rest stays unknown', () =>
  setup(async store => {
    store.save(demoWorkspace(new Date('2026-10-31T12:00:00Z')));
    const analytics = createAnalytics(store, { today: () => '2026-10-31' });
    const held = analytics.instrumentsToDescribe();
    const fund = held.find(h => ['ETF', 'Fund'].includes(h.assetClass));
    assert.ok(fund, 'the sample holds a fund');
    const asked = [];
    // Synthetic companies: two based in one country, one in another, one the service knows nothing about.
    const companies = { AAA: 'United States', BBB: 'United States', CCC: 'Germany', DDD: '' };
    let down = true;
    const yahooFacts = async ({ symbol }) => {
      asked.push(symbol);
      // The service is out at first: nothing of the fund's regions is kept from half an answer.
      if (symbol in companies && down) return { data: null };
      if (symbol in companies) {
        return { data: { sector: 'Technology', country: companies[symbol], metrics: {}, sectors: [] } };
      }
      return {
        data: {
          metrics: {},
          sectors: [],
          holdings: [
            { name: 'Alpha', symbol: 'AAA', weight: 0.2 },
            { name: 'Beta', symbol: 'BBB', weight: 0.1 },
            { name: 'Gamma', symbol: 'CCC', weight: 0.05 },
            { name: 'Delta', symbol: 'DDD', weight: 0.04 },
            { name: 'No listing given', symbol: null, weight: 0.03 },
          ],
        },
      };
    };
    const providers = createProviders(store);
    providers.configure({ off: ['wikidata', 'issuers'] });
    const job = createProviderFacts(store, {
      yahooFacts,
      providers,
      now: () => new Date('2026-10-31T12:00:00Z'),
      fetchImpl: () => assert.fail('no keyed provider'),
      pause: 0,
    });
    const funds = held.filter(h => ['ETF', 'Fund'].includes(h.assetClass));
    await job.refresh(funds);
    assert.equal(job.entries()[fund.key]?.countryWeights, undefined);
    // Back again on the next run: the fund is read again without waiting a month.
    down = false;
    asked.length = 0;
    await job.refresh(funds);
    const weights = Object.fromEntries(job.entries()[fund.key].countryWeights.map(w => [w.name, w.weight]));
    assert.deepEqual(weights, { US: 30, DE: 5 });
    for (const symbol of Object.keys(companies)) assert.equal(asked.filter(s => s === symbol).length, 1);
    // The service throwing while a fund is read again never costs what was known of it.
    const broken = createProviderFacts(store, {
      yahooFacts: async () => {
        throw Error('unavailable');
      },
      providers,
      now: () => new Date('2026-12-15T12:00:00Z'),
      fetchImpl: () => assert.fail('no keyed provider'),
      pause: 0,
    });
    await broken.refresh(funds);
    assert.deepEqual(Object.fromEntries(broken.entries()[fund.key].countryWeights.map(w => [w.name, w.weight])), {
      US: 30,
      DE: 5,
    });

    const shown = exposureOf(
      [
        {
          key: 'f',
          name: 'World fund',
          assetClass: 'ETF',
          value: 1000,
          positions: 1,
          facts: { countryWeights: job.entries()[fund.key].countryWeights },
        },
      ],
      1000,
    );
    assert.equal(shown.countries.find(r => r.name === 'US').value, 300);
    assert.equal(shown.countries.find(r => r.name === 'DE').value, 50);
    assert.equal(
      shown.countries.find(r => r.name === 'Unknown').value,
      650,
      'the rest of the fund is not spread over what is known',
    );
  }));

test('a share the service didn’t answer for is asked about again, not noted as unknown for a month', () =>
  setup(async store => {
    let now = new Date('2026-11-02T12:00:00Z');
    const providers = createProviders(store);
    providers.configure({ off: ['wikidata', 'issuers'] });
    const shares = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF'].map(symbol => ({
      key: symbol,
      symbol,
      currency: 'USD',
      isin: null,
      assetClass: 'Stock',
      listing: symbol,
    }));
    const asked = [];
    // The service as it answers: with facts, with nothing known (an answer all the same), or not at all.
    let service = symbol => ({ data: { sector: 'Technology', country: 'United States' }, stale: false, symbol });
    const yahooFacts = async ({ symbol }) => {
      asked.push(symbol);
      return service(symbol);
    };
    const job = createProviderFacts(store, {
      yahooFacts,
      providers,
      now: () => now,
      fetchImpl: () => assert.fail('no keyed provider'),
      pause: 0,
    });
    // Away: five in a row unanswered, and the rest of the run waits. Nothing is noted for any of them.
    service = () => ({ data: null, stale: true });
    assert.deepEqual(await job.refresh(shares), { checked: 5, more: true });
    assert.deepEqual(asked, ['AAA', 'BBB', 'CCC', 'DDD', 'EEE']);
    const tried = () =>
      Object.fromEntries(
        Object.entries(store.cache.get(PROVIDER_FACTS_KEY).entries).map(([key, e]) => [
          key,
          e.tries ?? (e.asked ? 'noted' : 'known'),
        ]),
      );
    assert.deepEqual(tried(), { AAA: 1, BBB: 1, CCC: 1, DDD: 1, EEE: 1 }, 'only that they were tried');
    // Silent about the same ones again: that says nothing new, so the one after them is reached this time.
    asked.length = 0;
    assert.deepEqual(await job.refresh(shares), { checked: 6, more: true });
    assert.equal(asked.length, 6);
    // Back, knowing all but one: that one is an answer too, and waits its month like the others.
    asked.length = 0;
    service = symbol =>
      symbol === 'DDD'
        ? { data: null, stale: false }
        : { data: { sector: 'Technology', country: 'United States' }, stale: false };
    assert.deepEqual(await job.refresh(shares), { checked: 6, more: false });
    assert.equal(job.entries().AAA.country, 'US');
    assert.equal(job.entries().DDD, undefined);
    asked.length = 0;
    now = new Date('2026-11-03T12:00:00Z');
    assert.deepEqual(await job.refresh(shares), { checked: 0, more: false });
    assert.deepEqual(asked, []);
    // A note with neither an answer nor a "nothing known" gets one more try.
    const state = store.cache.get(PROVIDER_FACTS_KEY);
    state.entries.EEE = { fetchedAt: now.toISOString() };
    store.cache.put(PROVIDER_FACTS_KEY, state);
    await job.refresh(shares);
    assert.deepEqual(asked, ['EEE']);
    assert.equal(job.entries().EEE.sector, 'Technology');
    // A holding the service is never heard from about is not asked for ever: after three runs it is noted as unknown
    // and waits its month like any other.
    const lost = [{ key: 'ZZZ', symbol: 'ZZZ', currency: 'USD', isin: null, assetClass: 'Stock', listing: 'ZZZ' }];
    service = () => ({ data: null, stale: true });
    assert.equal((await job.refresh(lost)).more, true);
    assert.equal((await job.refresh(lost)).more, true);
    assert.deepEqual(await job.refresh(lost), { checked: 1, more: false });
    asked.length = 0;
    assert.deepEqual(await job.refresh(lost), { checked: 0, more: false });
    assert.deepEqual(asked, []);
    service = symbol => ({ data: { sector: 'Technology', country: 'United States' }, stale: false, symbol });
    // Where a holding's listing has been found by its name, that is what is asked about, not the broker's bare symbol.
    asked.length = 0;
    now = new Date('2026-12-10T12:00:00Z');
    const named = createProviderFacts(store, {
      yahooFacts,
      providers,
      now: () => now,
      fetchImpl: () => assert.fail('no keyed provider'),
      pause: 0,
      listings: async due => {
        assert.deepEqual(due.map(h => h.key).sort(), ['AAA', 'BBB']);
        // AAA's listing found; BBB looked for, and no listing's name fits it.
        return { AAA: 'AAA.XX', BBB: null };
      },
    });
    await named.refresh(shares.slice(0, 2));
    assert.deepEqual(asked, ['AAA.XX'], 'a holding no listing fits is not asked about under its bare symbol');
    // With the price service switched off, its listings aren't looked for either.
    providers.configure({ off: ['wikidata', 'issuers', 'yahoo'] });
    now = new Date('2027-01-20T12:00:00Z');
    const off = createProviderFacts(store, {
      yahooFacts,
      providers,
      now: () => now,
      fetchImpl: () => assert.fail('no keyed provider'),
      pause: 0,
      listings: () => assert.fail('nothing is asked of a service that is switched off'),
    });
    await off.refresh(shares.slice(0, 2));
  }));

test('a fund with facts of yours but no holdings is still read for its holdings; one with holdings of yours is not', () =>
  setup(async store => {
    store.save(demoWorkspace(new Date('2026-10-31T12:00:00Z')));
    const analytics = createAnalytics(store, { today: () => '2026-10-31' });
    const fund = analytics.instrumentsToDescribe().find(h => ['ETF', 'Fund'].includes(h.assetClass));
    assert.ok(fund, 'the sample holds a fund');
    const registry = createInstruments(store);
    const save = constituents =>
      registry.save({
        keys: [fund.key],
        facts: { annualCharge: '0.2', asOf: '2026-10-31', reference: 'My notes', constituents, payments: [] },
        expectedRevision: registry.get().revision,
      });
    save([]);
    assert.ok(
      analytics.instrumentsToDescribe().some(h => h.key === fund.key),
      'only a charge saved',
    );
    // A corrected ISIN is looked up, under the key the holding is shown by.
    registry.save({
      keys: [fund.key],
      facts: { isin: 'XX0000000027', asOf: '2026-10-31', reference: 'My notes', constituents: [], payments: [] },
      expectedRevision: registry.get().revision,
    });
    const corrected = analytics.instrumentsToDescribe().find(h => h.key === fund.key);
    assert.equal(corrected?.isin, 'XX0000000027');
    assert.deepEqual(analytics.heldFunds(), [fund.key]);
    assert.deepEqual([...analytics.isinsHeldOtherwise()], []);
    save([{ name: 'Named only', isin: '', sector: '', country: '', weight: '40' }]);
    assert.deepEqual(analytics.savedFundLines()[fund.key]?.lines, [], 'saved without ISINs still stands');
    save([{ name: 'Example shares', isin: 'XX0000000019', sector: '', country: '', weight: '40' }]);
    assert.ok(!analytics.instrumentsToDescribe().some(h => h.key === fund.key), 'its own holdings saved');
    assert.ok(analytics.heldFunds().includes(fund.key), 'still a held fund');
    assert.deepEqual([...analytics.isinsHeldOtherwise()], [], 'holdings saved by hand are the fund’s lines');
    assert.deepEqual(analytics.savedFundLines()[fund.key].lines, [['XX0000000019', null, 40, 'Example shares']]);
  }));

test('facts found for a workspace erased or restored meanwhile are not saved into the new one', async () =>
  setup(async store => {
    const facts = createProviderFacts(store, {
      pause: 0,
      yahooFacts: async () => {
        store.save({ version: 1, demo: false, accounts: [], transactions: [] });
        store.erase();
        return { data: { sector: 'Technology', country: 'United States' } };
      },
    });
    const held = [{ key: 'exa', symbol: 'EXA', listing: 'EXA', assetClass: 'Stock', currency: 'USD' }];
    assert.deepEqual(await facts.refresh(held), { checked: 0, skipped: 'changed' });
    assert.equal(store.cache.get(PROVIDER_FACTS_KEY), null);
  }));
