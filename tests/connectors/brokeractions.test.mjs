// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Synthetic Flex and eToro action evidence, checked against hand-worked lot quantities and costs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { parseStatementSheets } from '../../server/connectors/etoro/statement.mjs';
import ibkr from '../../server/connectors/ibkr/index.mjs';
import { validateSnapshot } from '../../server/connectors/schema.mjs';
import { recordsAgree, validateRecord } from '../../server/storage/history.mjs';
import { buildLots } from '../../shared/investments/lots.mjs';

const xml = await readFile(new URL('../fixtures/ibkr-actions.xml', import.meta.url), 'utf8');
async function read(source = xml) {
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
const lots = events => new Map(buildLots(events, { currency: 'USD' }).map(holding => [holding.symbol, holding]));

test('Flex forward split preserves 800 basis and acquisition date across forty shares', async () => {
  const events = await read();
  const holding = lots(events).get('FORWARD');
  assert.equal(holding.status, 'complete');
  assert.equal(holding.quantity, '40');
  assert.equal(holding.cost, '800.00');
  assert.equal(holding.openLots[0].unitCost, '20');
  assert.equal(holding.openLots[0].date, '2026-01-01T10:00:00.000Z');
  const action = events.find(event => event.symbol === 'FORWARD' && event.corporateAction);
  assert.equal(action.instrumentId, '101');
  assert.equal(action.isin, 'US0000000001');
  assert.equal(holding.corporateActions.length, 1);
  assert.deepEqual(await read(), events);
});

test('Flex reverse split and separate cash-in-lieu row dispose fractional basis once', async () => {
  const holding = lots(await read()).get('REVERSE');
  assert.equal(holding.status, 'complete');
  assert.equal(holding.quantity, '1');
  assert.equal(holding.cost, '100.00');
  assert.equal(holding.disposals[0].costBasis, '50.00');
  assert.equal(holding.disposals[0].proceeds, '20.00');
  assert.equal(holding.disposals[0].realisedGain, '-30.00');
  assert.equal(holding.corporateActions.length, 2);
});

test('Flex receipts use only allocated basis including zero, never market value', async () => {
  const holdings = lots(await read());
  assert.equal(holdings.get('CHILD').quantity, '2');
  assert.equal(holdings.get('CHILD').cost, '30.00');
  assert.equal(holdings.get('STOCK-DIV').cost, '0.00');
  assert.equal(holdings.get('NO-BASIS').status, 'unknown');
  assert.match(holdings.get('NO-BASIS').reason, /allocated/);
});

test('Flex reinvestment matches exact day/quantity/price without adding the buy twice', async () => {
  const events = await read();
  const dividend = events.find(event => event.externalId === 'drip-dividend');
  assert.equal(dividend.kind, 'Dividend');
  assert.equal(dividend.amount, '20.00');
  assert.equal(dividend.corporateAction.type, 'reinvestment');
  assert.equal(lots(events).get('DRIP').quantity, '12');
  assert.equal(lots(events).get('DRIP').cost, '120.00');
});

test('Flex explicit reinvestment reference pairs across posting dates', async () => {
  const events = await read(
    xml
      .replace('amount="20" quantity="2" tradePrice="10"', 'amount="20" tradeID="drip-link"')
      .replace('20260201;090000', '20260202;090000'),
  );
  const dividend = events.find(event => event.externalId === 'drip-dividend');
  assert.equal(dividend.corporateAction.tradeExternalId, 'execution:drip-execution');
  assert.equal(lots(events).get('DRIP').cost, '120.00');
});

test('Flex ambiguous and missing reinvestment executions withhold the holding', async () => {
  for (const source of [
    xml.replace(
      'quantity="2" tradePrice="10" description="Dividend',
      'quantity="3" tradePrice="10" description="Dividend',
    ),
    xml.replace(
      '</Trades>',
      '<Trade transactionID="duplicate-drip" conid="103" symbol="DRIP" currency="USD" dateTime="20260201;100001" quantity="2" tradePrice="10" proceeds="-20" ibCommission="0" buySell="BUY" openCloseIndicator="O" code="R" /></Trades>',
    ),
  ]) {
    const holding = lots(await read(source)).get('DRIP');
    assert.equal(holding.status, 'unknown');
    assert.match(holding.reason, /unique matching/);
  }
});

test('Flex description ratio is strictly parsed and cross-checked against saved quantities', async () => {
  assert.equal(lots(await read()).get('FALLBACK').quantity, '40');
  // The same ticker listed in another currency is another instrument: it doesn't count in the held quantity.
  const elsewhere = await read(
    xml.replace(
      '<Trade transactionID="buy-fallback"',
      '<Trade transactionID="buy-fallback-eur" conid="999" symbol="FALLBACK" currency="EUR" dateTime="20260105;100000" quantity="7" tradePrice="70" proceeds="-490" ibCommission="0" buySell="BUY" openCloseIndicator="O" levelOfDetail="EXECUTION" /><Trade transactionID="buy-fallback"',
    ),
  );
  assert.equal(elsewhere.find(event => event.externalId === 'corporate-action:fallback').corporateAction.type, 'split');
  // A change of ISIN that gave the listing a new instrument number: the trades before it still count.
  const renumbered = await read(
    xml.replace(
      '<CorporateAction transactionID="fallback" conid="104"',
      '<CorporateAction transactionID="isin-out" actionID="isin-1" conid="104" symbol="FALLBACK" currency="USD" assetCategory="STK" type="IC" dateTime="20260115" quantity="-10" proceeds="0" actionDescription="FALLBACK ISIN CHANGE" /><CorporateAction transactionID="isin-in" actionID="isin-1" conid="1104" symbol="FALLBACK" currency="USD" assetCategory="STK" type="IC" dateTime="20260115" quantity="10" proceeds="0" actionDescription="FALLBACK ISIN CHANGE" /><CorporateAction transactionID="fallback" conid="1104"',
    ),
  );
  assert.equal(
    renumbered.find(event => event.externalId === 'corporate-action:fallback').corporateAction.type,
    'split',
  );
  assert.equal(lots(renumbered).get('FALLBACK').quantity, '40');
  for (const description of ['SPLIT 4 FOR 0', 'SPLIT 4 FOR 1.5oops', 'SPLIT 3 FOR 1', 'SPLIT -4 FOR 1']) {
    const events = await read(
      xml.replace(
        'quantity="30" actionDescription="SPLIT 4 FOR 1"',
        `quantity="30" actionDescription="${description}"`,
      ),
    );
    assert.equal(
      events.find(event => event.externalId === 'corporate-action:fallback').corporateAction.type,
      'unknown',
    );
    assert.equal(lots(events).get('FALLBACK').status, 'unknown');
  }
});

test('Flex mergers, unsupported codes and malformed ratios remain explicit unknowns', async () => {
  const holdings = lots(await read());
  for (const symbol of ['MERGER', 'UNKNOWN', 'MALFORMED']) {
    assert.equal(holdings.get(symbol).status, 'unknown');
    assert.equal(holdings.get(symbol).cost, null);
  }
  for (const code of ['DW', 'TO', 'CA', 'CH']) {
    const events = await read(xml.replace('type="ZZ"', `type="${code}"`));
    assert.match(lots(events).get('UNKNOWN').reason, new RegExp(code));
  }
});

test('Flex paired split rejects quantities that disagree with the saved opening position', async () => {
  const events = await read(
    xml
      .replace('quantity="-10" proceeds="0"', 'quantity="-20" proceeds="0"')
      .replace('quantity="40" proceeds="0"', 'quantity="80" proceeds="0"'),
  );
  assert.match(lots(events).get('FORWARD').reason, /opening quantity/);
  const action = events.find(event => event.symbol === 'FORWARD' && event.corporateAction);
  assert.equal(
    recordsAgree('activity', action, { ...action, corporateAction: { ...action.corporateAction, numerator: '100' } }),
    false,
  );
});

test('Flex cash-transaction cash in lieu requires its own fractional quantity', async () => {
  const source = xml
    .replace(/<CorporateAction transactionID="reverse-cash"[^>]+\/>/, '')
    .replace(
      '</CashTransactions>',
      '<CashTransaction transactionID="cash-fraction" symbol="REVERSE" conid="102" currency="USD" type="Other Fees" dateTime="20260202" amount="20" quantity="0.5" description="CASH IN LIEU" /></CashTransactions>',
    );
  assert.equal(lots(await read(source)).get('REVERSE').quantity, '1');
  assert.equal(
    lots(await read(source.replace('amount="20" quantity="0.5"', 'amount="20"'))).get('REVERSE').status,
    'unknown',
  );
});

test('Flex paired quantities suffice without prose but conflicting second-leg prose is unknown', async () => {
  assert.equal(lots(await read(xml.replaceAll('SPLIT 4 FOR 1', 'Forward split'))).get('FORWARD').quantity, '40');
  const source = xml.replace(
    'transactionID="forward-new" actionID="forward-action" conid="101" symbol="FORWARD" isin="US0000000001" currency="USD" assetCategory="STK" type="FS" dateTime="20260201;000000" quantity="40" proceeds="0" actionDescription="SPLIT 4 FOR 1"',
    'transactionID="forward-new" actionID="forward-action" conid="101" symbol="FORWARD" isin="US0000000001" currency="USD" assetCategory="STK" type="FS" dateTime="20260201;000000" quantity="40" proceeds="0" actionDescription="SPLIT 3 FOR 1"',
  );
  assert.equal(lots(await read(source)).get('FORWARD').status, 'unknown');
});

test('Flex cash in lieu duplicated across sections needs an exact broker reference and agreement', async () => {
  const source = xml.replace(
    '</CashTransactions>',
    '<CashTransaction transactionID="reverse-cash" symbol="REVERSE" conid="102" currency="USD" type="Other Fees" dateTime="20260202" amount="20" quantity="0.5" description="CASH IN LIEU" /></CashTransactions>',
  );
  const holding = lots(await read(source)).get('REVERSE');
  assert.equal(holding.quantity, '1');
  assert.equal(holding.disposals.length, 1);
  assert.match(
    lots(await read(source.replace('amount="20" quantity="0.5"', 'amount="21" quantity="0.5"'))).get('REVERSE').reason,
    /disagree/,
  );
});

test('Flex lot executions preserve native money and include zero-profit sales without summary duplicates', async () => {
  const source = xml.replace(
    '</Trades>',
    '<Trade transactionID="foreign-buy" conid="300" symbol="FOREIGN" currency="EUR" fxRateToBase="2" dateTime="20260101" quantity="4" tradePrice="25.10" proceeds="-100.40" ibCommission="-0.60" ibCommissionCurrency="EUR" buySell="BUY" openCloseIndicator="O" levelOfDetail="EXECUTION" /><Trade transactionID="foreign-sale" conid="300" symbol="FOREIGN" currency="EUR" fxRateToBase="2" dateTime="20260301" quantity="-1" tradePrice="25.25" proceeds="25.25" ibCommission="0" buySell="SELL" openCloseIndicator="C" fifoPnlRealized="0" levelOfDetail="EXECUTION" /><Trade transactionID="foreign-summary" conid="300" symbol="FOREIGN" currency="EUR" dateTime="20260101" quantity="4" tradePrice="25.10" buySell="BUY" openCloseIndicator="O" levelOfDetail="SUMMARY" /></Trades>',
  );
  const events = await read(source);
  const holding = buildLots(
    events.filter(event => event.symbol === 'FOREIGN'),
    { currency: 'EUR' },
  )[0];
  assert.equal(holding.quantity, '3');
  assert.equal(holding.cost, '75.75');
  assert.equal(holding.disposals[0].realisedGain, '0.00');
  assert.equal(events.filter(event => event.symbol === 'FOREIGN').length, 2);
  const unknownFees = await read(source.replace('ibCommissionCurrency="EUR"', 'ibCommissionCurrency="USD"'));
  assert.equal(
    buildLots(
      unknownFees.filter(event => event.symbol === 'FOREIGN'),
      { currency: 'EUR' },
    )[0].status,
    'unknown',
  );
});

test('Flex ordinary dividends and manual buys are not inferred reinvestments', async () => {
  const events = await read(
    xml
      .replace(' code="R"', '')
      .replace(' quantity="2" tradePrice="10" description="Dividend reinvestment"', ' description="Cash dividend"'),
  );
  assert.equal(events.find(event => event.externalId === 'drip-dividend').corporateAction, undefined);
  assert.equal(lots(events).get('DRIP').cost, '120.00');
});

test('eToro statement action labels cannot manufacture ratios or allocations from cash and Units', () => {
  for (const type of [
    'Stock split',
    'Reverse split',
    'Spin-off',
    'Merger',
    'Corporate action',
    'Dividend reinvestment',
  ]) {
    const parsed = parseStatementSheets({
      fingerprint: 'synthetic-actions',
      sheets: [
        {
          name: 'Account Activity',
          rows: [
            ['Date', 'Type', 'Details', 'Amount', 'Units', 'Symbol', 'Transaction ID'],
            ['01/02/2026', type, 'SPLIT 4 FOR 1', '0', '30', 'EXAMPLE', 'action-1'],
          ],
        },
      ],
    });
    assert.deepEqual(parsed.errors, []);
    const event = parsed.entries[0].record;
    validateRecord('activity', event);
    assert.equal(event.corporateAction.type, 'unknown');
    const holding = lots([
      { kind: 'TradeOpen', date: '2026-01-01', quantity: '10', price: '80', currency: 'USD', symbol: 'EXAMPLE' },
      event,
    ]).get('EXAMPLE');
    assert.equal(holding.status, 'unknown');
    assert.match(holding.reason, /eToro/);
  }
});

test('eToro unscoped action does not leave an apparently complete lot ledger', () => {
  const parsed = parseStatementSheets({
    sheets: [
      {
        name: 'Account Activity',
        rows: [
          ['Date', 'Type', 'Details', 'Amount'],
          ['01/02/2026', 'Stock split', 'No instrument or ratio supplied', '0'],
        ],
      },
    ],
  });
  assert.deepEqual(parsed.errors, []);
  assert.equal(
    lots([
      { kind: 'TradeOpen', date: '2026-01-01', quantity: '10', price: '80', currency: 'USD', symbol: 'EXAMPLE' },
      parsed.entries[0].record,
    ]).get('EXAMPLE').status,
    'unknown',
  );
});
