// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { fakeApi, mac } from './lib/fake-api.mjs';
export const fields = { clientId: 'OLVOS-SYNTHETIC', consumerKey: 'synthetic-snaptrade-consumer-key' };
export const callbackQuery = { status: 'SUCCESS', connection_id: 'conn-1' };
export const { fetch } = fakeApi(
  {
    'POST /api/v1/snapTrade/registerUser': (u, o) => ({
      userId: JSON.parse(o.body).userId,
      userSecret: 'synthetic-snaptrade-user-secret',
    }),
    'POST /api/v1/snapTrade/login': { redirectURI: 'https://app.snaptrade.com/snapTrade/redeemToken?token=synthetic' },
    'GET /api/v1/accounts': [
      {
        id: 'acct-1',
        name: 'Individual',
        number: 'X1234',
        institution_name: 'Charles Schwab',
        balance: { total: { amount: 52000.75, currency: 'USD' } },
      },
    ],
    'GET /api/v1/accounts/acct-1/balances': [{ currency: { code: 'USD' }, cash: 2000.75, buying_power: 2000.75 }],
    // Transactions newest first, two pages of two (offset/limit, pagination.total).
    'GET /api/v1/accounts/acct-1/transactions': u =>
      u.searchParams.get('offset') === '2'
        ? {
            data: [
              {
                transaction_id: 'tx-3',
                type: 'BUY',
                date: '2024-02-01T15:00:00Z',
                instrument: { kind: 'etf', id: 'sym-voo', symbol: 'VOO', raw_symbol: 'VOO' },
                priced_in: { kind: 'cash', code: 'USD' },
                units: '80',
                price: '400',
                amount: '-32000',
                fee: '0',
                fx_rate: null,
                description: 'Buy VOO',
              },
              {
                transaction_id: 'tx-4',
                type: 'CONTRIBUTION',
                date: '2024-01-15T15:00:00Z',
                instrument: null,
                priced_in: { kind: 'cash', code: 'USD' },
                units: '0',
                price: null,
                amount: '40000',
                fee: '0',
                fx_rate: null,
                description: 'ACH deposit',
              },
            ],
            pagination: { offset: 2, limit: 1000, total: 4 },
          }
        : {
            data: [
              {
                transaction_id: 'tx-1',
                type: 'DIVIDEND',
                date: '2025-01-05T15:00:00Z',
                instrument: { kind: 'etf', id: 'sym-voo', symbol: 'VOO', raw_symbol: 'VOO' },
                priced_in: { kind: 'cash', code: 'USD' },
                units: '0',
                price: null,
                amount: '120.5',
                fee: '0',
                fx_rate: null,
                description: 'VOO dividend',
              },
              {
                transaction_id: 'tx-2',
                type: 'EXTERNAL_ASSET_TRANSFER_IN',
                date: '2024-06-01T15:00:00Z',
                instrument: { kind: 'stock', id: 'sym-shop', symbol: 'SHOP.TO', raw_symbol: 'SHOP' },
                priced_in: { kind: 'cash', code: 'CAD' },
                units: '10',
                price: null,
                amount: '0',
                fee: '0',
                fx_rate: null,
                description: 'Transfer in SHOP',
              },
            ],
            pagination: { offset: 0, limit: 1000, total: 4 },
          },
    'GET /api/v1/accounts/acct-1/holdings': {
      positions: [
        {
          symbol: {
            symbol: { id: 'sym-voo', symbol: 'VOO', description: 'Vanguard S&P 500 ETF', currency: { code: 'USD' } },
          },
          units: 80,
          price: 500,
          average_purchase_price: 400,
          open_pnl: 8000,
        },
        {
          symbol: { symbol: { id: 'sym-shop', symbol: 'SHOP.TO', description: 'Shopify', currency: { code: 'CAD' } } },
          units: 10,
          price: 150,
          average_purchase_price: 100,
        },
      ],
    },
  },
  (h, u, o) =>
    u.searchParams.get('clientId') === fields.clientId &&
    u.searchParams.has('timestamp') &&
    h.Signature ===
      mac(
        'sha256',
        fields.consumerKey,
        `{"content":${o.body ?? null},"path":"${u.pathname}","query":"${u.search.slice(1)}"}`,
        'base64',
      ),
);
