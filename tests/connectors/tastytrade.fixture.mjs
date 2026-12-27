// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { fakeApi } from './lib/fake-api.mjs';
export const fields = { clientSecret: 'synthetic-tasty-client-secret', refreshToken: 'synthetic-tasty-refresh-token' };
export const { fetch } = fakeApi(
  {
    'POST /oauth/token': { access_token: 'synthetic-tasty-access', expires_in: 900 },
    '/customers/me/accounts': {
      data: { items: [{ account: { 'account-number': '5WT00001', nickname: 'Individual' } }] },
    },
    '/accounts/5WT00001/balances': { data: { 'net-liquidating-value': '30400.00', 'cash-balance': '400.00' } },
    // Transactions newest first, two pages of two, with the provider's net values and Credit/Debit effects.
    '/accounts/5WT00001/transactions': u =>
      u.searchParams.get('page-offset') === '1'
        ? {
            data: {
              items: [
                {
                  id: 1,
                  'transaction-type': 'Money Movement',
                  'transaction-sub-type': 'Deposit',
                  'executed-at': '2024-05-01T13:00:00Z',
                  'transaction-date': '2024-05-01',
                  description: 'ACH deposit',
                  'net-value': '25000.00',
                  'net-value-effect': 'Credit',
                  currency: 'USD',
                },
                {
                  id: 2,
                  'transaction-type': 'Trade',
                  'transaction-sub-type': 'Buy to Open',
                  action: 'Buy to Open',
                  'executed-at': '2024-06-01T14:00:00Z',
                  'transaction-date': '2024-06-01',
                  symbol: 'MSFT',
                  'underlying-symbol': 'MSFT',
                  'instrument-type': 'Equity',
                  quantity: '50',
                  price: '400.00',
                  value: '20000.00',
                  'value-effect': 'Debit',
                  'net-value': '20001.00',
                  'net-value-effect': 'Debit',
                  commission: '1.00',
                  'clearing-fees': '0.00',
                  'regulatory-fees': '0.00',
                  currency: 'USD',
                },
              ],
            },
            pagination: { 'per-page': 2000, 'page-offset': 1, 'total-pages': 2, 'total-items': 4 },
          }
        : {
            data: {
              items: [
                {
                  id: 4,
                  'transaction-type': 'Trade',
                  'transaction-sub-type': 'Sell to Open',
                  action: 'Sell to Open',
                  'executed-at': '2025-01-10T14:00:00Z',
                  'transaction-date': '2025-01-10',
                  symbol: 'SPY 250620P500',
                  'underlying-symbol': 'SPY',
                  'instrument-type': 'Equity Option',
                  quantity: '2',
                  price: '5.00',
                  value: '1000.00',
                  'value-effect': 'Credit',
                  'net-value': '998.70',
                  'net-value-effect': 'Credit',
                  commission: '1.00',
                  'clearing-fees': '0.20',
                  'regulatory-fees': '0.10',
                  currency: 'USD',
                },
                {
                  id: 3,
                  'transaction-type': 'Money Movement',
                  'transaction-sub-type': 'Dividend',
                  'executed-at': '2024-09-12T12:00:00Z',
                  'transaction-date': '2024-09-12',
                  symbol: 'MSFT',
                  'underlying-symbol': 'MSFT',
                  description: 'Dividend MSFT',
                  'net-value': '37.50',
                  'net-value-effect': 'Credit',
                  currency: 'USD',
                },
              ],
            },
            pagination: { 'per-page': 2000, 'page-offset': 0, 'total-pages': 2, 'total-items': 4 },
          },
    '/accounts/5WT00001/positions': {
      data: {
        items: [
          {
            symbol: 'MSFT',
            'underlying-symbol': 'MSFT',
            'instrument-type': 'Equity',
            quantity: 50,
            multiplier: 1,
            'average-open-price': '400',
            'close-price': '420',
            'quantity-direction': 'Long',
            'created-at': '2024-06-01T14:00:00Z',
          },
          {
            symbol: 'SPY 250620P500',
            'underlying-symbol': 'SPY',
            'instrument-type': 'Equity Option',
            quantity: 2,
            multiplier: 100,
            'average-open-price': '5',
            'close-price': '3',
            'quantity-direction': 'Short',
            'created-at': '2025-01-10T14:00:00Z',
          },
        ],
      },
    },
  },
  (h, u, options) =>
    u.pathname === '/oauth/token'
      ? JSON.parse(options.body).refresh_token === fields.refreshToken
      : h.Authorization === 'Bearer synthetic-tasty-access',
);
