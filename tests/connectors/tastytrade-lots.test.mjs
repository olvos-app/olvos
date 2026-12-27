// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// tastytrade's "to open" and "to close" actions: a short sale and its buy-back, and an option as its own listing,
// priced per contract from its gross value (no multiplier assumed). An expiry stays unknown on the option, never
// on the share. Synthetic API answers only.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import tastytrade from '../../server/connectors/tastytrade/index.mjs';
import { recordsAgree, validateRecord } from '../../server/storage/history.mjs';
import { buildLots } from '../../shared/investments/lots.mjs';
import { fakeApi } from './lib/fake-api.mjs';

const fields = { clientSecret: 'synthetic-tasty-client-secret', refreshToken: 'synthetic-tasty-refresh-token' };
const row = (id, when, action, symbol, quantity, price, value, effect, extra = {}) => ({
  id,
  'transaction-type': 'Trade',
  'transaction-sub-type': action,
  action,
  'executed-at': `${when}T14:00:00Z`,
  'transaction-date': when,
  symbol,
  'underlying-symbol': symbol.split(' ')[0],
  'instrument-type': symbol.includes(' ') ? 'Equity Option' : 'Equity',
  quantity,
  price,
  value,
  'value-effect': effect,
  'net-value': value,
  'net-value-effect': effect,
  commission: '0',
  'clearing-fees': '0',
  'regulatory-fees': '0',
  currency: 'USD',
  ...extra,
});
const PUT = 'XYZ 260320P50';
const items = [
  row(6, '2026-03-21', '', PUT, '1', '0', '0', 'None', {
    'transaction-type': 'Receive Deliver',
    'transaction-sub-type': 'Expiration',
    action: undefined,
  }),
  row(5, '2026-02-01', 'Buy to Close', 'ABC', '10', '40', '400.00', 'Debit'),
  row(4, '2026-01-10', 'Sell to Open', 'ABC', '10', '50', '500.00', 'Credit'),
  row(3, '2026-01-05', 'Sell to Open', PUT, '2', '1.25', '250.00', 'Credit'),
  row(2, '2026-01-02', 'Buy to Open', 'XYZ', '5', '20', '100.00', 'Debit'),
  {
    id: 1,
    'transaction-type': 'Money Movement',
    'transaction-sub-type': 'Deposit',
    'executed-at': '2026-01-01T13:00:00Z',
    'transaction-date': '2026-01-01',
    description: 'ACH deposit',
    'net-value': '5000.00',
    'net-value-effect': 'Credit',
    currency: 'USD',
  },
];
const { fetch } = fakeApi({
  'POST /oauth/token': { access_token: 'synthetic-tasty-access', expires_in: 900 },
  '/customers/me/accounts': {
    data: { items: [{ account: { 'account-number': '5WT00002', nickname: 'Individual' } }] },
  },
  '/accounts/5WT00002/balances': { data: { 'net-liquidating-value': '5000.00', 'cash-balance': '5000.00' } },
  '/accounts/5WT00002/transactions': { data: { items }, pagination: { 'total-pages': 1 } },
  '/accounts/5WT00002/positions': { data: { items: [] } },
});

async function activities() {
  const connector = tastytrade;
  const ctx = {
    credentials: connector.validate(fields),
    fetch,
    now: () => new Date('2026-04-01T12:00:00Z'),
    previous: {},
    updateCredentials: () => {},
  };
  await connector.read(ctx);
  const read = await connector.details(ctx);
  for (const event of read.activities) validateRecord('activity', event);
  return read.activities;
}

test('a short sale and its buy-back, and a written put priced per contract from its gross value', async () => {
  const events = await activities();
  const lots = new Map(buildLots(events, { currency: 'USD', method: 'fifo' }).map(h => [h.symbol, h]));
  const short = lots.get('ABC');
  assert.equal(short.status, 'complete', short.reason);
  assert.equal(short.disposals[0].realisedGain, '100.00');
  const put = events.find(e => e.externalId === 'tasty:3');
  assert.equal(put.symbol, PUT);
  assert.equal(put.price, '125');
  assert.deepEqual([put.direction, put.positionEffect], ['Short', 'open']);
  // The expiry is the put's, unknown for now; the share bought beside it keeps its lots.
  assert.equal(events.find(e => e.externalId === 'tasty:6').symbol, PUT);
  assert.equal(lots.get(PUT).status, 'unknown');
  assert.equal(lots.get('XYZ').status, 'complete', lots.get('XYZ').reason);
  assert.equal(lots.get('XYZ').quantity, '5');
});

test('a history holding option rows saved as unknown is read again whole, once', async () => {
  const connector = tastytrade;
  const seen = [];
  const counting = (url, options) => {
    seen.push(new URL(url).searchParams.get('page-offset'));
    return fetch(url, options);
  };
  const base = {
    credentials: connector.validate(fields),
    fetch: counting,
    now: () => new Date('2026-04-01T12:00:00Z'),
    updateCredentials: () => {},
  };
  const first = await connector.details({ ...base, previous: {} });
  const old = {
    ...first,
    activities: first.activities.map(a =>
      a.externalId === 'tasty:3'
        ? {
            ...a,
            corporateAction: { type: 'unknown', reason: 'tastytrade Equity Option trades are not share lots of XYZ.' },
          }
        : a,
    ),
  };
  const read = await connector.details({ ...base, previous: old });
  assert.ok(read.activities.some(a => a.externalId === 'tasty:3' && a.symbol === PUT));
  assert.equal(read.coverage.activityFrom, first.coverage.activityFrom);
});

test('an option closed at nothing has no price, so it is never read as free', () => {
  assert.equal(
    buildLots(
      [
        {
          kind: 'TradeClose',
          date: '2026-01-05',
          symbol: PUT,
          currency: 'USD',
          quantity: '1',
          price: '125',
          fees: '0',
          amount: '125',
          direction: 'Short',
          positionEffect: 'open',
        },
        {
          kind: 'TradeOpen',
          date: '2026-02-05',
          symbol: PUT,
          currency: 'USD',
          quantity: '1',
          fees: '0',
          amount: '0',
          direction: 'Short',
          positionEffect: 'close',
        },
      ],
      { currency: 'USD', method: 'fifo' },
    )[0].status,
    'unknown',
  );
});

test('an option trade saved as unknown under its share is read again under its own symbol', () => {
  const saved = {
    externalId: 'tasty:3',
    kind: 'Adjustment',
    date: '2026-01-05T14:00:00.000Z',
    symbol: 'XYZ',
    currency: 'USD',
    amount: '250.00',
    quantity: '2',
    price: '1.25',
    corporateAction: { type: 'unknown', reason: 'tastytrade Equity Option trades are not share lots of XYZ.' },
  };
  const read = { ...saved, kind: 'TradeClose', symbol: PUT, price: '125', direction: 'Short', positionEffect: 'open' };
  delete read.corporateAction;
  assert.equal(recordsAgree('activity', saved, read), true);
  assert.equal(recordsAgree('activity', read, { ...read, symbol: 'XYZ' }), false);
});
