// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Rounded exchanges, and what a merger's other rows and payments prove. Synthetic evidence only.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { flexActivities } from '../../server/connectors/ibkr/actions.mjs';
import { flexDate } from '../../server/connectors/ibkr/flex.mjs';
import { createLots } from '../../server/investments/lots.mjs';
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { buildLots } from '../../shared/investments/lots.mjs';
import { taxReport } from '../../shared/investments/tax.mjs';
import { withStore as inStore } from '../lib/store.mjs';

const row = (symbol, date, kind, quantity, extra = {}) => ({
  symbol,
  date,
  kind,
  quantity,
  currency: 'USD',
  amount: '0.00',
  fees: '0',
  description: 'Synthetic evidence',
  ...extra,
});
const buy = (symbol, date, quantity, price = '10') => row(symbol, date, 'TradeOpen', quantity, { price });
const sell = (symbol, date, quantity, price) => row(symbol, date, 'TradeClose', quantity, { price });
const exchange = (from, to, date, out, into, terms = {}) => {
  const action = { actionId: `${from}-${to}`, numerator: into, denominator: out, ...terms };
  return [
    row(from, date, 'Adjustment', out, { corporateAction: { type: 'exchange', ...action, toSymbol: to } }),
    row(to, date, 'Adjustment', into, { corporateAction: { type: 'exchangeIn', ...action, fromSymbol: from } }),
  ];
};
const lieu = (symbol, date, quantity = '0.5') =>
  row(symbol, date, 'TradeClose', quantity, { amount: '5.00', corporateAction: { type: 'cashInLieu' } });
const unreadLieu = (symbol, date) =>
  row(symbol, date, 'TradeClose', null, {
    amount: '5.00',
    corporateAction: {
      type: 'unknown',
      reason: 'Cash in lieu needs a reported disposed quantity and positive proceeds.',
    },
  });
const states = events =>
  Object.fromEntries(buildLots(events, { currency: 'USD' }).map(holding => [holding.symbol, holding.status]));
const MERGER = '2026-03-10T20:25:00.000Z';
const base = [buy('OLD', '2026-01-05', '33'), ...exchange('OLD', 'NEW', MERGER, '33', '9')];

for (const [name, symbol, date] of [
  ['late on the seventh day', 'NEW', '2026-03-17T23:59:00.000Z'],
  ['seven days before', 'NEW', '2026-03-03T00:00:00.000Z'],
  ['six days after', 'NEW', '2026-03-16T09:00:00.000Z'],
  ['before, with none held yet', 'NEW', '2026-03-09T09:00:00.000Z'],
  ['under the old symbol', 'OLD', '2026-03-12T09:00:00.000Z'],
  ['under the old symbol, before', 'OLD', '2026-03-08T09:00:00.000Z'],
  ['at the same moment, new symbol', 'NEW', MERGER],
  ['at the same moment, old symbol', 'OLD', MERGER],
]) {
  test(`cash in lieu ${name} leaves both legs of the exchange unknown, read or not`, () => {
    // Enough held beside the merger for the cash to be an ordinary sale: only the rule itself refuses it.
    const roomy = [buy('NEW', '2026-01-02', '2'), ...base];
    if (symbol === 'OLD' && date <= MERGER) roomy.push(buy('OLD', '2026-01-03', '0.5'));
    assert.deepEqual(states([...roomy, lieu(symbol, date)]), { NEW: 'unknown', OLD: 'unknown' });
    for (const cash of [lieu(symbol, date), unreadLieu(symbol, date)]) {
      for (const events of [
        [...base, cash],
        [cash, ...base],
      ]) {
        assert.deepEqual(states(events), { NEW: 'unknown', OLD: 'unknown' });
      }
    }
  });
}

test('eight calendar days away, either side, is another payment', () => {
  assert.equal(states([...base, lieu('NEW', '2026-03-18T00:00:00.000Z')]).NEW, 'complete');
  assert.equal(states([...base, lieu('OLD', '2026-03-02T23:59:00.000Z')]).NEW, 'unknown', 'a sale before: 32.5 held');
  assert.deepEqual(
    states([buy('OLD', '2026-01-05', '33.5'), lieu('OLD', '2026-03-02T23:59:00.000Z'), ...base.slice(1)]),
    { NEW: 'complete', OLD: 'complete' },
  );
  assert.equal(
    states([buy('OLD', '2026-01-05', '33.5'), lieu('OLD', '2026-03-03T00:00:00.000Z'), ...base.slice(1)]).NEW,
    'unknown',
  );
});

test('a listing handed on before the cash arrives takes every leg with it', () => {
  const chain = [...base, ...exchange('NEW', 'THIRD', '2026-03-12T09:00:00.000Z', '9', '9')];
  assert.deepEqual(states(chain), { NEW: 'complete', OLD: 'complete', THIRD: 'complete' });
  const none = { NEW: 'unknown', OLD: 'unknown', THIRD: 'unknown' };
  for (const symbol of ['OLD', 'NEW', 'THIRD']) {
    for (const cash of [lieu, unreadLieu]) {
      const result = states([...chain, cash(symbol, '2026-03-14T09:00:00.000Z')]);
      assert.deepEqual(result, none, symbol);
    }
  }
  // The third listing's own exchange, long after the first: the first stays as it was.
  const later = [...base, ...exchange('NEW', 'THIRD', '2026-06-01', '9', '9'), lieu('THIRD', '2026-06-03')];
  assert.deepEqual(states(later), { NEW: 'unknown', OLD: 'complete', THIRD: 'unknown' });
  const before = [...base, ...exchange('NEW', 'THIRD', '2026-06-01', '9', '9'), buy('THIRD', '2026-01-01', '1')];
  assert.equal(states([...before, lieu('THIRD', '2026-03-11')]).NEW, 'complete');
  // What came into the old listing earlier is not the one that was rounded.
  const earlier = [
    buy('FIRST', '2026-01-02', '33'),
    ...exchange('FIRST', 'OLD', '2026-02-01', '33', '33'),
    ...base.slice(1),
  ];
  assert.deepEqual(states([...earlier, lieu('NEW', '2026-03-12')]), {
    FIRST: 'complete',
    NEW: 'unknown',
    OLD: 'unknown',
  });
  // Handed on before this exchange: cash there says nothing about it.
  const past = [
    buy('NEW', '2026-01-02', '2'),
    ...exchange('NEW', 'PAST', '2026-03-05', '2', '2'),
    ...base,
    lieu('PAST', '2026-03-14'),
  ];
  assert.equal(states(past).OLD, 'complete');
});

test('a leg on its own day counts from its own day, and each leg names the reason', () => {
  const [out, into] = base.slice(1);
  const days = [base[0], out, { ...into, date: '2026-03-13T09:00:00.000Z' }];
  assert.deepEqual(states(days), { NEW: 'complete', OLD: 'complete' });
  for (const [symbol, date] of [
    ['NEW', '2026-03-20T09:00:00.000Z'],
    ['NEW', '2026-03-03T09:00:00.000Z'],
  ]) {
    const events = [...days, buy('NEW', '2026-01-02', '2'), lieu(symbol, date)];
    for (const holding of buildLots(events, { currency: 'USD' })) {
      assert.match(holding.reason ?? '', /an exchange with cash in lieu/, `${holding.symbol} ${date}`);
    }
  }
  // Handed on at the very same moment.
  const same = [...base, ...exchange('NEW', 'THIRD', MERGER, '9', '9'), lieu('THIRD', '2026-03-12')];
  assert.deepEqual(states(same), { NEW: 'unknown', OLD: 'unknown', THIRD: 'unknown' });
});

test('cash in lieu on another listing, without an exchange, or after a reverse split still works', () => {
  const split = row('SOLO', '2026-03-10', 'Adjustment', null, {
    corporateAction: { type: 'split', numerator: '1', denominator: '10' },
  });
  assert.equal(states([...base, buy('SOLO', '2026-01-02', '15'), split, lieu('SOLO', '2026-03-12')]).SOLO, 'complete');
  assert.equal(states([...base, buy('SOLO', '2026-01-02', '15'), split, lieu('SOLO', '2026-03-12')]).NEW, 'complete');
  assert.equal(states([buy('SOLO', '2026-01-02', '1.5'), lieu('SOLO', '2026-03-12')]).SOLO, 'complete');
  const other = row('NEW', '2026-03-12', 'Dividend', null, { amount: '3.00' });
  assert.deepEqual(states([...base, other]), { NEW: 'complete', OLD: 'complete' });
  // A row refused for another reason says nothing about the exchange.
  const refused = { corporateAction: { type: 'unknown', reason: 'Unsupported IBKR corporate action HI.' } };
  assert.equal(states([...base, row('NEW', '2026-03-12', 'Adjustment', null, refused)]).OLD, 'complete');
  // Nor does another exchange's cash, in the same week.
  const apart = [buy('FAR', '2026-01-05', '4'), ...exchange('FAR', 'FARNEW', MERGER, '4', '2')];
  assert.deepEqual(states([...base, ...apart, lieu('FARNEW', '2026-03-12')]), {
    FAR: 'unknown',
    FARNEW: 'unknown',
    NEW: 'complete',
    OLD: 'complete',
  });
  // A change of ISIN keeps the symbol: the same rule on one listing.
  const isin = [buy('OLD', '2026-01-05', '33'), ...exchange('OLD', 'OLD', MERGER, '33', '9')];
  assert.equal(states(isin).OLD, 'complete');
  assert.equal(states([...isin, lieu('OLD', '2026-03-12')]).OLD, 'unknown');
});

test('a tax year that ends between the exchange and its cash in lieu does not count the new shares', () => {
  const events = [
    buy('OLD', '2025-01-05', '33'),
    ...exchange('OLD', 'NEW', '2025-12-29', '33', '9'),
    sell('NEW', '2025-12-30', '9', '50'),
  ];
  const report = (activities, currency = 'USD') =>
    taxReport(
      [
        {
          account: { id: 'b', name: 'B', currency: 'USD', kind: 'Investments', costBasisMethod: 'fifo' },
          activities,
          coverage: { activityFrom: '2020-01-01', activityTo: '2028-12-31' },
        },
      ],
      { year: 2025, currency, now: '2026-12-31' },
    );
  assert.equal(report(events).total.net, '120.00');
  for (const symbol of ['OLD', 'NEW']) {
    assert.equal(report([...events, lieu(symbol, '2026-01-02')]).total.net, null, symbol);
  }
  assert.equal(report([...events, { ...lieu('NEW', '2026-01-02'), pending: true }]).total.net, '120.00');
});

async function withStore(run) {
  return inStore(async store => {
    return await run(store);
  });
}

test('the lot ledger leaves the gain unknown when a counted sale depends on how a merger cost splits', () =>
  withStore(store => {
    const account = {
      ...demoWorkspace().accounts.find(item => item.id === 'ibkr'),
      costBasisMethod: 'fifo',
      asOf: '2026-10-01',
      source: { providerId: 'sample', connectionId: 'saved', externalAccountId: 'one', asOf: '2026-10-01' },
    };
    store.save({ version: 1, demo: false, accounts: [account], transactions: [] });
    const id = store.history.ensure('sample', 'one', 'Sample');
    const events = [
      buy('OLD', '2026-01-05', '10'),
      ...exchange('OLD', 'NEW', '2026-03-01', '10', '5', { cash: '30.00' }),
      buy('NEW', '2026-04-01', '2', '30'),
      sell('NEW', '2026-06-01', '5', '40'),
      sell('NEW', '2026-07-01', '1', '40'),
    ].map((event, index) => ({ ...event, externalId: `event:${index}` }));
    for (const event of events) store.history.put(id, 'activity', event);
    store.sources.putDetails('saved', {
      accountExternalId: 'one',
      positions: [{ symbol: 'NEW', quantity: '1', invested: '30.00', currency: 'USD', direction: 'Long' }],
      trades: [],
      coverage: { closedTradesComplete: true },
    });
    for (const [symbol, date, quantity, pnl] of [
      ['NEW', '2026-06-01', '5', '100.00'],
      ['NEW', '2026-07-01', '1', '10.00'],
    ]) {
      store.history.put(id, 'trade', {
        symbol,
        quantity,
        pnl,
        currency: 'USD',
        direction: 'Long',
        closedAt: date,
        openedAt: '2026-01-05',
        positionId: date,
        name: symbol,
        invested: '1.00',
        fees: '0.00',
      });
    }
    const holding = createLots(store).get({ accountId: account.id, symbol: 'NEW' }).holdings[0];
    assert.equal(holding.status, 'complete', holding.reason);
    const { computed, reported, difference, reason } = holding.crossCheck.realisedGain;
    assert.deepEqual([computed, reported, difference], [null, null, null]);
    assert.match(reason, /merger’s cash payment/);
    // The sale it depends on has no gain; the one of shares bought outright keeps its own.
    assert.deepEqual(
      holding.disposals.map(sale => [sale.realisedGain, sale.basisPending ?? false]),
      [
        [null, true],
        ['10.00', false],
      ],
    );
    const old = createLots(store).get({ accountId: account.id, symbol: 'OLD' }).holdings[0];
    assert.equal(old.crossCheck.realisedGain.computed, '0.00');
    assert.match(old.crossCheck.realisedGain.reason, /broker realised history/);
  }));

// Flex rows as parsed, so what a payment field holds is exactly what is tested (no XML trimming).
const flexTrade = {
  transactionID: 't1',
  conid: '1',
  symbol: 'OLDCO',
  currency: 'USD',
  dateTime: '20260105;100000',
  quantity: '10',
  tradePrice: '10',
  proceeds: '-100',
  ibCommission: '0',
  buySell: 'BUY',
  openCloseIndicator: 'O',
  levelOfDetail: 'EXECUTION',
};
const flexLeg = (id, conid, symbol, quantity, extra = {}) => ({
  transactionID: id,
  actionID: 'm',
  conid,
  symbol,
  currency: 'USD',
  assetCategory: 'STK',
  type: 'TC',
  dateTime: '20260310;202500',
  quantity,
  proceeds: '0',
  actionDescription: 'MERGED',
  ...extra,
});
const OUT = flexLeg('out', '1', 'OLDCO', '-10');
const IN = flexLeg('in', '2', 'NEWCO', '5');
const cashRow = (symbol, dateTime, extra = {}) => ({
  transactionID: 'cash',
  actionID: 'm',
  symbol,
  currency: 'USD',
  dateTime,
  amount: '4',
  type: 'Dividends',
  description: 'CASH DIVIDEND',
  ...extra,
});
const flex = (actions, cash = []) =>
  flexActivities(
    {
      Trades: { Trade: [flexTrade] },
      CorporateActions: { CorporateAction: actions },
      CashTransactions: { CashTransaction: cash },
    },
    cash.map(item => ({
      externalId: item.transactionID,
      date: flexDate(item.dateTime),
      kind: 'Dividend',
      description: item.description,
      amount: '4.00',
      currency: 'USD',
      positionId: null,
    })),
    { date: flexDate, decode: String, currency: 'USD' },
  );
// What the corporate-action row itself was read as, whatever the lots then make of it.
const readAs = (actions, cash, id = 'out') =>
  flex(actions, cash).find(event => event.externalId === `corporate-action:${id}`).corporateAction.type;

test('cash in lieu refuses the exchange six and seven days away, on cash and corporate-action rows, not at eight', () => {
  for (const [when, expected] of [
    ['20260316;235900', 'unknown'],
    ['20260317;235900', 'unknown'],
    ['20260318;000000', 'exchange'],
    ['20260304;120000', 'unknown'],
    ['20260303;000000', 'unknown'],
    ['20260302;235900', 'exchange'],
  ]) {
    const text = { actionID: undefined, description: 'NEWCO CASH IN LIEU OF FRACTION' };
    for (const symbol of ['OLDCO', 'NEWCO']) {
      assert.equal(readAs([OUT, IN], [cashRow(symbol, when, text)]), expected, `cash ${when}`);
      const action = flexLeg('f', '2', symbol, '-0.5', {
        ...{ actionID: undefined, type: 'CA', dateTime: when, proceeds: '9', actionDescription: 'CASH IN LIEU' },
      });
      assert.equal(readAs([OUT, IN, action]), expected, `action ${when}`);
    }
  }
});

test('a merger without an action reference is never paired', () => {
  const legs = [OUT, IN].map(({ actionID: _id, ...leg }) => leg);
  assert.deepEqual([readAs(legs), readAs(legs, [], 'in')], ['unknown', 'unknown']);
  const [alone] = legs;
  assert.equal(readAs([{ ...alone, proceeds: '300' }]), 'unknown', 'nor a cash merger');
});

test('a cash merger is itself refused beside another row of its action', () => {
  const sold = { ...OUT, proceeds: '300' };
  assert.equal(readAs([sold]), 'cashMerger');
  const late = flexLeg('more', '1', 'OLDCO', '0', { dateTime: '20260311;120000', proceeds: '5' });
  assert.equal(readAs([sold, late]), 'unknown');
  assert.equal(readAs([sold], [cashRow('OLDCO', '20260312;120000')]), 'unknown');
});

test('a payment is what both fields say, blank being one not given', () => {
  for (const [proceeds, amount, expected] of [
    ['30', '30', 'exchange'],
    ['30', '-30', 'exchange'],
    ['30', undefined, 'exchange'],
    [undefined, '0', 'exchange'],
    ['0', '0', 'exchange'],
    [' ', '0', 'exchange'],
    ['30', ' ', 'exchange'],
    ['30', '\t', 'exchange'],
    [' 30 ', '30', 'exchange'],
    [null, '0', 'exchange'],
    [undefined, '30', 'unknown'],
    [' ', '30', 'unknown'],
    [undefined, '-30', 'unknown'],
    [undefined, undefined, 'unknown'],
    [' ', ' ', 'unknown'],
    ['30', 'n/a', 'unknown'],
    ['n/a', '30', 'unknown'],
    ['n/a', '0', 'unknown'],
    ['0', 'n/a', 'unknown'],
    ['n/a', undefined, 'unknown'],
    [undefined, 'n/a', 'unknown'],
    ['30', '31', 'unknown'],
    ['0.004', '0', 'unknown'],
    ['0', '0.004', 'unknown'],
  ]) {
    const out = { ...OUT, proceeds, amount };
    assert.equal(readAs([out, IN]), expected, JSON.stringify([proceeds, amount]));
    const cash = flex([out, IN]).find(event => event.externalId === 'corporate-action:out').corporateAction.cash;
    assert.equal(cash, expected === 'exchange' && proceeds?.trim() && proceeds !== '0' ? '30.00' : undefined);
  }
});

test('after a partial sale beside merger lots every remaining lot carries the question', () => {
  const events = [
    buy('OLD', '2025-01-05', '10'),
    buy('NEW', '2024-02-01', '5', '19'),
    buy('NEW', '2025-02-01', '5', '21'),
    ...exchange('OLD', 'NEW', '2025-03-01', '10', '5', { cash: '30.00' }),
    sell('NEW', '2026-06-01', '3', '40'),
  ];
  for (const method of ['lifo', 'hifo', 'average']) {
    const holding = buildLots(events, { currency: 'USD', method }).find(item => item.symbol === 'NEW');
    assert.equal(holding.status, 'complete', holding.reason);
    assert.equal(holding.openLots.length, 3, method);
    assert.deepEqual(
      holding.openLots.map(lot => lot.basisPending),
      [true, true, true],
      method,
    );
    assert.equal(holding.basisPending, true);
  }
  // First in, first out takes lots by date alone: the ones bought outright carry none.
  const fifo = buildLots(events, { currency: 'USD', method: 'fifo' }).find(item => item.symbol === 'NEW');
  assert.deepEqual(
    fifo.openLots.map(lot => lot.basisPending ?? false),
    fifo.openLots.map(lot => lot.id.startsWith('OLD:')),
  );
});

test('the coverage note names a single shared day, and days only, from timestamps', () => {
  const reason = (activityFrom, activityTo) =>
    taxReport(
      [
        {
          account: { id: 'b', name: 'B', currency: 'USD', kind: 'Investments' },
          activities: [],
          coverage: { activityFrom, activityTo },
        },
      ],
      { year: 2026, currency: 'USD', now: '2026-11-30' },
    ).unknowns[0]?.reason;
  const only = (from, to) => `Activity is known to be complete only from ${from} to ${to} in this period.`;
  const none = 'Saved activity does not cover the whole reporting period.';
  assert.equal(reason('2025-01-01', '2026-01-01'), only('2026-01-01', '2026-01-01'));
  assert.equal(reason('2026-11-30', '2027-01-01'), only('2026-11-30', '2026-11-30'));
  assert.equal(reason('2026-04-05', '2026-04-05'), only('2026-04-05', '2026-04-05'));
  assert.equal(reason('2025-01-01', '2025-12-31'), none);
  assert.equal(reason('2026-12-01', '2027-01-01'), none);
  // With a time of day, in the order of their days alone.
  assert.equal(reason('2026-04-05T23:00:00.000Z', '2026-04-05T01:00:00.000Z'), only('2026-04-05', '2026-04-05'));
  assert.equal(reason('2025-11-28T08:00:00.000Z', '2026-11-27T21:30:00.000Z'), only('2026-01-01', '2026-11-27'));
  assert.equal(reason('2026-11-30T15:00:00.000Z', '2027-01-01'), only('2026-11-30', '2026-11-30'));
  assert.equal(reason('2025-01-01', '2026-01-01T00:00:00.000Z'), only('2026-01-01', '2026-01-01'));
});

test('a fraction its own split left before the exchange is no sign of a rounded one; one paid after it still is', () => {
  const split = (symbol, date) =>
    row(symbol, date, 'Split', null, {
      corporateAction: { type: 'split', numerator: '1', denominator: '10', previousQuantity: '15' },
    });
  const before = [buy('OLD', '2026-01-05', '15'), split('OLD', '2026-03-05T20:25:00.000Z')];
  const paid = date => lieu('OLD', date, '0.5');
  const out = exchange('OLD', 'NEW', MERGER, '1', '1');
  assert.deepEqual(states([...before, paid('2026-03-06T20:25:00.000Z'), ...out]), { NEW: 'complete', OLD: 'complete' });
  // Without the split, after a split of another listing, or on the exchange's own day, the cash may be the exchange's.
  const held = [buy('OLD', '2026-01-05', '1.5')];
  for (const events of [
    [...held, paid('2026-03-06T20:25:00.000Z'), ...out],
    [...held, paid('2026-03-06T20:25:00.000Z'), ...out, buy('OTH', '2026-01-05', '15'), split('OTH', '2026-03-05')],
    [...before, paid(MERGER), ...out],
    [...before, paid('2026-03-12T20:25:00.000Z'), ...out],
    // Cash before the split, and a split too long before its cash.
    [
      buy('OLD', '2026-01-05', '15.5'),
      paid('2026-03-05T20:25:00.000Z'),
      split('OLD', '2026-03-08T20:25:00.000Z'),
      ...out,
    ],
    [
      buy('OLD', '2026-01-05', '15'),
      split('OLD', '2026-02-20T20:25:00.000Z'),
      paid('2026-03-06T20:25:00.000Z'),
      ...out,
    ],
  ]) {
    const result = states(events);
    assert.notEqual(result.OLD, 'complete');
    assert.notEqual(result.NEW, 'complete');
  }
});
