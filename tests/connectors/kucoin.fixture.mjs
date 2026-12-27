// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { fakeApi, mac, pub } from './lib/fake-api.mjs';
export const fields = {
  apiKey: 'synthetic-kucoin-key-123456',
  apiSecret: 'synthetic-kucoin-secret-123456',
  passphrase: 'synthetic-passphrase',
};
export const { fetch } = fakeApi(
  {
    'GET /api/v1/accounts': {
      code: '200000',
      data: [
        { currency: 'BTC', type: 'main', balance: '0.1' },
        { currency: 'BTC', type: 'trade', balance: '0.05' },
      ],
    },
    // Ledgers in 24-hour windows: one day with a USDT deposit, a BTC trade (both legs) and a reward.
    'GET /api/v1/accounts/ledgers': u =>
      Number(u.searchParams.get('endAt')) > Date.parse('2026-10-27') &&
      Number(u.searchParams.get('startAt')) < Date.parse('2026-10-27')
        ? {
            code: '200000',
            data: {
              currentPage: 1,
              pageSize: 500,
              totalPage: 1,
              items: [
                {
                  id: 'k5',
                  currency: 'USD',
                  amount: '10.125',
                  fee: '0',
                  balance: '10.125',
                  accountType: 'MAIN',
                  bizType: 'Deposit',
                  direction: 'in',
                  createdAt: Date.parse('2026-10-26T12:30:00Z'),
                },
                {
                  id: 'k4',
                  currency: 'KCS',
                  amount: '0.5',
                  fee: '0',
                  balance: '0.5',
                  accountType: 'MAIN',
                  bizType: 'Rewards',
                  direction: 'in',
                  createdAt: Date.parse('2026-10-27T08:00:00Z'),
                },
                {
                  id: 'k3',
                  currency: 'BTC',
                  amount: '0.05',
                  fee: '0',
                  balance: '0.1',
                  accountType: 'TRADE',
                  bizType: 'Trade_Exchange',
                  direction: 'in',
                  createdAt: Date.parse('2026-10-27T06:00:00Z'),
                  context: '{"symbol":"BTC-USDT"}',
                },
                {
                  id: 'k2',
                  currency: 'USDT',
                  amount: '3000',
                  fee: '3',
                  balance: '0',
                  accountType: 'TRADE',
                  bizType: 'Trade_Exchange',
                  direction: 'out',
                  createdAt: Date.parse('2026-10-27T06:00:00Z'),
                  context: '{"symbol":"BTC-USDT"}',
                },
                {
                  id: 'k1',
                  currency: 'USDT',
                  amount: '3003',
                  fee: '0',
                  balance: '3003',
                  accountType: 'MAIN',
                  bizType: 'Deposit',
                  direction: 'in',
                  createdAt: Date.parse('2026-10-27T01:00:00Z'),
                },
              ],
            },
          }
        : { code: '200000', data: { currentPage: 1, pageSize: 500, totalPage: 0, items: [] } },
    'GET /api/v1/market/allTickers': pub({ code: '200000', data: { ticker: [{ symbol: 'BTC-USDT', last: '60000' }] } }),
  },
  (h, u) =>
    h['KC-API-KEY'] === fields.apiKey &&
    h['KC-API-KEY-VERSION'] === '2' &&
    h['KC-API-PASSPHRASE'] === mac('sha256', fields.apiSecret, fields.passphrase, 'base64') &&
    h['KC-API-SIGN'] ===
      mac('sha256', fields.apiSecret, `${h['KC-API-TIMESTAMP']}GET${u.pathname}${u.search}`, 'base64'),
);
/** Where its prices come from. */
export const prices = /allTickers$/;
/** Errors it sends with HTTP 200. */
export const errors = [
  { code: '400003', msg: 'KC-API-KEY not exists' },
  { code: '429000', msg: 'Too many requests' },
];
