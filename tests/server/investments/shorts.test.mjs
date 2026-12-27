// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Short sales: counted only where the broker says whether a trade opened or closed the position. What the sale brought
// in is its basis; buying back is the cost. Synthetic Flex evidence and hand-worked figures.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import ibkr from '../../../server/connectors/ibkr/index.mjs';
import { validateSnapshot } from '../../../server/connectors/schema.mjs';
import { validateRecord } from '../../../server/storage/history.mjs';
import { buildLots } from '../../../shared/investments/lots.mjs';
import { taxReport } from '../../../shared/investments/tax.mjs';

const execution = (id, symbol, when, side, effect, quantity, price, fee = 1) =>
  `<Trade transactionID="${id}" conid="701" symbol="${symbol}" currency="USD" dateTime="${when};100000" quantity="${side === 'BUY' ? quantity : -quantity}" tradePrice="${price}" proceeds="${side === 'BUY' ? -quantity * price : quantity * price}" ibCommission="-${fee}" buySell="${side}" openCloseIndicator="${effect}" levelOfDetail="EXECUTION" />`;
const statement = trades =>
  `<FlexQueryResponse><FlexStatements><FlexStatement accountId="SYNTHETIC" fromDate="20260101" toDate="20261001">
  <AccountInformation currency="USD" />
  <EquitySummaryInBase><EquitySummaryByReportDateInBase reportDate="20261001" total="1000" /></EquitySummaryInBase>
  <Trades>${trades.join('')}</Trades>
</FlexStatement></FlexStatements></FlexQueryResponse>`;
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
const holding = (events, method = 'fifo') => buildLots(events, { currency: 'USD', method })[0];

test('a short sale and a partial buy-back: proceeds against cost, the rest still short', async () => {
  const events = await read(
    statement([
      execution('s1', 'SHORTY', '20260105', 'SELL', 'O', 10, 50),
      execution('c1', 'SHORTY', '20260301', 'BUY', 'C', 4, 40),
    ]),
  );
  assert.deepEqual(
    events.map(event => [event.direction, event.positionEffect]),
    [
      ['Short', 'open'],
      ['Short', 'close'],
    ],
  );
  const result = holding(events);
  assert.equal(result.status, 'complete', result.reason);
  // 499 in (500 less 1 fee); 4 of 10 bought back for 161 (160 plus 1) against 199.60 of it.
  const [sale] = result.disposals;
  assert.equal(sale.proceeds, '199.60');
  assert.equal(sale.costBasis, '161.00');
  assert.equal(sale.realisedGain, '38.60');
  assert.equal(sale.holdingPeriodDays, 55);
  assert.equal(sale.short, true);
  assert.equal(result.quantity, '-6');
  assert.equal(result.cost, '-299.40');
  assert.deepEqual(
    result.openLots.map(lot => [lot.quantity, lot.cost, lot.unitCost, lot.short]),
    [['-6', '-299.40', '49.9', true]],
  );
});

test('LIFO takes the newest short sale first; average pools them; highest cost has no meaning here', async () => {
  const events = await read(
    statement([
      execution('s1', 'SHORTY', '20260105', 'SELL', 'O', 5, 50, 0),
      execution('s2', 'SHORTY', '20260110', 'SELL', 'O', 5, 60, 0),
      execution('c1', 'SHORTY', '20260301', 'BUY', 'C', 5, 40, 0),
    ]),
  );
  assert.equal(holding(events, 'fifo').disposals[0].realisedGain, '50.00');
  assert.equal(holding(events, 'lifo').disposals[0].realisedGain, '100.00');
  assert.equal(holding(events, 'average').disposals[0].realisedGain, '75.00');
  assert.equal(holding(events, 'average').cost, '-275.00');
  assert.equal(holding(events, 'hifo').status, 'unknown');
});

test('without the broker saying open or close, or long and short at once, a short stays unknown', async () => {
  const unsaid = await read(statement([execution('s1', 'SHORTY', '20260105', 'SELL', '', 10, 50)]));
  assert.equal(holding(unsaid).status, 'unknown');
  const both = await read(
    statement([
      execution('b1', 'SHORTY', '20260102', 'BUY', 'O', 10, 50),
      execution('s1', 'SHORTY', '20260105', 'SELL', 'O', 10, 50),
    ]),
  );
  assert.equal(holding(both).status, 'unknown');
  assert.match(holding(both).reason, /long and short/);
  const tooMuch = await read(
    statement([
      execution('s1', 'SHORTY', '20260105', 'SELL', 'O', 2, 50),
      execution('c1', 'SHORTY', '20260301', 'BUY', 'C', 3, 40),
    ]),
  );
  assert.match(holding(tooMuch).reason, /missing opening short sale/);
  // A short CFD (another broker's sell without open or close) stays unknown.
  const cfd = holding([
    {
      kind: 'TradeOpen',
      symbol: 'CFD',
      date: '2026-01-02',
      currency: 'USD',
      quantity: '1',
      price: '10',
      fees: '0',
      amount: '0',
      direction: 'Short',
    },
  ]);
  assert.equal(cfd.status, 'unknown');
});

test('the tax report takes each short sale’s own proceeds, at its own date, and sorts it as neither short- nor long-term', () => {
  const short = (date, quantity, price, positionEffect, externalId) => ({
    kind: positionEffect === 'open' ? 'TradeClose' : 'TradeOpen',
    date,
    quantity,
    price,
    fees: '0',
    amount: '0',
    currency: 'USD',
    symbol: 'SHORTY',
    direction: 'Short',
    positionEffect,
    externalId,
  });
  const report = taxReport(
    [
      {
        account: { id: 'broker', name: 'Broker', currency: 'USD', kind: 'Investments', costBasisMethod: 'fifo' },
        activities: [
          short('2025-01-05', '5', '50', 'open', 's1'),
          short('2025-12-01', '5', '60', 'open', 's2'),
          short('2026-03-01', '10', '40', 'close', 'c1'),
        ],
        coverage: { activityFrom: '2020-01-01', activityTo: '2028-12-31' },
      },
    ],
    {
      year: 2026,
      currency: 'EUR',
      now: '2026-12-31',
      // Two dollars to the euro in 2025, 1.6 in 2026.
      ratesOn: date => ({ EUR: '1', USD: date < '2026-01-01' ? '2' : '1.6' }),
    },
  );
  const rows = report.disposals.map(row => [row.acquired, row.proceeds, row.costBasis, row.realisedGain, row.period]);
  assert.deepEqual(rows, [
    ['2025-01-05', '250.00', '200.00', '50.00', 'shortSale'],
    ['2025-12-01', '300.00', '200.00', '100.00', 'shortSale'],
  ]);
  // Countries differ on short sales: the gain counts in the totals, in neither holding period.
  assert.equal(report.total.gains, '25.00');
  assert.equal(report.total.shortGains, '0.00');
  assert.equal(report.total.longGains, '0.00');
  // Proceeds came in on the short sale's day (2 to the euro), the buy-back was paid in 2026 (1.6 to the euro).
  assert.deepEqual(report.disposals[0].reporting, { costBasis: '125.00', proceeds: '125.00', realisedGain: '0.00' });
  assert.deepEqual(report.disposals[1].reporting, { costBasis: '125.00', proceeds: '150.00', realisedGain: '25.00' });
});

test('average pools short sales and a partial buy-back takes from each in proportion', async () => {
  const events = await read(
    statement([
      execution('s1', 'SHORTY', '20260105', 'SELL', 'O', 4, 50, 0),
      execution('s2', 'SHORTY', '20260110', 'SELL', 'O', 6, 60, 0),
      execution('c1', 'SHORTY', '20260301', 'BUY', 'C', 5, 40, 0),
    ]),
  );
  const result = holding(events, 'average');
  // 560 in for 10, 56 a share: 5 bought back for 200 against 280.
  assert.equal(result.disposals[0].proceeds, '280.00');
  assert.equal(result.disposals[0].realisedGain, '80.00');
  assert.deepEqual(
    result.disposals[0].lots.map(lot => lot.quantity),
    ['2', '3'],
  );
  assert.equal(result.quantity, '-5');
  assert.equal(result.cost, '-280.00');
});
