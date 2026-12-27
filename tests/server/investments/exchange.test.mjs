// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Mergers and symbol changes: lots move to the new listing with their cost and acquisition dates, scaled by the
// reported quantities; cash alone is a sale; anything else stays unknown. Synthetic Flex evidence, hand-worked figures.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import ibkr from '../../../server/connectors/ibkr/index.mjs';
import { validateSnapshot } from '../../../server/connectors/schema.mjs';
import { taxCsv } from '../../../server/storage/export.mjs';
import { recordsAgree, validateRecord } from '../../../server/storage/history.mjs';
import { buildLots } from '../../../shared/investments/lots.mjs';
import { taxReport } from '../../../shared/investments/tax.mjs';

const statement = ({ trades = '', actions = '' }) =>
  `<FlexQueryResponse><FlexStatements><FlexStatement accountId="SYNTHETIC" fromDate="20260101" toDate="20261001">
  <AccountInformation currency="USD" />
  <EquitySummaryInBase><EquitySummaryByReportDateInBase reportDate="20261001" total="1000" /></EquitySummaryInBase>
  <Trades>${trades}</Trades>
  <CorporateActions>${actions}</CorporateActions>
</FlexStatement></FlexStatements></FlexQueryResponse>`;
const trade = (id, conid, symbol, when, side, quantity, price) =>
  `<Trade transactionID="${id}" conid="${conid}" symbol="${symbol}" currency="USD" dateTime="${when};100000" quantity="${side === 'BUY' ? quantity : -quantity}" tradePrice="${price}" proceeds="${side === 'BUY' ? -quantity * price : quantity * price}" ibCommission="0" buySell="${side}" openCloseIndicator="${side === 'BUY' ? 'O' : 'C'}" levelOfDetail="EXECUTION" />`;
const leg = (id, action, conid, symbol, type, quantity, proceeds = 0, when = '20260301') =>
  `<CorporateAction transactionID="${id}" actionID="${action}" conid="${conid}" symbol="${symbol}" currency="USD" assetCategory="STK" type="${type}" dateTime="${when};000000" quantity="${quantity}" proceeds="${proceeds}" actionDescription="${symbol} MERGED" />`;

async function read(source) {
  const context = {
    credentials: { token: '12345678901234567890', queryId: '12345' }, // secret-scan: allow (synthetic IBKR token: digits only)
    now: () => new Date('2026-10-01T12:00:00Z'),
    flexDelayMs: 0,
    fetch: async url =>
      new Response(
        String(url).includes('/SendRequest')
          ? '<FlexStatementResponse><Status>Success</Status><ReferenceCode>synthetic</ReferenceCode></FlexStatementResponse>'
          : source,
      ),
  };
  validateSnapshot(await ibkr.read(context));
  const details = await ibkr.details(context);
  for (const event of details.activities) validateRecord('activity', event);
  return details.activities;
}
const lots = (events, method = 'fifo') =>
  new Map(buildLots(events, { currency: 'USD', method }).map(holding => [holding.symbol, holding]));

test('a merger paid in shares moves the lots: same cost and dates, two old for one new, no sale', async () => {
  const events = await read(
    statement({
      trades: [
        trade('b1', 301, 'OLDCO', '20260105', 'BUY', 10, 50),
        trade('b2', 302, 'NEWCO', '20260201', 'BUY', 1, 120),
        trade('s1', 302, 'NEWCO', '20260401', 'SELL', 3, 130),
      ].join(''),
      actions: [leg('m-out', 'merge-1', 301, 'OLDCO', 'TC', -10), leg('m-in', 'merge-1', 302, 'NEWCO', 'TC', 5)].join(
        '',
      ),
    }),
  );
  const holdings = lots(events);
  const old = holdings.get('OLDCO');
  assert.equal(old.status, 'complete');
  assert.equal(old.quantity, '0');
  assert.equal(old.disposals.length, 0, 'not a sale');
  assert.equal(old.corporateActions[0].label, 'Exchanged for NEWCO');
  const next = holdings.get('NEWCO');
  assert.equal(next.status, 'complete', next.reason);
  // 5 from the merger (500 cost, bought 5 Jan) plus 1 bought 1 Feb (120); 3 sold 1 Apr, oldest first.
  assert.equal(next.quantity, '3');
  assert.equal(next.disposals[0].costBasis, '300.00');
  assert.equal(next.disposals[0].proceeds, '390.00');
  assert.equal(next.disposals[0].lots[0].date.slice(0, 10), '2026-01-05');
  assert.equal(next.disposals[0].lots[0].holdingPeriodDays, 86);
  assert.equal(next.cost, '320.00');
  assert.deepEqual(
    next.openLots.map(lot => [lot.date.slice(0, 10), lot.quantity, lot.cost]),
    [
      ['2026-01-05', '2', '200.00'],
      ['2026-02-01', '1', '120.00'],
    ],
  );
  assert.equal(next.corporateActions[0].label, 'Exchanged from OLDCO');
  // Average cost pools them as any buy would: 6 shares for 620 in all, and 3 sold take half.
  const average = lots(events, 'average').get('NEWCO');
  assert.equal(average.disposals[0].costBasis, '310.00');
  assert.equal(average.cost, '310.00');
});

test('a merger paid in cash is a sale at the reported proceeds', async () => {
  const events = await read(
    statement({
      trades: [
        trade('c1', 401, 'CASHCO', '20260105', 'BUY', 4, 25),
        trade('x1', 402, 'MIXED', '20260105', 'BUY', 10, 10),
      ].join(''),
      actions: [
        leg('cash-out', 'cash-1', 401, 'CASHCO', 'TC', -4, 160),
        leg('mix-out', 'mix-1', 402, 'MIXED', 'TC', -10, 30),
        leg('mix-in', 'mix-1', 403, 'MIXEDNEW', 'TC', 5),
      ].join(''),
    }),
  );
  const holdings = lots(events);
  const cash = holdings.get('CASHCO');
  assert.equal(cash.status, 'complete', cash.reason);
  assert.equal(cash.quantity, '0');
  assert.equal(cash.disposals[0].proceeds, '160.00');
  assert.equal(cash.disposals[0].realisedGain, '60.00');
  assert.equal(cash.corporateActions[0].label, 'Cash merger');
});

test('a merger paying cash and shares moves the lots and names the cash; how the cost splits is left open', async () => {
  const events = await read(
    statement({
      trades: [
        trade('x1', 402, 'MIXED', '20260105', 'BUY', 10, 10),
        trade('x2', 403, 'MIXEDNEW', '20260201', 'BUY', 2, 30),
        trade('x3', 403, 'MIXEDNEW', '20260601', 'SELL', 6, 40),
      ].join(''),
      actions: [
        leg('mix-out', 'mix-1', 402, 'MIXED', 'TC', -10, 30),
        leg('mix-in', 'mix-1', 403, 'MIXEDNEW', 'TC', 5),
      ].join(''),
    }),
  );
  const pair = events.filter(event => event.corporateAction?.actionId === 'mix-1');
  assert.deepEqual(pair.map(event => [event.symbol, event.corporateAction.type, event.corporateAction.cash]).sort(), [
    ['MIXED', 'exchange', '30.00'],
    ['MIXEDNEW', 'exchangeIn', '30.00'],
  ]);
  assert.ok(pair.every(event => event.corporateAction.numerator === '5' && event.corporateAction.denominator === '10'));
  const holdings = lots(events);
  const old = holdings.get('MIXED');
  assert.equal(old.status, 'complete', old.reason);
  assert.equal(old.quantity, '0');
  assert.equal(old.disposals.length, 0, 'not a sale');
  assert.equal(old.corporateActions[0].cash, '30.00');
  assert.equal(old.corporateActions[0].label, 'Exchanged for MIXEDNEW, with 30.00 USD in cash');
  const next = holdings.get('MIXEDNEW');
  assert.equal(next.status, 'complete', next.reason);
  // 5 from the merger at the whole old cost (100, bought 5 Jan), 2 bought 1 Feb; 6 sold 1 Jun, oldest first.
  assert.equal(next.quantity, '1');
  const sale = next.disposals[0];
  assert.equal(sale.basisPending, true);
  assert.deepEqual(
    sale.lots.map(lot => [lot.date.slice(0, 10), lot.quantity, lot.costBasis, lot.basisPending ?? false]),
    [
      ['2026-01-05', '5', '100.00', true],
      ['2026-02-01', '1', '30.00', false],
    ],
  );
  // What is left was bought outright: no open question on it.
  assert.equal(next.basisPending, undefined);
  assert.deepEqual(
    next.openLots.map(lot => [lot.date.slice(0, 10), lot.quantity, lot.basisPending ?? false]),
    [['2026-02-01', '1', false]],
  );
  // Average cost pools everything: an open question in part of the pool is in all of it.
  const average = lots(
    events.filter(event => !(event.kind === 'TradeClose' && event.symbol === 'MIXEDNEW')),
    'average',
  ).get('MIXEDNEW');
  assert.equal(average.basisPending, true);
  assert.ok(average.openLots.every(lot => lot.basisPending));
  // A merger paid in shares alone carries no such question.
  const plain = lots(
    await read(
      statement({
        trades: trade('p1', 501, 'PLAIN', '20260105', 'BUY', 10, 10),
        actions: [leg('p-out', 'p-1', 501, 'PLAIN', 'TC', -10), leg('p-in', 'p-1', 502, 'PLAINNEW', 'TC', 5)].join(''),
      }),
    ),
  ).get('PLAINNEW');
  assert.equal(plain.basisPending, undefined);
  assert.ok(plain.openLots.every(lot => lot.basisPending === undefined));
  assert.equal(plain.corporateActions[0].cash, undefined);
});

test('a change of symbol keeps the lots one for one, and a chain follows through', () => {
  const buy = (symbol, date, quantity, price) => ({
    kind: 'TradeOpen',
    symbol,
    date,
    currency: 'USD',
    quantity,
    price,
    fees: '0',
    amount: '0',
  });
  const step = (from, to, actionId, out, received, date) => [
    {
      kind: 'Adjustment',
      symbol: from,
      date,
      currency: 'USD',
      quantity: out,
      amount: '0',
      corporateAction: { type: 'exchange', actionId, numerator: received, denominator: out, toSymbol: to },
    },
    {
      kind: 'Adjustment',
      symbol: to,
      date,
      currency: 'USD',
      quantity: received,
      amount: '0',
      corporateAction: { type: 'exchangeIn', actionId, numerator: received, denominator: out, fromSymbol: from },
    },
  ];
  const events = [
    buy('AAA', '2026-01-02', '6', '10'),
    // Listed out of order on purpose: the later step first.
    ...step('BBB', 'CCC', 'two', '6', '3', '2026-03-01'),
    ...step('AAA', 'BBB', 'one', '6', '6', '2026-02-01'),
  ];
  const holdings = lots(events);
  const last = holdings.get('CCC');
  assert.equal(last.status, 'complete', last.reason);
  assert.equal(last.quantity, '3');
  assert.equal(last.cost, '60.00');
  assert.equal(last.openLots[0].date, '2026-01-02');
  // Both steps on one day: B hands on what it was just given.
  const sameDay = lots([
    buy('AAA', '2026-01-02', '6', '10'),
    ...step('BBB', 'CCC', 'two', '6', '3', '2026-02-01'),
    ...step('AAA', 'BBB', 'one', '6', '6', '2026-02-01'),
  ]).get('CCC');
  assert.equal(sameDay.status, 'complete', sameDay.reason);
  assert.equal(sameDay.cost, '60.00');
  // A change of ISIN that keeps the symbol hands the lots on, then takes them back.
  const isin = lots([buy('AAA', '2026-01-02', '6', '10'), ...step('AAA', 'AAA', 'isin', '6', '6', '2026-02-01')]).get(
    'AAA',
  );
  assert.equal(isin.status, 'complete', isin.reason);
  assert.equal(isin.quantity, '6');
  // Without the first listing's lots, the new one is unknown rather than guessed.
  const orphan = lots(step('ZZZ', 'YYY', 'three', '2', '2', '2026-02-01')).get('YYY');
  assert.equal(orphan.status, 'unknown');
  assert.match(orphan.reason, /without the saved lots of ZZZ/);
  // A received quantity that disagrees with the ratio is refused.
  const wrong = lots([
    buy('AAA', '2026-01-02', '6', '10'),
    ...step('AAA', 'BBB', 'one', '6', '6', '2026-02-01').map(event =>
      event.symbol === 'BBB' ? { ...event, quantity: '7' } : event,
    ),
  ]).get('BBB');
  assert.equal(wrong.status, 'unknown');
});

test('a merger saved as unknown stays unknown on a later reading; a read one never changes', () => {
  const row = {
    externalId: 'corporate-action:m-out',
    date: '2026-03-01T00:00:00.000Z',
    kind: 'Adjustment',
    description: 'OLDCO MERGED',
    symbol: 'OLDCO',
    currency: 'USD',
    amount: '0',
    quantity: '10',
  };
  const before = { ...row, corporateAction: { type: 'unknown', reason: 'Unsupported IBKR corporate action TC.' } };
  const now = {
    ...row,
    corporateAction: { type: 'exchange', actionId: 'merge-1', numerator: '5', denominator: '10', toSymbol: 'NEWCO' },
  };
  assert.equal(recordsAgree('activity', before, now), false);
  assert.equal(recordsAgree('activity', now, before), false);
  assert.equal(
    recordsAgree('activity', now, { ...now, corporateAction: { ...now.corporateAction, numerator: '6' } }),
    false,
  );
  assert.equal(recordsAgree('activity', before, { ...now, quantity: '11' }), false, 'every other field still agrees');
  assert.equal(recordsAgree('activity', before, { ...now, currency: 'EUR' }), false);
});

test('shares with warrants, or with cash in lieu of a fraction, stay unknown rather than carry the wrong cost', async () => {
  const warrant = `<CorporateAction transactionID="w-in" actionID="merge-w" conid="503" symbol="WARCO" currency="USD" assetCategory="WAR" type="TC" dateTime="20260301;000000" quantity="50" proceeds="0" actionDescription="WARRANTS" />`;
  const fraction = `<CorporateAction transactionID="f-cash" conid="602" symbol="FRACNEW" currency="USD" assetCategory="STK" type="CA" dateTime="20260303;000000" quantity="-0.9" proceeds="27" actionDescription="CASH IN LIEU" />`;
  const events = await read(
    statement({
      trades: [
        trade('a1', 501, 'WITHWAR', '20260105', 'BUY', 100, 10),
        trade('a2', 601, 'FRAC', '20260105', 'BUY', 33, 10),
      ].join(''),
      actions: [
        leg('w-out', 'merge-w', 501, 'WITHWAR', 'TC', -100),
        leg('w-new', 'merge-w', 502, 'WITHWARNEW', 'TC', 100),
        warrant,
        leg('f-out', 'merge-f', 601, 'FRAC', 'TC', -33),
        leg('f-in', 'merge-f', 602, 'FRACNEW', 'TC', 9),
        fraction,
      ].join(''),
    }),
  );
  const holdings = lots(events);
  for (const symbol of ['WITHWAR', 'WITHWARNEW', 'FRAC', 'FRACNEW']) {
    assert.equal(holdings.get(symbol).status, 'unknown', symbol);
  }
  assert.match(holdings.get('FRAC').reason, /cash in lieu/);
});

test('lots that leave and arrive nowhere make the old listing unknown; uneven lots still add up exactly', () => {
  const buy = (symbol, date, quantity, price, externalId) => ({
    kind: 'TradeOpen',
    symbol,
    date,
    currency: 'USD',
    quantity,
    price,
    fees: '0',
    amount: '0',
    ...(externalId ? { externalId } : {}),
  });
  const out = (from, to, quantity, received) => ({
    kind: 'Adjustment',
    symbol: from,
    date: '2026-03-01',
    currency: 'USD',
    quantity,
    amount: '0',
    corporateAction: { type: 'exchange', actionId: 'x', numerator: received, denominator: quantity, toSymbol: to },
  });
  const into = (from, to, quantity, received) => ({
    ...out(from, to, quantity, received),
    symbol: to,
    quantity: received,
    corporateAction: {
      type: 'exchangeIn',
      actionId: 'x',
      numerator: received,
      denominator: quantity,
      fromSymbol: from,
    },
  });
  const gone = lots([buy('AAA', '2026-01-02', '6', '10'), out('AAA', 'BBB', '6', '6')]).get('AAA');
  assert.equal(gone.status, 'unknown');
  assert.match(gone.reason, /not received/);
  // 10 and 23 shares at one for three: 11 in all, though 10 doesn't divide by three.
  const uneven = lots([
    buy('AAA', '2026-01-02', '10', '3'),
    buy('AAA', '2026-01-03', '23', '3'),
    out('AAA', 'BBB', '33', '11'),
    into('AAA', 'BBB', '33', '11'),
  ]).get('BBB');
  assert.equal(uneven.status, 'complete', uneven.reason);
  assert.equal(uneven.quantity, '11');
  assert.equal(uneven.cost, '99.00');
  // Lots without a broker reference keep distinct ids beside the new listing's own.
  const ids = lots([
    buy('AAA', '2026-01-02', '6', '10'),
    buy('BBB', '2026-01-05', '1', '10'),
    out('AAA', 'BBB', '6', '6'),
    into('AAA', 'BBB', '6', '6'),
  ])
    .get('BBB')
    .openLots.map(lot => lot.id);
  assert.equal(new Set(ids).size, ids.length, ids.join());
});

test('a share delisted worthless is gone for nothing: a loss of its whole cost', async () => {
  const events = await read(
    statement({
      trades: trade('w1', 501, 'GONE', '20260105', 'BUY', 20, 5),
      actions:
        '<CorporateAction transactionID="dw1" conid="501" symbol="GONE" currency="USD" assetCategory="STK" type="DW" dateTime="20260601;000000" quantity="-20" proceeds="0" actionDescription="GONE DELISTED WORTHLESS" />',
    }),
  );
  const gone = lots(events).get('GONE');
  assert.equal(gone.status, 'complete', gone.reason);
  assert.equal(gone.quantity, '0');
  assert.deepEqual(
    gone.disposals.map(d => [d.proceeds, d.costBasis, d.realisedGain]),
    [['0.00', '100.00', '-100.00']],
  );
  assert.equal(gone.corporateActions[0].label, 'Delisted, worth nothing');
  // Anything paid out is not worthless: unknown rather than guessed.
  const paid = await read(
    statement({
      trades: trade('w1', 501, 'GONE', '20260105', 'BUY', 20, 5),
      actions:
        '<CorporateAction transactionID="dw1" conid="501" symbol="GONE" currency="USD" assetCategory="STK" type="DW" dateTime="20260601;000000" quantity="-20" proceeds="3" actionDescription="GONE DELISTED" />',
    }),
  );
  assert.equal(lots(paid).get('GONE').status, 'unknown');
  const garbled = await read(
    statement({
      trades: trade('w1', 501, 'GONE', '20260105', 'BUY', 20, 5),
      actions:
        '<CorporateAction transactionID="dw1" conid="501" symbol="GONE" currency="USD" assetCategory="STK" type="DW" dateTime="20260601;000000" quantity="-20" proceeds="n/a" actionDescription="GONE DELISTED" />',
    }),
  );
  assert.equal(lots(garbled).get('GONE').status, 'unknown');
});

test('in the tax report, merger shares paid with cash are listed but not counted; outright ones in the sale are', async () => {
  const events = await read(
    statement({
      trades: [
        trade('t1', 602, 'TAXOLD', '20260105', 'BUY', 10, 10),
        trade('t2', 603, 'TAXNEW', '20260201', 'BUY', 1, 30),
        trade('t3', 603, 'TAXNEW', '20260601', 'SELL', 6, 40),
      ].join(''),
      actions: [leg('t-out', 'tax-1', 602, 'TAXOLD', 'TC', -10, 30), leg('t-in', 'tax-1', 603, 'TAXNEW', 'TC', 5)].join(
        '',
      ),
    }),
  );
  const report = taxReport(
    [
      {
        account: { id: 'broker', name: 'Broker', currency: 'USD', kind: 'Investments', costBasisMethod: 'fifo' },
        activities: events,
        coverage: { activityFrom: '2020-01-01', activityTo: '2028-12-31' },
      },
    ],
    { year: 2026, currency: 'USD', now: '2026-12-31' },
  );
  const rows = report.disposals.filter(r => r.symbol === 'TAXNEW');
  assert.deepEqual(
    rows.map(r => [r.acquired, r.costBasis, r.proceeds, r.basisPending ?? false]),
    [
      ['2026-01-05', '100.00', '200.00', true],
      ['2026-02-01', '30.00', '40.00', false],
    ],
  );
  // The merger's part is out of the totals, which say they are incomplete; the share bought outright counts.
  assert.equal(report.total.net, null);
  assert.equal(report.total.known.net, '10.00');
  assert.ok(report.unknowns.some(u => u.symbol === 'TAXNEW' && /merger that also paid cash/.test(u.reason)));
  assert.ok(
    report.unknowns.some(
      u =>
        u.symbol === 'TAXOLD' &&
        u.date === '2026-03-01' &&
        /paid 30\.00 USD in cash alongside new shares/.test(u.reason),
    ),
  );
  const csv = taxCsv(report).split('\n');
  assert.equal(csv.filter(line => /Merger with cash: basis depends on your country/.test(line)).length, 1);
  assert.match(
    csv.find(line => line.includes('2026-01-05')),
    /Merger with cash/,
  );
});

test('cash only on the old shares, in one currency: anything else stays unknown, and the import goes on', async () => {
  const holdingOf = async (symbol, actions, trades) => lots(await read(statement({ trades, actions }))).get(symbol);
  // Cash reported on the new shares' leg.
  const onNew = await holdingOf(
    'ODD',
    [leg('o-out', 'odd-1', 701, 'ODD', 'TC', -10), leg('o-in', 'odd-1', 702, 'ODDNEW', 'TC', 5, 30)].join(''),
    trade('o1', 701, 'ODD', '20260105', 'BUY', 10, 10),
  );
  assert.equal(onNew.status, 'unknown');
  // Cash in on one leg and out on the other, netting to nothing: not an exchange of shares alone.
  const netted = await holdingOf(
    'ODD',
    [leg('n-out', 'odd-2', 701, 'ODD', 'TC', -10, 30), leg('n-in', 'odd-2', 702, 'ODDNEW', 'TC', 5, -30)].join(''),
    trade('n1', 701, 'ODD', '20260105', 'BUY', 10, 10),
  );
  assert.equal(netted.status, 'unknown');
  // A leg in another currency: never summed with the other, never a failed import.
  const yen =
    '<CorporateAction transactionID="y-in" actionID="yen-1" conid="802" symbol="YENNEW" currency="JPY" assetCategory="STK" type="TC" dateTime="20260301;000000" quantity="5" proceeds="1000" actionDescription="YEN MERGED" />';
  const mixed = await holdingOf(
    'YEN',
    leg('y-out', 'yen-1', 801, 'YEN', 'TC', -10, 30) + yen,
    trade('y1', 801, 'YEN', '20260105', 'BUY', 10, 10),
  );
  assert.equal(mixed.status, 'unknown');
});

test('a leg saved as unknown never becomes a merger, whatever its amounts; a read row keeps its amount', async () => {
  const events = await read(
    statement({
      trades: trade('u1', 902, 'UPOLD', '20260105', 'BUY', 10, 10),
      actions: [leg('u-out', 'up-1', 902, 'UPOLD', 'TC', -10, 30), leg('u-in', 'up-1', 903, 'UPNEW', 'TC', 5)].join(''),
    }),
  );
  const legs = events.filter(event => event.corporateAction?.actionId === 'up-1');
  assert.equal(legs.length, 2);
  for (const read of legs) {
    for (const amount of ['0', '0.00', '30.00', read.amount]) {
      const saved = { ...read, amount, corporateAction: { type: 'unknown', reason: 'Refused on evidence.' } };
      for (const type of ['exchange', 'exchangeIn', 'cashMerger']) {
        const now = { ...read, corporateAction: { ...read.corporateAction, type } };
        assert.equal(recordsAgree('activity', saved, now), false, `${type} ${amount}`);
      }
      // The same unknown reading again is no conflict.
      assert.equal(recordsAgree('activity', saved, { ...saved }), true);
    }
    assert.equal(recordsAgree('activity', read, structuredClone(read)), true, 'a saved exchange agrees with itself');
    assert.equal(recordsAgree('activity', read, { ...read, amount: '1.00' }), false);
  }
  const buy = events.find(event => event.kind === 'TradeOpen');
  assert.equal(recordsAgree('activity', buy, { ...buy, amount: '-1.00' }), false);
  assert.equal(lots(events).get('UPNEW').status, 'complete');
});

test('legs that disagree on the cash or the ratio leave the new listing unknown', async () => {
  const events = await read(
    statement({
      trades: trade('d1', 911, 'DISOLD', '20260105', 'BUY', 10, 10),
      actions: [leg('d-out', 'dis', 911, 'DISOLD', 'TC', -10, 30), leg('d-in', 'dis', 912, 'DISNEW', 'TC', 5)].join(''),
    }),
  );
  assert.equal(lots(events).get('DISNEW').status, 'complete');
  for (const [symbol, change] of [
    ['DISOLD', { cash: undefined }],
    ['DISNEW', { cash: undefined }],
    ['DISNEW', { cash: '31.00' }],
    ['DISNEW', { numerator: '10' }],
    ['DISNEW', { denominator: '20' }],
  ]) {
    const changed = events.map(event =>
      event.symbol === symbol && event.corporateAction
        ? { ...event, corporateAction: { ...event.corporateAction, ...change } }
        : event,
    );
    for (const listing of ['DISOLD', 'DISNEW']) {
      assert.equal(lots(changed).get(listing).status, 'unknown', JSON.stringify([listing, symbol, change]));
    }
  }
});

test('a payment not reported, reported twice differently, too small to keep, or on another day is never zero', async () => {
  const buy = trade('p1', 921, 'PAYOLD', '20260105', 'BUY', 10, 10);
  const out = leg('p-out', 'pay', 921, 'PAYOLD', 'TC', -10, 0);
  const into = leg('p-in', 'pay', 922, 'PAYNEW', 'TC', 5, 0);
  const status = async actions => lots(await read(statement({ trades: buy, actions }))).get('PAYNEW')?.status;
  assert.equal(await status(out + into), 'complete');
  // `amount` may be blank, or repeat the payment with the other sign.
  assert.equal(await status(out.replace('proceeds="0"', 'proceeds="0" amount=""') + into), 'complete');
  assert.equal(await status(out.replace('proceeds="0"', 'proceeds="30" amount="-30"') + into), 'complete');
  for (const [name, actions] of [
    ['none reported', (out + into).replaceAll('proceeds="0"', '')],
    ['two that differ', out.replace('proceeds="0"', 'proceeds="0" amount="30"') + into],
    ['two payments that differ', out.replace('proceeds="0"', 'proceeds="30" amount="50"') + into],
    ['one of two unreadable', out.replace('proceeds="0"', 'proceeds="0" amount="n/a"') + into],
    ['amount alone', out.replace('proceeds="0"', 'amount="-30"') + into],
    ['differing on the new shares', out + into.replace('proceeds="0"', 'proceeds="0" amount="10"')],
    ['too small', out.replace('proceeds="0"', 'proceeds="0.004"') + into],
    ['cash a day later', out + into + leg('p-cash', 'pay', 921, 'PAYOLD', 'TC', 0, 30, '20260302')],
  ]) {
    assert.notEqual(await status(actions), 'complete', name);
  }
});

test('except first in, first out, a sale beside merger lots shares their open cost whole', async () => {
  const events = await read(
    statement({
      trades: [
        trade('m1', 931, 'MIXOLD', '20250105', 'BUY', 10, 10),
        trade('m2', 932, 'MIXNEW', '20250201', 'BUY', 5, 25),
        trade('m3', 932, 'MIXNEW', '20260601', 'SELL', 3, 40),
      ].join(''),
      actions: [
        leg('mx-out', 'mix', 931, 'MIXOLD', 'TC', -10, 30, '20250301'),
        leg('mx-in', 'mix', 932, 'MIXNEW', 'TC', 5, 0, '20250301'),
      ].join(''),
    }),
  );
  for (const method of ['lifo', 'hifo', 'average']) {
    const [sale] = lots(events, method).get('MIXNEW').disposals;
    assert.ok(sale.basisPending, method);
    assert.ok(
      sale.lots.every(lot => lot.basisPending),
      method,
    );
    const report = taxReport(
      [
        {
          account: { id: 'b', name: 'B', currency: 'USD', kind: 'Investments', costBasisMethod: method },
          activities: events,
          coverage: { activityFrom: '2020-01-01', activityTo: '2028-12-31' },
        },
      ],
      { year: 2026, currency: 'USD', now: '2026-12-31' },
    );
    assert.equal(report.total.net, null, method);
    assert.equal(report.total.known.net, '0.00', method);
  }
});

test('a cash merger is read with its payment repeated in the other sign, and refused beside another row of it', async () => {
  const buy = trade('c1', 941, 'CASHOLD', '20260105', 'BUY', 10, 10);
  const out = leg('c-out', 'cash', 941, 'CASHOLD', 'TC', -10, 300).replace('proceeds', 'amount="-300" proceeds');
  const sold = lots(await read(statement({ trades: buy, actions: out }))).get('CASHOLD');
  assert.equal(sold.status, 'complete', sold.reason);
  assert.equal(sold.disposals[0].proceeds, '300.00');
  const more = out + leg('c-more', 'cash', 941, 'CASHOLD', 'TC', 0, 5, '20260302');
  assert.equal(lots(await read(statement({ trades: buy, actions: more }))).get('CASHOLD').status, 'unknown');
});

test('a partial sale beside merger lots leaves the question on what remains, until nothing does', () => {
  const trades = (kind, date, quantity, price) => ({
    kind,
    symbol: 'RESTNEW',
    date,
    currency: 'USD',
    quantity,
    price,
    fees: '0',
    amount: '0',
  });
  const merger = (type, symbol, quantity, other) => ({
    kind: 'Adjustment',
    symbol,
    date: '2025-03-01',
    currency: 'USD',
    quantity,
    amount: '0',
    corporateAction: { type, actionId: 'r', numerator: '5', denominator: '10', cash: '30.00', ...other },
  });
  const events = outright => [
    { ...trades('TradeOpen', '2025-01-05', '10', '10'), symbol: 'RESTOLD' },
    trades('TradeOpen', outright, '5', '19'),
    merger('exchange', 'RESTOLD', '10', { toSymbol: 'RESTNEW' }),
    merger('exchangeIn', 'RESTNEW', '5', { fromSymbol: 'RESTOLD' }),
    trades('TradeClose', '2026-06-01', '5', '40'),
    trades('TradeClose', '2027-06-01', '5', '40'),
    trades('TradeOpen', '2028-01-01', '1', '10'),
    trades('TradeClose', '2028-02-01', '1', '12'),
  ];
  for (const [method, outright] of [
    ['hifo', '2025-02-01'],
    ['lifo', '2024-02-01'],
    ['lifo', '2025-02-01'],
    ['average', '2025-02-01'],
  ]) {
    const holding = lots(events(outright), method).get('RESTNEW');
    assert.equal(holding.status, 'complete', holding.reason);
    assert.deepEqual(
      holding.disposals.map(sale => sale.basisPending ?? false),
      [true, true, false],
      `${method} ${outright}`,
    );
  }
});

test('cash in lieu arriving in a later statement makes the exchanged listing unknown', async () => {
  const events = await read(
    statement({
      trades: trade('l1', 951, 'LATEOLD', '20260105', 'BUY', 33, 10),
      actions: [leg('l-out', 'late', 951, 'LATEOLD', 'TC', -33), leg('l-in', 'late', 952, 'LATENEW', 'TC', 9)].join(''),
    }),
  );
  const lieu = {
    kind: 'TradeClose',
    symbol: 'LATENEW',
    date: '2026-03-03T00:00:00.000Z',
    currency: 'USD',
    quantity: '0.9',
    price: '30',
    fees: '0',
    amount: '27.00',
    corporateAction: { type: 'cashInLieu' },
  };
  const late = lots([...events, lieu]).get('LATENEW');
  assert.equal(late.status, 'unknown');
  assert.match(late.reason, /cash in lieu/);
  // A received quantity the lots can't make up leaves both listings unknown, not just the new one.
  const short = events.map(event => (event.symbol === 'LATENEW' ? { ...event, quantity: '8' } : event));
  for (const symbol of ['LATEOLD', 'LATENEW']) assert.equal(lots(short).get(symbol).status, 'unknown', symbol);
});
