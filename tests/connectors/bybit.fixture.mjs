// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { fakeApi, mac, pub } from './lib/fake-api.mjs';
export const fields = { apiKey: 'synthetic-bybit-key-123456', apiSecret: 'synthetic-bybit-secret-123456' };
export const { fetch } = fakeApi(
  {
    'GET /v5/account/wallet-balance': {
      retCode: 0,
      result: { list: [{ coin: [{ coin: 'BTC', walletBalance: '0.1', usdValue: '6000' }] }] },
    },
    'GET /v5/asset/transfer/query-account-coins-balance': {
      retCode: 0,
      result: { balance: [{ coin: 'SOL', walletBalance: '10' }] },
    },
    'GET /v5/market/tickers': pub({ retCode: 0, result: { list: [{ symbol: 'SOLUSDT', lastPrice: '150' }] } }),
    // The transaction log: only the newest window holds entries (a USDT deposit, a BTC buy with its USDT leg, an
    // airdrop and a small USD transfer).
    'GET /v5/account/transaction-log': u =>
      Number(u.searchParams.get('endTime')) > Date.parse('2026-10-25')
        ? {
            retCode: 0,
            result: {
              nextPageCursor: '',
              list: [
                {
                  id: 'l4',
                  type: 'TRANSFER_IN',
                  currency: 'USD',
                  qty: '10.125',
                  change: '10.125',
                  cashBalance: '10.125',
                  transactionTime: String(Date.parse('2026-10-25T09:00:00Z')),
                  fee: '0',
                },
                {
                  id: 'l3',
                  type: 'AIRDROP',
                  currency: 'SOL',
                  qty: '1',
                  change: '0',
                  cashBalance: '10',
                  transactionTime: String(Date.parse('2026-10-27T00:00:00Z')),
                  fee: '0',
                },
                {
                  id: 'l2',
                  type: 'TRADE',
                  symbol: 'BTCUSDT',
                  side: 'Buy',
                  currency: 'BTC',
                  qty: '0.1',
                  tradePrice: '60000',
                  fee: '0.0001',
                  change: '0.0999',
                  cashBalance: '0.0999',
                  transactionTime: String(Date.parse('2026-10-26T12:00:00Z')),
                },
                {
                  id: 'l2b',
                  type: 'TRADE',
                  symbol: 'BTCUSDT',
                  side: 'Buy',
                  currency: 'USDT',
                  qty: '-6000',
                  tradePrice: '60000',
                  fee: '0',
                  change: '-6000',
                  cashBalance: '0',
                  transactionTime: String(Date.parse('2026-10-26T12:00:00Z')),
                },
                {
                  id: 'l1',
                  type: 'TRANSFER_IN',
                  currency: 'USDT',
                  qty: '6000',
                  change: '6000',
                  cashBalance: '6000',
                  transactionTime: String(Date.parse('2026-10-26T10:00:00Z')),
                  fee: '0',
                },
              ],
            },
          }
        : { retCode: 0, result: { nextPageCursor: '', list: [] } },
  },
  (h, u) =>
    h['X-BAPI-API-KEY'] === fields.apiKey &&
    h['X-BAPI-SIGN'] ===
      mac(
        'sha256',
        fields.apiSecret,
        `${h['X-BAPI-TIMESTAMP']}${fields.apiKey}${h['X-BAPI-RECV-WINDOW']}${u.search.slice(1)}`,
      ),
);
/** Where its prices come from. */
export const prices = /\/market\/tickers$/;
/** Errors it sends with HTTP 200. */
export const errors = [
  { retCode: 10003, retMsg: 'API key is invalid.' },
  { retCode: 10006, retMsg: 'Too many visits!' },
];
