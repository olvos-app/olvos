// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Options and bonds from Interactive Brokers: an option counts in contracts (its quoted price times the multiplier),
// a bond in face value (quoted per hundred), each checked against the reported proceeds. Expiries, assignments and
// exercises close the option at nothing; a bond repaid at maturity is a sale. Synthetic Flex evidence, hand-worked.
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
const trade = ({
  id,
  category = 'OPT',
  symbol,
  when,
  side,
  effect,
  quantity,
  price,
  proceeds,
  fee = 0,
  notes = '',
  multiplier = 100,
}) =>
  `<Trade transactionID="${id}" conid="${symbol.length}${id.length}" assetCategory="${category}" symbol="${symbol}" currency="USD" dateTime="${when};100000" quantity="${side === 'BUY' ? quantity : -quantity}" tradePrice="${price}" proceeds="${proceeds}" ibCommission="${-fee}" buySell="${side}" openCloseIndicator="${effect}" multiplier="${multiplier}" notes="${notes}" levelOfDetail="EXECUTION" />`;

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
const lots = events => new Map(buildLots(events, { currency: 'USD', method: 'fifo' }).map(h => [h.symbol, h]));
const CALL = 'XYZ 260320C00050000';
const PUT = 'XYZ 260320P00050000';

test('a bought call: contracts at price times multiplier, one sold, one left to expire at nothing', async () => {
  const events = await read(
    statement({
      trades: [
        trade({
          id: 'o1',
          symbol: CALL,
          when: '20260105',
          side: 'BUY',
          effect: 'O',
          quantity: 2,
          price: '1.5',
          proceeds: '-300',
          fee: 2,
        }),
        trade({
          id: 'o2',
          symbol: CALL,
          when: '20260210',
          side: 'SELL',
          effect: 'C',
          quantity: 1,
          price: '2.1',
          proceeds: '210',
        }),
        trade({
          id: 'o3',
          symbol: CALL,
          when: '20260320',
          side: 'SELL',
          effect: 'C',
          quantity: 1,
          price: '0',
          proceeds: '0',
          notes: 'Ep',
        }),
      ].join(''),
    }),
  );
  const call = lots(events).get(CALL);
  assert.equal(call.status, 'complete', call.reason);
  assert.equal(call.quantity, '0');
  // 2 contracts for 300 plus 2 in fees: 151 each.
  assert.deepEqual(
    call.disposals.map(d => [d.proceeds, d.costBasis, d.realisedGain, d.optionEvent ?? null]),
    [
      ['210.00', '151.00', '59.00', null],
      ['0.00', '151.00', '-151.00', 'expiry'],
    ],
  );
});

test('a written put assigned: the premium is a gain on the option, and the shares are bought at the strike', async () => {
  const events = await read(
    statement({
      trades: [
        trade({
          id: 'p1',
          symbol: PUT,
          when: '20260105',
          side: 'SELL',
          effect: 'O',
          quantity: 1,
          price: '3',
          proceeds: '300',
        }),
        trade({
          id: 'p2',
          symbol: PUT,
          when: '20260320',
          side: 'BUY',
          effect: 'C',
          quantity: 1,
          price: '0',
          proceeds: '0',
          notes: 'A;C',
        }),
        trade({
          id: 'p3',
          category: 'STK',
          symbol: 'XYZ',
          when: '20260320',
          side: 'BUY',
          effect: 'O',
          quantity: 100,
          price: '50',
          proceeds: '-5000',
          notes: 'A',
          multiplier: 1,
        }),
      ].join(''),
    }),
  );
  const holdings = lots(events);
  const put = holdings.get(PUT);
  assert.equal(put.status, 'complete', put.reason);
  assert.equal(put.disposals[0].realisedGain, '300.00');
  assert.equal(put.disposals[0].optionEvent, 'assignment');
  const shares = holdings.get('XYZ');
  assert.equal(shares.status, 'complete', shares.reason);
  assert.equal(shares.cost, '5000.00');
  // The tax report says how the option closed, for countries that move its premium to the shares.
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
  const row = report.disposals.find(r => r.symbol === PUT);
  assert.equal(row.optionEvent, 'assignment');
  assert.match(taxCsv(report), /Option assigned/);
  // Countries differ on where an assigned option's premium belongs, so it is listed but not in the totals, which
  // say what they are missing.
  assert.equal(report.total.net, null);
  assert.equal(report.total.known.net, '0.00');
  assert.ok(report.unknowns.some(u => u.symbol === PUT && /exercised or assigned/.test(u.reason)));
});

test('a bond in face value: bought below par, half sold, the rest repaid at maturity', async () => {
  const bond = (id, when, side, quantity, price, proceeds) =>
    trade({
      id,
      category: 'BOND',
      symbol: 'XYZ 4 03/20/27',
      when,
      side,
      effect: side === 'BUY' ? 'O' : 'C',
      quantity,
      price,
      proceeds,
      multiplier: 1,
    });
  const events = await read(
    statement({
      trades: [
        bond('b1', '20260105', 'BUY', 10000, '98.5', '-9850'),
        bond('b2', '20260601', 'SELL', 5000, '99', '4950'),
      ].join(''),
      actions:
        '<CorporateAction transactionID="m1" conid="77" assetCategory="BOND" symbol="XYZ 4 03/20/27" currency="USD" type="BM" dateTime="20260920;000000" quantity="-5000" proceeds="5000" actionDescription="XYZ 4 03/20/27 MATURED" />',
    }),
  );
  const held = lots(events).get('XYZ 4 03/20/27');
  assert.equal(held.status, 'complete', held.reason);
  assert.equal(held.quantity, '0');
  assert.deepEqual(
    held.disposals.map(d => [d.proceeds, d.costBasis, d.realisedGain]),
    [
      ['4950.00', '4925.00', '25.00'],
      ['5000.00', '4925.00', '75.00'],
    ],
  );
  assert.equal(held.corporateActions[0].label, 'Matured');
});

test('a contract whose size does not match its proceeds, or a future, stays unknown', async () => {
  const events = await read(
    statement({
      trades: [
        trade({
          id: 'w1',
          symbol: CALL,
          when: '20260105',
          side: 'BUY',
          effect: 'O',
          quantity: 1,
          price: '1.5',
          proceeds: '-15',
        }),
        trade({
          id: 'f1',
          category: 'FUT',
          symbol: 'XYZF',
          when: '20260105',
          side: 'BUY',
          effect: 'O',
          quantity: 1,
          price: '100',
          proceeds: '0',
          multiplier: 50,
        }),
      ].join(''),
    }),
  );
  const holdings = lots(events);
  assert.equal(holdings.get(CALL).status, 'unknown');
  assert.equal(holdings.get('XYZF').status, 'unknown');
});

test('an option saved as unknown may be read again in contracts; one already read is never changed', () => {
  const saved = {
    externalId: 'execution:o1',
    kind: 'TradeOpen',
    date: '2026-01-05T10:00:00.000Z',
    symbol: CALL,
    currency: 'USD',
    amount: '-300.00',
    quantity: '2',
    price: '1.5',
    fees: '2.00',
    corporateAction: { type: 'unknown', reason: 'Only stock executions have supported lot evidence.' },
  };
  const { corporateAction: _unread, ...read } = { ...saved, price: '150' };
  assert.equal(recordsAgree('activity', saved, read), true);
  assert.equal(recordsAgree('activity', read, { ...read, price: '151' }), false);
  assert.equal(recordsAgree('activity', saved, { ...read, amount: '-301.00' }), false);
});

test('a written call assigned through the code field, and a share price kept as written', async () => {
  const events = await read(
    statement({
      trades: [
        trade({
          id: 'k1',
          symbol: CALL,
          when: '20260105',
          side: 'SELL',
          effect: 'O',
          quantity: 1,
          price: '2.5',
          proceeds: '250',
        }),
        trade({
          id: 'k2',
          symbol: CALL,
          when: '20260320',
          side: 'BUY',
          effect: 'C',
          quantity: 1,
          price: '0',
          proceeds: '0',
        }).replace('notes=""', 'notes="" code="A"'),
        trade({
          id: 'k3',
          category: 'STK',
          symbol: 'XYZ',
          when: '20260105',
          side: 'BUY',
          effect: 'O',
          quantity: 100,
          price: '25.10',
          proceeds: '-2510',
          multiplier: 1,
        }),
      ].join(''),
    }),
  );
  const call = lots(events).get(CALL);
  assert.equal(call.status, 'complete', call.reason);
  assert.equal(call.disposals[0].realisedGain, '250.00');
  assert.equal(call.disposals[0].optionEvent, 'assignment');
  // The share's price is as the statement wrote it.
  assert.equal(events.find(e => e.symbol === 'XYZ').price, '25.10');
});

test('a bond maturity saved as unknown is read again as the sale it is', () => {
  const saved = {
    externalId: 'corporate-action:m1',
    kind: 'Adjustment',
    date: '2026-09-20T00:00:00.000Z',
    symbol: 'XYZ 4 03/20/27',
    currency: 'USD',
    amount: '5000.00',
    quantity: '5000',
    corporateAction: { type: 'unknown', reason: 'Unsupported IBKR corporate action BM.' },
  };
  const read = { ...saved, kind: 'TradeClose', fees: '0', corporateAction: { type: 'maturity' } };
  assert.equal(recordsAgree('activity', saved, read), true);
  // Once read, it never changes kind again.
  assert.equal(recordsAgree('activity', read, { ...read, kind: 'Adjustment' }), false);
});
