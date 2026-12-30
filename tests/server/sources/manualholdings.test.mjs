// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Holdings kept by hand: adding, buying more, typed prices, lists and pension pots.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { paidIn } from '../../../server/accounts/accountinsights.mjs';
import { fromHistory } from '../../../server/connectors/lib/rebuilt.mjs';
import { parseHoldingsList } from '../../../server/connectors/manual/index.mjs';
import { createAnalytics } from '../../../server/investments/analytics.mjs';
import { createDerivedHistory } from '../../../server/investments/derivedhistory.mjs';
import { createPriceHistory } from '../../../server/markets/pricehistory.mjs';
import { createPrices } from '../../../server/markets/prices.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { fullExport } from '../../../server/storage/export.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { buildLots } from '../../../shared/investments/lots.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

const NOW = new Date('2026-10-30T12:00:00Z');
// Synthetic quotes in the provider's shape (made-up prices).
const quote = (symbol, currency, price) => ({
  chart: {
    result: [
      {
        meta: {
          symbol,
          currency,
          regularMarketPrice: price,
          regularMarketTime: Date.parse('2026-10-29T20:00:00Z') / 1000,
        },
      },
    ],
  },
});
const QUOTES = { 'EXON.DE': quote('EXON.DE', 'EUR', 140), SMPL: quote('SMPL', 'USD', 20) };

async function setup(fn, toEUR = async () => ({ fx: '1', fxDate: '2026-10-29' })) {
  return withStore(async store => {
    store.save(emptyWorkspace());
    const prices = createPrices(store, {
      fetchImpl: async url => {
        const q = QUOTES[decodeURIComponent(new URL(url).pathname.split('/').pop())];
        return q ? new Response(JSON.stringify(q)) : new Response('{}', { status: 404 });
      },
      now: () => NOW,
    });
    const sources = createSources(store, {
      fx: { toEUR },
      prices,
      now: () => NOW,
    });
    await fn(store, sources);
  });
}

test('an entry says what was bought and where it is listed, so buying more keeps it what it is', () =>
  setup(async (store, sources) => {
    const share = {
      symbol: 'SMPL',
      name: 'Example Shares',
      currency: 'USD',
      quantity: 1,
      price: 20,
      date: '2026-10-01',
    };
    await sources.holdings.add({ ...share, assetClass: 'Stock', exchange: 'NYSE' });
    // A fund named by hand has no listing.
    await sources.holdings.add({ ...share, symbol: 'GB00EXAMPLE1', name: 'Example Fund', assetClass: 'Fund' });
    assert.deepEqual(
      sources.holdings
        .entries()
        .map(e => [e.symbol, e.assetClass, e.exchange])
        .sort(),
      [
        ['GB00EXAMPLE1', 'Fund', undefined],
        ['SMPL', 'Stock', 'NYSE'],
      ],
    );
  }));

test('a holding added by hand is valued at the latest price, by name, with no cash in the value', () =>
  setup(async (store, sources) => {
    const added = await sources.holdings.add({
      symbol: 'exon.de',
      name: 'Example Overnight Rate ETF',
      assetClass: 'ETF',
      currency: 'EUR',
      quantity: 10,
      price: 130,
      date: '2026-10-01',
    });
    const account = store.accounts().accounts.find(a => a.id === added.accountId);
    assert.deepEqual(
      [account.name, account.currency, account.amount, account.kind],
      ['Added by hand', 'EUR', '1400.00', 'Investments'],
    );
    const connection = store.sources.list().find(c => c.providerId === 'manual');
    const details = await sources.details({ connectionId: connection.id });
    const position = details.positions[0];
    assert.deepEqual(
      [position.name, position.symbol, position.quantity, position.invested, position.pnl, position.assetClass],
      ['Example Overnight Rate ETF', 'EXON.DE', '10', '1300.00', '100.00', 'ETF'],
    );

    // A sale lowers the quantity; selling more than is held is refused.
    await sources.holdings.add({ symbol: 'EXON.DE', currency: 'EUR', quantity: -4, price: 140, date: '2026-10-20' });
    assert.equal(store.accounts().accounts.find(a => a.id === added.accountId).amount, '840.00');
    await assert.rejects(
      sources.holdings.add({ symbol: 'EXON.DE', currency: 'EUR', quantity: -7, price: 140 }),
      /can’t sell more/,
    );

    // Another currency gets its own account, so each price stays in its account's currency.
    const usd = await sources.holdings.add({
      symbol: 'SMPL',
      name: 'Sample Shares',
      currency: 'USD',
      quantity: 5,
      price: 18,
    });
    const second = store.accounts().accounts.find(a => a.id === usd.accountId);
    assert.deepEqual([second.name, second.currency, second.amount], ['Added by hand (USD)', 'USD', '100.00']);

    // Entries list newest first per source, and one entered by mistake can be removed.
    const entries = sources.holdings.entries();
    assert.equal(entries.length, 3);
    const sale = entries.find(e => e.quantity === -4);
    assert.deepEqual([sale.symbol, sale.price, sale.date], ['EXON.DE', 140, '2026-10-20']);
    await sources.holdings.remove({ id: sale.id });
    assert.equal(store.accounts().accounts.find(a => a.id === added.accountId).amount, '1400.00');
    await assert.rejects(sources.holdings.remove({ id: 'manual:nope' }), /not found/);

    // With its account removed, the next entry starts a new account instead of disappearing.
    const euro = store.accounts().accounts.filter(a => a.currency === 'EUR');
    store.saveAccounts(store.accounts(), { remove: euro.map(a => a.id) });
    const again = await sources.holdings.add({ symbol: 'EXON.DE', currency: 'EUR', quantity: 1, price: 130 });
    assert.equal(store.accounts().accounts.find(a => a.id === again.accountId).amount, '140.00');
  }));

test('a holding added by hand takes its ISIN from the asset list it was picked from, under the key it had', () =>
  setup(async (store, sources) => {
    await sources.holdings.add({
      symbol: 'EXON.DE',
      name: 'Example Overnight Rate ETF',
      assetClass: 'ETF',
      currency: 'EUR',
      quantity: 10,
      price: 130,
      date: '2026-10-01',
    });
    const analytics = createAnalytics(store, { today: () => '2026-10-30' });
    const [before] = analytics.instrumentsToDescribe();
    assert.equal(before.isin, null);
    store.catalogue.put(
      [
        {
          symbol: 'EXON.DE',
          name: 'EX OV.RATE',
          kind: 'ETF',
          exchange: 'XETRA',
          currency: 'EUR',
          isin: 'XX0000000019',
        },
      ],
      NOW.getTime(),
    );
    const [after] = analytics.instrumentsToDescribe();
    assert.deepEqual([after.isin, after.key], ['XX0000000019', before.key]);
  }));

test('adding by hand checks what it is given', () =>
  setup(async (store, sources) => {
    const base = { symbol: 'EXON.DE', currency: 'EUR', quantity: 1, price: 1 };
    await assert.rejects(sources.holdings.add({ ...base, symbol: '<x>' }), /Choose an asset/);
    await assert.rejects(sources.holdings.add({ ...base, currency: 'XYZ' }), /currency/);
    await assert.rejects(sources.holdings.add({ ...base, quantity: 0 }), /how many/);
    await assert.rejects(sources.holdings.add({ ...base, price: -1 }), /price/);
    await assert.rejects(sources.holdings.add({ ...base, date: '2027-01-01' }), /up to today/);
    assert.equal(store.sources.list().length, 0, 'nothing was created');
  }));

test('a currency with no daily rate is refused in plain words, and nothing is created', () =>
  setup(
    async (store, sources) => {
      await assert.rejects(
        sources.holdings.add({ symbol: 'EXON.DE', currency: 'SEK', quantity: 1, price: 1 }),
        /No daily exchange rate for SEK yet/,
      );
      await assert.rejects(
        sources.holdings.add({ symbol: 'EXON.DE', currency: 'NGN', quantity: 1, price: 1 }),
        /There is no daily exchange rate for NGN, so this can't be kept in it\. Choose another currency\./,
      );
      assert.equal(store.sources.list().length, 0, 'nothing was created');
    },
    async currency => {
      throw Object.assign(Error(`No daily reference rate for ${currency}. Choose a manual exchange rate.`), {
        noRate: true,
        never: currency === 'NGN',
      });
    },
  ));

test('a CSV list imports many holdings at once and reports bad rows', () => {
  const sheet = {
    name: 'list.csv',
    rows: [
      ['symbol', 'quantity', 'price', 'date', 'name'],
      ['EXON.DE', '2,5', '130', '2026-10-01', 'Example Overnight Rate ETF'],
      ['SMPL', '-1', '20', '2026-10-02', ''],
      ['', '1', '1', '2026-10-02', ''],
      ['EXON.DE', '1', '', '2026-10-02', ''],
      ['EXON.DE', '1', '1', '02/10/2026', ''],
      ['EXON.DE', '1,500', '2', '2026-10-02', ''],
      ['EXON.DE', '2', '1,234', '2026-10-02', ''],
    ],
  };
  const result = parseHoldingsList({ sheets: [sheet] }, { archive: { externalAccountId: 'x:EUR' } });
  assert.deepEqual(
    result.entries.map(e => [e.record.kind, e.record.symbol, e.record.quantity, e.record.amount]),
    [
      ['TradeOpen', 'EXON.DE', '2.5', '-325.00'],
      ['TradeClose', 'SMPL', '1', '20.00'],
    ],
  );
  assert.deepEqual(
    result.errors.map(e => e.message),
    [
      'Missing or invalid symbol.',
      'Missing price.',
      'Missing or invalid date (use YYYY-MM-DD).',
      'A number like “1,500” could be 1500 or 1.5. Write it as 1500 or 1.5.',
      'A number like “1,500” could be 1500 or 1.5. Write it as 1500 or 1.5.',
    ],
  );
});

test('a fund no price service knows is valued at the unit price entered by hand, the latest one counting', () =>
  setup(async (store, sources) => {
    // A pension fund by its (made-up) ISIN: the price service has no price, so it starts at cost.
    const fund = { symbol: 'GB00EXAMPLE01', name: 'Example Pension Fund', assetClass: 'Fund', currency: 'GBP' };
    const added = await sources.holdings.add({ ...fund, quantity: 100, price: 2, date: '2026-01-15' });
    const value = () => store.accounts().accounts.find(a => a.id === added.accountId).amount;
    assert.equal(value(), '200.00', 'at cost until a price is known');

    await sources.holdings.setPrice({
      symbol: 'gb00example01',
      currency: 'GBP',
      price: 2.5,
      date: '2026-06-30',
      name: fund.name,
    });
    assert.equal(value(), '250.00');
    // The price keeps the fund's name, so its entry is named without borrowing one from elsewhere.
    const held = store.accounts().accounts.find(a => a.id === added.accountId);
    const connection = store.sources.get(held.source.connectionId);
    const typed = store.history.compose(connection.archiveId).activities.filter(a => a.unitPrice);
    assert.deepEqual(
      typed.map(a => a.name),
      [fund.name],
    );
    await sources.holdings.setPrice({ symbol: 'GB00EXAMPLE01', currency: 'GBP', price: 2.25, date: '2026-03-31' });
    assert.equal(value(), '250.00', 'an older price doesn’t replace the latest');
    assert.equal(sources.holdings.entries().length, 1, 'prices aren’t trades');
    const prices = sources.holdings.prices();
    assert.deepEqual(prices.map(p => [p.date, p.price]).sort(), [
      ['2026-03-31', 2.25],
      ['2026-06-30', 2.5],
    ]);
    // Taking the latest back leaves the one before.
    await sources.holdings.remove({ id: prices.find(p => p.price === 2.5).id });
    assert.equal(value(), '225.00');

    await assert.rejects(
      sources.holdings.setPrice({ symbol: 'NOTHELD', currency: 'GBP', price: 1 }),
      /Add the holding first/,
    );
    await assert.rejects(sources.holdings.setPrice({ symbol: 'GB00EXAMPLE01', currency: 'GBP', price: 0 }), /price/);
  }));

test('prices entered by hand are the fund’s price history in its own account, so its value can be drawn over time', () =>
  setup(async (store, sources) => {
    const fund = { symbol: 'GB00EXAMPLE02', name: 'Example Pension Fund', assetClass: 'Fund', currency: 'GBP' };
    const added = await sources.holdings.add({ ...fund, quantity: 100, price: 2, date: '2026-01-15' });
    await sources.holdings.setPrice({ symbol: fund.symbol, currency: 'GBP', price: 2, date: '2026-01-15' });
    await sources.holdings.setPrice({ symbol: fund.symbol, currency: 'GBP', price: 2.4, date: '2026-04-30' });
    // Read from the account's own records, never published as a shared history of the code.
    assert.equal(store.prices.get(fund.symbol, 'GBP'), undefined);
    assert.deepEqual(
      sources.dailyPrices(fund.symbol, 'GBP', '2026-01-01', '2026-12-31', added.accountId).map(r => [r.date, r.close]),
      [
        ['2026-01-15', '2'],
        ['2026-04-30', '2.4'],
      ],
    );
    // Value history: 100 units at the price in force each day.
    const history = createDerivedHistory(store).get({
      accountId: added.accountId,
      from: '2026-01-15',
      to: '2026-05-01',
    });
    const at = date => history.series.find(p => p.date === date)?.value;
    assert.equal(Number(at('2026-02-01')), 200);
    assert.equal(Number(at('2026-05-01')), 240);
    // An estimate asked to run past today stops at today: a held price is no value for a day still to come.
    const account = store.accounts().accounts.find(a => a.id === added.accountId);
    const connection = store.sources.get(account.source.connectionId);
    const composed = store.history.compose(connection.archiveId, store.sources.details(account.source.connectionId));
    const ahead = createDerivedHistory(store).estimate(account, composed, { from: '2026-01-15', to: '2999-12-31' });
    assert.ok(ahead?.points.length, 'an estimate is drawn');
    assert.ok(ahead.points.at(-1).date <= localDate(), 'and ends today');
    // Taking every price back leaves no history, and nothing is ever fetched for it.
    for (const p of sources.holdings.prices()) await sources.holdings.remove({ id: p.id });
    assert.deepEqual(sources.dailyPrices(fund.symbol, 'GBP', '2026-01-01', '2026-12-31', added.accountId), []);
    assert.equal(store.prices.get(fund.symbol, 'GBP'), undefined);
  }));

test('sale gains are exact: a half-cent rounds the same way every time, not by binary luck', async () => {
  const activities = [
    {
      kind: 'TradeOpen',
      date: '2026-01-02',
      amount: '-2.01',
      currency: 'EUR',
      symbol: 'EXA',
      quantity: '2',
      externalId: 'a',
    },
    {
      kind: 'TradeClose',
      date: '2026-02-02',
      amount: '1.50',
      currency: 'EUR',
      symbol: 'EXA',
      quantity: '1',
      externalId: 'b',
    },
  ];
  const { details } = fromHistory({ activities }, { currency: 'EUR', cash: false });
  // The sale takes the rounded 1.01 cost; the remaining unit keeps the other 1.00.
  assert.deepEqual([details.trades[0].invested, details.trades[0].pnl], ['1.01', '0.49']);
  assert.deepEqual([details.positions[0].quantity, details.positions[0].invested], ['1', '1.00']);
  // Sold out: the costs add up to what was paid, the gains to what came in less that.
  const last = { ...activities[1], date: '2026-03-02', externalId: 'z' };
  const { trades } = fromHistory({ activities: [...activities, last] }, { currency: 'EUR', cash: false }).details;
  const sum = field => trades.reduce((total, trade) => total + Math.round(Number(trade[field]) * 100), 0);
  assert.deepEqual([sum('invested'), sum('pnl')], [201, 99]);
  // A three-way split of a lot still adds back up to its cost.
  const thirds = fromHistory(
    {
      activities: [
        {
          kind: 'TradeOpen',
          date: '2026-01-02',
          amount: '-10.00',
          currency: 'EUR',
          symbol: 'EXB',
          quantity: '3',
          externalId: 'c',
        },
        {
          kind: 'TradeClose',
          date: '2026-02-02',
          amount: '4.00',
          currency: 'EUR',
          symbol: 'EXB',
          quantity: '1',
          externalId: 'd',
        },
      ],
    },
    { currency: 'EUR', cash: false },
  ).details;
  assert.equal(Number(thirds.trades[0].invested) + Number(thirds.positions[0].invested), 10);
});

test('the full export holds what each account holds and the entries it came from', () =>
  setup(async (store, sources) => {
    const fund = { symbol: 'GB00EXAMPLE03', name: 'Example Index Fund', assetClass: 'Fund', currency: 'GBP' };
    const added = await sources.holdings.add({ ...fund, quantity: 12.5, price: 4, date: '2026-02-10' });
    const exported = fullExport(store).investments.find(entry => entry.accountId === added.accountId);
    assert.ok(exported, 'the account is in the export');
    assert.ok(exported.positions.some(p => p.symbol === fund.symbol && Number(p.quantity) === 12.5));
    assert.ok(exported.activities.some(a => a.symbol === fund.symbol && a.date.startsWith('2026-02-10')));
    assert.ok(!JSON.stringify(exported).includes('credentials'), 'no connection settings');
  }));

const pensionBuy = (sources, contributor, quantity, date) =>
  sources.holdings.add({
    symbol: 'PENS1',
    name: 'Synthetic Workplace Pension Fund',
    assetClass: 'Fund',
    currency: 'GBP',
    quantity,
    price: 2,
    date,
    ...(contributor ? { contributor } : {}),
  });

test('a pension fund bought by hand says who paid, and the account adds up what you and your employer paid in', () =>
  setup(async (store, sources) => {
    const { accountId } = await pensionBuy(sources, 'you', 50, '2026-03-01');
    await pensionBuy(sources, 'employer', 30, '2026-03-01');
    await pensionBuy(sources, 'you', 50, '2026-04-01');
    await pensionBuy(sources, null, 5, '2026-04-15');
    const said = sources.holdings.entries().map(e => e.contributor ?? 'unsaid');
    assert.deepEqual(
      [said.filter(w => w === 'you').length, said.filter(w => w === 'employer').length, said.length],
      [2, 1, 4],
    );
    const analytics = createAnalytics(store, { today: () => '2026-10-30' });
    const insights = analytics.insights({ from: '2026-01-01', to: '2026-10-30' });
    // Your 200.00, your employer's 60.00, and a buy that doesn't say who paid kept apart, never given to either.
    assert.deepEqual(insights.accounts[accountId].paidIn, {
      you: '200.00',
      employer: '60.00',
      unsaid: '10.00',
      missing: { you: 0, employer: 0, unsaid: 0 },
    });
    // A sale has no payer, and a payer that is neither you nor an employer is refused.
    await assert.rejects(() => pensionBuy(sources, 'you', -10, '2026-05-01'), /Only money paid in has a payer/);
    await assert.rejects(() => pensionBuy(sources, 'friend', 10, '2026-05-01'), /Choose who paid in/);
  }));

test('an account whose buys never say who paid has no paid-in split', () =>
  setup(async (store, sources) => {
    const { accountId } = await pensionBuy(sources, null, 10, '2026-03-01');
    const insights = createAnalytics(store, { today: () => '2026-10-30' }).insights({
      from: '2026-01-01',
      to: '2026-10-30',
    });
    assert.equal(insights.accounts[accountId].paidIn, undefined);
  }));

test('a payer with a buy in a currency with no rate has an unknown total, never zero or a smaller sum', async () => {
  const buy = (amount, currency, contributor) => ({ kind: 'TradeOpen', amount, currency, contributor });
  // Only a buy with no rate: the employer's total is unknown, not 0.00; nobody else's is touched.
  assert.deepEqual(paidIn({ activities: [buy('-100.00', 'USD', 'employer')] }, { currency: 'GBP', rates: null }), {
    you: '0.00',
    employer: null,
    unsaid: '0.00',
    missing: { you: 0, employer: 1, unsaid: 0 },
  });
  // One known and one unknown buy by the same payer: the total is unknown, not the known part alone.
  const mixed = paidIn(
    { activities: [buy('-40.00', 'GBP', 'you'), buy('-100.00', 'USD', 'you'), buy('-5.00', 'USD', undefined)] },
    { currency: 'GBP', rates: null },
  );
  assert.deepEqual(mixed, {
    you: null,
    employer: '0.00',
    unsaid: null,
    missing: { you: 1, employer: 0, unsaid: 1 },
  });
  // With a rate, the same buys add up, and a sale never counts as paid in.
  const rates = { EUR: '1', GBP: '0.8', USD: '1' };
  const known = paidIn(
    {
      activities: [
        buy('-40.00', 'GBP', 'you'),
        buy('-100.00', 'USD', 'you'),
        { kind: 'TradeClose', amount: '50.00', currency: 'GBP' },
      ],
    },
    { currency: 'GBP', rates },
  );
  assert.deepEqual(known, {
    you: '120.00',
    employer: '0.00',
    unsaid: '0.00',
    missing: { you: 0, employer: 0, unsaid: 0 },
  });
});

test('a pension pot is an account of its own: buys go into it by choice, sales come out of what it holds', () =>
  setup(async (store, sources) => {
    const fund = { symbol: 'PENSPOT1', name: 'Synthetic Pot Fund', assetClass: 'Fund', currency: 'GBP' };
    const plain = await sources.holdings.add({ ...fund, quantity: 10, price: 2, date: '2026-02-01' });
    const workplace = await sources.holdings.add({
      ...fund,
      quantity: 40,
      price: 2,
      date: '2026-02-01',
      pot: { name: 'Synthetic workplace pension' },
    });
    assert.notEqual(workplace.accountId, plain.accountId, 'the pot is its own account');
    const pots = sources.holdings.pots();
    assert.deepEqual(
      pots.map(p => [p.name, p.currency, p.accountId]),
      [['Synthetic workplace pension', 'GBP', workplace.accountId]],
    );
    const account = id => store.accounts().accounts.find(a => a.id === id);
    assert.equal(account(workplace.accountId).name, 'Synthetic workplace pension');
    // The same name again (any case), or the pot by its id, is the same pot; a buy without a pot stays out of it.
    const again = await sources.holdings.add({
      ...fund,
      quantity: 5,
      price: 2,
      date: '2026-03-01',
      pot: { name: ' synthetic WORKPLACE pension ' },
    });
    const byId = await sources.holdings.add({
      ...fund,
      quantity: 5,
      price: 2,
      date: '2026-03-01',
      pot: { id: pots[0].id },
    });
    const outside = await sources.holdings.add({ ...fund, quantity: 1, price: 2, date: '2026-03-01' });
    assert.deepEqual(
      [again.accountId, byId.accountId, outside.accountId],
      [workplace.accountId, workplace.accountId, plain.accountId],
    );
    assert.equal(sources.holdings.pots().length, 1);
    assert.deepEqual([account(workplace.accountId).amount, account(plain.accountId).amount], ['100.00', '22.00']);

    // A sale comes out of the pot named, never more than it holds; a new pot holds nothing to sell.
    await assert.rejects(sources.holdings.add({ ...fund, quantity: -12, price: 2, date: '2026-04-01' }), /You hold 11/);
    await sources.holdings.add({ ...fund, quantity: -12, price: 2, date: '2026-04-01', pot: { id: pots[0].id } });
    await assert.rejects(
      sources.holdings.add({ ...fund, quantity: -1, price: 2, date: '2026-04-01', pot: { name: 'Another pot' } }),
      /hold none there/,
    );
    assert.equal(sources.holdings.pots().length, 1, 'a refused sale makes no pot');

    // A pot keeps one currency; one that is gone, or no pot named at all, is refused.
    await assert.rejects(
      sources.holdings.add({
        ...fund,
        currency: 'EUR',
        quantity: 1,
        price: 2,
        date: '2026-04-01',
        pot: { id: pots[0].id },
      }),
      /kept in GBP/,
    );
    await assert.rejects(
      sources.holdings.add({ ...fund, quantity: 1, price: 2, date: '2026-04-01', pot: { id: 'gone' } }),
      /pot is gone/,
    );
    await assert.rejects(
      sources.holdings.add({ ...fund, quantity: 1, price: 2, date: '2026-04-01', pot: { name: ' ' } }),
      /Name the pension pot/,
    );
    await assert.rejects(
      sources.holdings.add({ ...fund, quantity: 1, price: 2, date: '2026-04-01', pot: 'x' }),
      /Choose a pension pot/,
    );
  }));

test('a unit price typed for a fund values it in every account that holds it, and taking it back does too', () =>
  setup(async (store, sources) => {
    const fund = { symbol: 'PENSPOT2', name: 'Synthetic Shared Fund', assetClass: 'Fund', currency: 'GBP' };
    const other = { symbol: 'PENSPOT3', name: 'Synthetic Other Fund', assetClass: 'Fund', currency: 'GBP' };
    const plain = await sources.holdings.add({ ...fund, quantity: 10, price: 2, date: '2026-02-01' });
    await sources.holdings.add({ ...other, quantity: 10, price: 1, date: '2026-02-01' });
    const pot = await sources.holdings.add({
      ...fund,
      quantity: 20,
      price: 2,
      date: '2026-02-01',
      pot: { name: 'Synthetic pot' },
    });
    // A price of the other fund, typed while only the plain account holds it, keeps its history when the pot is priced.
    await sources.holdings.setPrice({ symbol: other.symbol, currency: 'GBP', price: 1.5, date: '2026-05-01' });
    await sources.holdings.setPrice({ symbol: fund.symbol, currency: 'GBP', price: 3, date: '2026-06-01' });
    const amount = id => store.accounts().accounts.find(a => a.id === id).amount;
    assert.deepEqual([amount(plain.accountId), amount(pot.accountId)], ['45.00', '60.00']);
    assert.deepEqual(
      sources.dailyPrices(other.symbol, 'GBP', '2026-01-01', '2026-12-31', plain.accountId).map(r => r.close),
      ['1.5'],
      'the other fund keeps its typed price',
    );
    // A pot that buys the fund later starts from the price already typed, not from cost.
    const later = await sources.holdings.add({
      ...fund,
      quantity: 1,
      price: 2,
      date: '2026-07-01',
      pot: { name: 'Later pot' },
    });
    assert.equal(amount(later.accountId), '3.00');
    assert.equal(sources.holdings.prices().filter(p => p.symbol === fund.symbol).length, 1, 'listed once');
    const typed = sources.holdings.prices().find(p => p.symbol === fund.symbol);
    await sources.holdings.remove({ id: typed.id });
    assert.deepEqual(
      [amount(plain.accountId), amount(pot.accountId), amount(later.accountId)],
      ['35.00', '40.00', '2.00'],
    );
  }));

test('the same code in two currencies keeps two histories, and one published by an earlier version is cleared', () =>
  setup(async (store, sources) => {
    const fund = { symbol: 'SYNCURRENCY', name: 'Synthetic fund', assetClass: 'Fund' };
    const eur = await sources.holdings.add({ ...fund, currency: 'EUR', quantity: 10, price: 2, date: '2026-01-10' });
    const usd = await sources.holdings.add({ ...fund, currency: 'USD', quantity: 10, price: 20, date: '2026-01-10' });
    for (const [currency, prices] of [
      ['EUR', [3, 4]],
      ['USD', [30, 40]],
    ]) {
      await sources.holdings.setPrice({ symbol: fund.symbol, currency, price: prices[0], date: '2026-02-01' });
      await sources.holdings.setPrice({ symbol: fund.symbol, currency, price: prices[1], date: '2026-03-01' });
    }
    const closes = (currency, accountId) =>
      sources.dailyPrices(fund.symbol, currency, '2026-01-01', '2026-12-31', accountId).map(r => r.close);
    assert.deepEqual(closes('EUR', eur.accountId), ['3', '4']);
    assert.deepEqual(closes('USD', usd.accountId), ['30', '40']);
    // A typed history published under the shared code goes at start-up; the typed records stay.
    store.prices.track(fund.symbol, 'EUR', '2026-02-01');
    store.prices.replace('MANUAL:SYNCURRENCY', [{ date: '2026-02-01', close: '30', adjClose: '30' }]);
    store.prices.update(fund.symbol, 'EUR', { listing: 'MANUAL:SYNCURRENCY', status: 'manual' });
    sources.rebuildManualPrices();
    assert.equal(store.prices.get(fund.symbol, 'EUR'), undefined);
    assert.deepEqual(store.prices.range('MANUAL:SYNCURRENCY', '2026-01-01', '2026-12-31'), []);
    assert.deepEqual(closes('EUR', eur.accountId), ['3', '4']);
  }));

test('a code priced by hand is never followed for a history from a price service; one without its own prices is', async () => {
  await withStore(async store => {
    store.save(emptyWorkspace());
    const priceHistory = createPriceHistory(store, { now: () => NOW, fetchImpl: async () => new Response('{}') });
    const sources = createSources(store, {
      fx: { toEUR: async () => ({ fx: '1', fxDate: '2026-10-29' }) },
      prices: { enabled: () => true, quotes: async () => ({}) },
      priceHistory,
      now: () => NOW,
    });
    const typed = { symbol: 'SYNTYPED', name: 'Synthetic typed fund', assetClass: 'Fund', currency: 'GBP' };
    await sources.holdings.add({ ...typed, quantity: 1, price: 2, date: '2026-02-01' });
    await sources.holdings.setPrice({ symbol: typed.symbol, currency: 'GBP', price: 3, date: '2026-03-01' });
    await sources.holdings.add({ ...typed, quantity: 1, price: 2, date: '2026-04-01' });
    assert.equal(store.prices.get(typed.symbol, 'GBP'), undefined);
    // A listed share added by hand, with no price of the person's own, still gets its market history.
    await sources.holdings.add({
      symbol: 'EXON.DE',
      name: 'Synthetic listed',
      assetClass: 'Stock',
      currency: 'GBP',
      quantity: 1,
      price: 2,
      date: '2026-02-01',
    });
    assert.ok(store.prices.get('EXON.DE', 'GBP'));
  });
});

test('a fund’s whole record moves into a pension pot as entered: same entries, same total, checked against the preview', () =>
  setup(async (store, sources) => {
    const fund = { symbol: 'SYNMOVE', name: 'Synthetic move fund', assetClass: 'Fund', currency: 'GBP' };
    const other = { symbol: 'SYNSTAY', name: 'Synthetic staying fund', assetClass: 'Fund', currency: 'GBP' };
    const { accountId } = await sources.holdings.add({
      ...fund,
      quantity: 10,
      price: 2,
      date: '2026-01-10',
      contributor: 'you',
    });
    await sources.holdings.add({ ...fund, quantity: 5, price: 2, date: '2026-02-10', contributor: 'employer' });
    await sources.holdings.add({ ...fund, quantity: -3, price: 2.5, date: '2026-03-10' });
    await sources.holdings.add({ ...other, quantity: 4, price: 1, date: '2026-01-10' });
    await sources.holdings.setPrice({ symbol: fund.symbol, currency: 'GBP', price: 3, date: '2026-04-01' });
    const total = () =>
      store
        .accounts()
        .accounts.filter(a => a.currency === 'GBP')
        .reduce((sum, a) => sum + Number(a.amount), 0);
    const before = total();
    const idsBefore = sources.holdings
      .entries()
      .filter(e => e.symbol === fund.symbol)
      .map(e => e.id)
      .sort();

    const preview = sources.holdings.movePreview({ accountId, symbol: fund.symbol, currency: 'GBP' });
    assert.deepEqual(
      [preview.buys, preview.sales, preview.prices, preview.units, preview.paid, preview.firstDate, preview.lastDate],
      [2, 1, 1, 12, '30.00', '2026-01-10', '2026-03-10'],
    );
    assert.deepEqual(preview.payers, { you: 1, employer: 1, unsaid: 0 });
    assert.deepEqual(preview.pots, [], 'no pot yet');

    // Something entered after the preview: the move is refused, nothing moves.
    await sources.holdings.add({ ...fund, quantity: 1, price: 2, date: '2026-04-10' });
    await assert.rejects(
      sources.holdings.move({
        accountId,
        symbol: fund.symbol,
        currency: 'GBP',
        revision: preview.revision,
        pot: { name: 'Synthetic pot' },
      }),
      /changed since you looked/,
    );
    assert.equal(sources.holdings.pots().length, 0, 'no pot is made for a refused move');

    const fresh = sources.holdings.movePreview({ accountId, symbol: fund.symbol, currency: 'GBP' });
    const moved = await sources.holdings.move({
      accountId,
      symbol: fund.symbol,
      currency: 'GBP',
      revision: fresh.revision,
      pot: { name: 'Synthetic pot' },
    });
    // The same entries, now in the pot; the other fund stays; the total is what it was (plus the 1 unit at 3).
    const entries = sources.holdings.entries().filter(e => e.symbol === fund.symbol);
    assert.deepEqual(
      entries.map(e => e.id).sort(),
      [...idsBefore, entries.find(e => e.date === '2026-04-10').id].sort(),
    );
    assert.ok(entries.every(e => e.accountId === moved.accountId));
    assert.deepEqual(entries.map(e => e.contributor ?? 'unsaid').sort(), ['employer', 'unsaid', 'unsaid', 'you']);
    assert.ok(sources.holdings.entries().some(e => e.symbol === other.symbol && e.accountId === accountId));
    assert.equal(total(), before + 3);
    const amount = id => store.accounts().accounts.find(a => a.id === id).amount;
    assert.deepEqual([amount(accountId), amount(moved.accountId)], ['4.00', '39.00']);
    // The same move again finds nothing left to move.
    await assert.rejects(
      sources.holdings.move({
        accountId,
        symbol: fund.symbol,
        currency: 'GBP',
        revision: fresh.revision,
        pot: { name: 'Synthetic pot' },
      }),
      /holds no entries/,
    );
    // A pot already holding a fund takes no second record of it.
    const second = await sources.holdings.add({
      ...other,
      quantity: 1,
      price: 1,
      date: '2026-05-01',
      pot: { id: sources.holdings.pots()[0].id },
    });
    assert.equal(second.accountId, moved.accountId);
    const stay = sources.holdings.movePreview({ accountId, symbol: other.symbol, currency: 'GBP' });
    assert.deepEqual(stay.pots, [], 'a pot holding the fund is not offered');
    await assert.rejects(
      sources.holdings.move({
        accountId,
        symbol: other.symbol,
        currency: 'GBP',
        revision: stay.revision,
        pot: { id: sources.holdings.pots()[0].id },
      }),
      /holds this fund already/,
    );
    // A pot in another currency, or an account that isn't kept by hand, is refused.
    assert.throws(
      () => sources.holdings.movePreview({ accountId: 'not-an-account', symbol: other.symbol, currency: 'GBP' }),
      /added by hand/,
    );
  }));

test('a moved fund keeps how its sales are matched to buys, and the answer counts it once', () =>
  setup(async (store, sources) => {
    const fund = { symbol: 'SYNLOT', name: 'Synthetic lot fund', assetClass: 'Fund', currency: 'GBP' };
    const { accountId } = await sources.holdings.add({ ...fund, quantity: 10, price: 2, date: '2026-01-01' });
    await sources.holdings.add({ ...fund, quantity: 5, price: 4, date: '2026-02-01' });
    await sources.holdings.add({ ...fund, quantity: -3, price: 5, date: '2026-03-01' });
    const setMethod = (id, costBasisMethod) => {
      const w = store.allAccounts();
      store.saveAccounts({ ...w, accounts: w.accounts.map(a => (a.id === id ? { ...a, costBasisMethod } : a)) });
    };
    const asked = { accountId, symbol: fund.symbol, currency: 'GBP' };
    const early = sources.holdings.movePreview(asked);
    setMethod(accountId, 'lifo');
    await assert.rejects(
      sources.holdings.move({ ...asked, revision: early.revision, pot: { name: 'Synthetic pot' } }),
      /changed since you looked/,
    );
    const total = accounts => accounts.filter(a => a.currency === 'GBP').reduce((sum, a) => sum + Number(a.amount), 0);
    const before = total(store.accounts().accounts);
    const result = await sources.holdings.move({
      ...asked,
      revision: sources.holdings.movePreview(asked).revision,
      pot: { name: 'Synthetic pot' },
    });
    assert.equal(store.allAccounts().accounts.find(a => a.id === result.accountId).costBasisMethod, 'lifo');
    // The answer is the workspace after both accounts were valued: the fund once, as stored.
    assert.equal(total(result.workspace.accounts), before);
    assert.equal(total(store.accounts().accounts), before);
  }));

test('bought and sold by hand on one day, in either order kept: nothing is left, and the trade is recorded', async () => {
  const entry = (id, kind, quantity, amount) => ({
    externalId: id,
    date: '2026-10-01',
    kind,
    symbol: 'SMPL',
    quantity,
    price: '100',
    amount,
    currency: 'EUR',
  });
  const buy = entry('a', 'TradeOpen', '10', '-1000.00');
  const sale = entry('b', 'TradeClose', '10', '1100.00');
  for (const activities of [
    [buy, sale],
    [sale, buy],
  ]) {
    const { details, value } = fromHistory({ activities }, { currency: 'EUR', cash: false });
    assert.equal(value, '0.00');
    assert.deepEqual(
      details.trades.map(t => [t.quantity, t.pnl]),
      [['10', '100.00']],
    );
    assert.deepEqual(details.warnings, []);
    const [lots] = buildLots(activities, { currency: 'EUR' });
    assert.equal(lots.status, 'complete');
  }
});

test('units are never sold before they were bought, and a buy a sale needs is not removed', () =>
  setup(async (store, sources) => {
    const fund = { symbol: 'SMPL', name: 'Sample', currency: 'USD', price: 10 };
    await sources.holdings.add({ ...fund, quantity: 5, date: '2026-03-01' });
    const second = await sources.holdings.add({ ...fund, quantity: 5, date: '2026-05-01' });
    await assert.rejects(sources.holdings.add({ ...fund, quantity: -4, date: '2026-01-03' }), /that date/);
    await assert.rejects(sources.holdings.add({ ...fund, quantity: -8, date: '2026-04-01' }), /that date/);
    await sources.holdings.add({ ...fund, quantity: -8, date: '2026-06-01' });
    await assert.rejects(sources.holdings.add({ ...fund, quantity: -3, date: '2026-04-01' }), /You hold 2/);
    await assert.rejects(sources.holdings.remove({ id: second.entryId }), /Remove the sale first/);
    assert.equal(sources.holdings.entries().length, 3);
    // On the day of a buy its units can be sold, and a sale can always be taken back.
    const sale = await sources.holdings.add({ ...fund, quantity: -2, date: '2026-06-01' });
    await sources.holdings.remove({ id: sale.entryId });
    assert.equal(sources.holdings.entries().length, 3);
  }));

test('a holdings list edited and imported again adds only what is new, also after an earlier version saved it', () => {
  const list = rows => ({ sheets: [{ name: 'list', rows: [['symbol', 'quantity', 'price', 'date'], ...rows] }] });
  const archive = { externalAccountId: 'x:EUR' };
  const ids = (file, saved) => parseHoldingsList(file, { archive, saved }).entries.map(e => e.record.externalId);
  const buy = ['EXA', '10', '5', '2026-01-05'];
  const added = ['EXB', '1', '2', '2026-01-02'];
  const first = ids(list([buy, buy]));
  assert.equal(new Set(first).size, 2, 'two equal buys are two');
  assert.deepEqual(ids(list([added, buy, buy])).slice(1), first);
  // Saved by a version that built the id from the line number.
  const { record } = parseHoldingsList(list([buy]), { archive }).entries[0];
  const saved = [{ ...record, externalId: `manual:${'a'.repeat(32)}` }];
  assert.deepEqual(ids(list([added, buy]), saved)[1], saved[0].externalId);
  const wrongDay = parseHoldingsList(list([['EXA', '1', '2', '2026-02-30']]), { archive });
  assert.equal(wrongDay.errors.length, 1);
});

test('holdings changed at the same moment are all in the account’s value, however long each one’s prices take', () =>
  withStore(async store => {
    store.save(emptyWorkspace());
    let slow = null;
    const quotes = async symbols => {
      if (slow) {
        const asked = slow;
        slow = null;
        asked();
        await new Promise(resolve => setTimeout(resolve, 40));
      }
      return Object.fromEntries(symbols.map(s => [s, { price: '20', currency: 'USD', date: '2026-10-29' }]));
    };
    const sources = createSources(store, {
      fx: { toEUR: async () => ({ fx: '1', fxDate: '2026-10-29' }) },
      prices: { enabled: () => true, quotes },
      now: () => NOW,
    });
    const one = { symbol: 'SMPL', currency: 'USD', quantity: 1, price: 10, date: '2026-10-01' };
    await sources.holdings.add(one);
    // The second buy is added while the first still waits for its prices.
    const waiting = new Promise(resolve => (slow = resolve));
    const first = sources.holdings.add(one);
    await waiting;
    await Promise.all([first, sources.holdings.add(one)]);
    const [account] = store.accounts().accounts;
    assert.equal(sources.holdings.entries().length, 3);
    assert.equal(account.amount, '60.00');
    assert.equal(Number(store.sources.details(account.source.connectionId).positions[0].quantity), 3);
  }));

test('a rebuild that fails doesn’t hold up the next one', () =>
  setup(async (store, sources) => {
    const one = { symbol: 'SMPL', currency: 'USD', quantity: 1, price: 10, date: '2026-10-01' };
    await sources.holdings.add(one);
    const { putDetails } = store.sources;
    store.sources.putDetails = () => {
      store.sources.putDetails = putDetails;
      throw new Error('disk full');
    };
    const [first, second] = await Promise.allSettled([sources.holdings.add(one), sources.holdings.add(one)]);
    assert.equal(first.status, 'rejected');
    assert.equal(second.status, 'fulfilled');
    assert.equal(store.accounts().accounts[0].amount, '60.00');
  }));

test('first entries added at the same moment share one account, and so does a pension pot named twice', () =>
  setup(async (store, sources) => {
    const one = { symbol: 'SMPL', currency: 'USD', quantity: 1, price: 10, date: '2026-10-01' };
    await Promise.all([sources.holdings.add(one), sources.holdings.add(one)]);
    assert.equal(store.accounts().accounts.length, 1);
    assert.equal(sources.holdings.entries().length, 2);
    await Promise.all([
      sources.holdings.add({ ...one, pot: { name: 'Work pension' } }),
      sources.holdings.add({ ...one, pot: { name: 'work pension' } }),
    ]);
    assert.equal(sources.holdings.pots().length, 1);
    assert.equal(store.accounts().accounts.length, 2);
  }));

test('a fund moved into a new pot while a buy goes into a pot of that name ends up in one pot, or is refused', () =>
  setup(async (store, sources) => {
    const one = { symbol: 'SMPL', currency: 'USD', quantity: 1, price: 10, date: '2026-10-01' };
    const { accountId } = await sources.holdings.add(one);
    const { revision } = sources.holdings.movePreview({ accountId, symbol: 'SMPL', currency: 'USD' });
    const pot = { name: 'Work pension' };
    const [bought, moved] = await Promise.allSettled([
      sources.holdings.add({ ...one, pot }),
      sources.holdings.move({ accountId, symbol: 'SMPL', currency: 'USD', revision, pot }),
    ]);
    assert.equal(bought.status, 'fulfilled');
    assert.equal(moved.status, 'rejected');
    assert.match(moved.reason.message, /holds this fund already/);
    assert.equal(sources.holdings.pots().length, 1);
    assert.equal(sources.holdings.entries().length, 2);
  }));
