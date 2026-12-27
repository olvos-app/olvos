// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { fakeApi, mac, pub } from './lib/fake-api.mjs';
export const fields = { apiKey: 'synthetic-binance-key-123456', apiSecret: 'synthetic-binance-secret-123456' };
export const { fetch } = fakeApi(
  {
    'GET /api/v3/account': {
      uid: 1001,
      balances: [
        { asset: 'BTC', free: '0.5', locked: '0' },
        { asset: 'LDETH', free: '2', locked: '0' },
        { asset: 'USDT', free: '100', locked: '0' },
        { asset: 'XYZ', free: '0', locked: '0' },
      ],
    },
    'POST /sapi/v1/asset/get-funding-asset': [{ asset: 'BTC', free: '0.1', locked: '0', freeze: '0' }],
    'GET /api/v3/exchangeInfo': pub({ symbols: [{ symbol: 'BTCUSDT' }, { symbol: 'ETHUSDT' }, { symbol: 'ETHBTC' }] }),
    'GET /sapi/v1/capital/deposit/hisrec': u =>
      Number(u.searchParams.get('endTime')) > Date.parse('2026-10-01')
        ? [
            {
              id: 'd1',
              amount: '0.5',
              coin: 'BTC',
              status: 1,
              insertTime: Date.parse('2026-10-10T10:00:00Z'),
              txId: 'tx-d1',
            },
          ]
        : [],
    'GET /sapi/v1/capital/withdraw/history': u =>
      Number(u.searchParams.get('endTime')) > Date.parse('2026-10-01')
        ? [
            {
              id: 'w1',
              amount: '0.1',
              transactionFee: '0.0005',
              coin: 'BTC',
              status: 6,
              applyTime: '2026-10-20 09:00:00',
            },
          ]
        : [],
    'GET /sapi/v1/asset/assetDividend': u =>
      Number(u.searchParams.get('endTime')) > Date.parse('2026-10-01')
        ? {
            rows: [
              {
                id: 1,
                tranId: 9001,
                amount: '0.01',
                asset: 'ETH',
                divTime: Date.parse('2026-10-15T00:00:00Z'),
                enInfo: 'ETH staking rewards',
                direction: 1,
              },
            ],
            total: 1,
          }
        : { rows: [], total: 0 },
    'GET /api/v3/myTrades': u =>
      u.searchParams.get('symbol') === 'ETHUSDT'
        ? [
            {
              symbol: 'ETHUSDT',
              id: 77,
              orderId: 1,
              price: '2500',
              qty: '2',
              quoteQty: '5000',
              commission: '5',
              commissionAsset: 'USDT',
              time: Date.parse('2026-10-05T10:00:00Z'),
              isBuyer: true,
              isMaker: false,
            },
          ]
        : [],
    'GET /api/v3/ticker/price': pub([
      { symbol: 'BTCUSDT', price: '60000' },
      { symbol: 'ETHUSDT', price: '3000' },
    ]),
  },
  (h, u) => {
    const [query, signature] = u.search.slice(1).split('&signature=');
    return (
      h['X-MBX-APIKEY'] === fields.apiKey &&
      u.searchParams.has('timestamp') &&
      signature === mac('sha256', fields.apiSecret, query)
    );
  },
);
/** Where its prices come from. */
export const prices = /\/ticker\/price$/;
/** Errors it sends with HTTP 200. */
export const errors = [{ code: -2015, msg: 'Invalid API-key, IP, or permissions for action.' }];
