// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { fakeApi, mac, pub } from './lib/fake-api.mjs';
export const fields = {
  apiKey: 'synthetic-okx-key-123456',
  apiSecret: 'synthetic-okx-secret-123456',
  passphrase: 'synthetic-passphrase',
};
export const { fetch } = fakeApi(
  {
    'GET /api/v5/account/balance': {
      code: '0',
      data: [
        {
          details: [
            { ccy: 'BTC', eq: '0.2', eqUsd: '12000' },
            { ccy: 'USDT', eq: '300', eqUsd: '300' },
          ],
        },
      ],
    },
    'GET /api/v5/asset/balances': { code: '0', data: [{ ccy: 'ETH', bal: '1' }] },
    'GET /api/v5/market/tickers': pub({ code: '0', data: [{ instId: 'ETH-USDT', last: '3000' }] }),
    // Bills newest first: a BTC buy (both legs), a transfer in of USDT, and a bill of a type Olvos does not read.
    'GET /api/v5/account/bills-archive': {
      code: '0',
      data: [
        {
          billId: '4',
          type: '7',
          subType: '0',
          ccy: 'USDT',
          balChg: '-0.5',
          bal: '299.5',
          fee: '0',
          ts: String(Date.parse('2026-10-27T00:00:00Z')),
        },
        {
          billId: '3',
          type: '2',
          subType: '1',
          instId: 'BTC-USDT',
          ccy: 'BTC',
          balChg: '0.2',
          bal: '0.2',
          px: '60000',
          sz: '0.2',
          fee: '-0.0002',
          ts: String(Date.parse('2026-10-26T12:00:00Z')),
        },
        {
          billId: '2',
          type: '2',
          subType: '1',
          instId: 'BTC-USDT',
          ccy: 'USDT',
          balChg: '-12000',
          bal: '300',
          px: '60000',
          sz: '0.2',
          fee: '0',
          ts: String(Date.parse('2026-10-26T12:00:00Z')),
        },
        {
          billId: '1',
          type: '1',
          subType: '11',
          ccy: 'USDT',
          balChg: '12300',
          bal: '12300',
          fee: '0',
          ts: String(Date.parse('2026-10-26T10:00:00Z')),
        },
        {
          billId: '0',
          type: '1',
          subType: '11',
          ccy: 'USD',
          balChg: '10.125',
          bal: '10.125',
          fee: '0',
          ts: String(Date.parse('2026-10-26T09:00:00Z')),
        },
      ],
    },
  },
  (h, u) =>
    h['OK-ACCESS-KEY'] === fields.apiKey &&
    h['OK-ACCESS-PASSPHRASE'] === fields.passphrase &&
    h['OK-ACCESS-SIGN'] ===
      mac('sha256', fields.apiSecret, `${h['OK-ACCESS-TIMESTAMP']}GET${u.pathname}${u.search}`, 'base64'),
);
/** Where its prices come from. */
export const prices = /\/market\/tickers$/;
/** Errors it sends with HTTP 200. */
export const errors = [
  { code: '50111', msg: 'Invalid OK-ACCESS-KEY', data: [] },
  { code: '50011', msg: 'Too Many Requests', data: [] },
];
