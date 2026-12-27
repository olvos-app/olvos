// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { fakeApi } from './lib/fake-api.mjs';
export const fields = { apiKey: 'synthetic-t212-key-0001', apiSecret: 'synthetic-t212-secret-0001' };
const auth = `Basic ${Buffer.from(`${fields.apiKey}:${fields.apiSecret}`).toString('base64')}`;
export const { fetch } = fakeApi(
  {
    '/api/v0/equity/account/info': { id: 4242, currencyCode: 'EUR' },
    '/api/v0/equity/account/cash': { total: 10500, free: 500, invested: 9000, ppl: 1000 },
    '/api/v0/equity/portfolio': [
      {
        ticker: 'AAPL_US_EQ',
        quantity: 10,
        averagePrice: 150,
        currentPrice: 200,
        initialFillDate: '2024-03-01T10:00:00.000Z',
      },
      {
        ticker: 'VUSAl_EQ',
        quantity: 100,
        averagePrice: 6000,
        currentPrice: 6500,
        initialFillDate: '2024-05-01T10:00:00.000Z',
      },
    ],
    '/api/v0/equity/metadata/instruments': [
      { ticker: 'AAPL_US_EQ', shortName: 'AAPL', name: 'Apple', currencyCode: 'USD', type: 'STOCK' },
      { ticker: 'VUSAl_EQ', shortName: 'VUSA', name: 'Vanguard S&P 500', currencyCode: 'GBX', type: 'ETF' },
    ],
    // Historical events page newest first with nextPagePath; the fixture serves two pages of orders.
    '/api/v0/equity/history/dividends': {
      items: [
        {
          reference: 'div-1',
          ticker: 'AAPL_US_EQ',
          paidOn: '2025-02-14T00:00:00Z',
          amount: 2.1,
          currency: 'EUR',
          type: 'ORDINARY',
          quantity: 10,
        },
        {
          reference: 'int-1',
          ticker: 'EUR',
          paidOn: '2025-01-31T00:00:00Z',
          amount: 0.3,
          currency: 'EUR',
          type: 'INTEREST',
          quantity: 0,
        },
      ],
      nextPagePath: null,
    },
    '/api/v0/equity/history/transactions': {
      items: [
        { reference: 'wd-1', type: 'WITHDRAW', dateTime: '2025-03-01T09:00:00Z', amount: -100, currency: 'EUR' },
        { reference: 'dep-1', type: 'DEPOSIT', dateTime: '2024-02-28T09:00:00Z', amount: 9000, currency: 'EUR' },
      ],
      nextPagePath: null,
    },
    '/api/v0/equity/history/orders': u =>
      u.searchParams.get('cursor') === '2'
        ? {
            items: [
              {
                order: {
                  id: 1,
                  ticker: 'AAPL_US_EQ',
                  side: 'BUY',
                  status: 'FILLED',
                  createdAt: '2024-03-01T09:59:00Z',
                  currency: 'USD',
                },
                fill: {
                  id: 11,
                  filledAt: '2024-03-01T10:00:00Z',
                  price: 150,
                  quantity: 10,
                  type: 'TRADE',
                  walletImpact: {
                    currency: 'EUR',
                    fxRate: 1.08,
                    netValue: -1388.89,
                    realisedProfitLoss: 0,
                    taxes: [
                      {
                        name: 'CURRENCY_CONVERSION_FEE',
                        quantity: 2.08,
                        currency: 'EUR',
                        chargedAt: '2024-03-01T10:00:00Z',
                      },
                    ],
                  },
                },
              },
            ],
            nextPagePath: null,
          }
        : {
            items: [
              {
                order: {
                  id: 3,
                  ticker: 'VUSAl_EQ',
                  side: 'SELL',
                  status: 'FILLED',
                  createdAt: '2025-04-01T09:59:00Z',
                  currency: 'GBX',
                },
                fill: {
                  id: 31,
                  filledAt: '2025-04-01T10:00:00Z',
                  price: 6400,
                  quantity: 20,
                  type: 'TRADE',
                  walletImpact: {
                    currency: 'EUR',
                    fxRate: 0.85,
                    netValue: 1505.88,
                    realisedProfitLoss: 94.12,
                    taxes: [],
                  },
                },
              },
              {
                order: {
                  id: 2,
                  ticker: 'VUSAl_EQ',
                  side: 'BUY',
                  status: 'FILLED',
                  createdAt: '2024-05-01T09:59:00Z',
                  currency: 'GBX',
                },
                fill: {
                  id: 21,
                  filledAt: '2024-05-01T10:00:00Z',
                  price: 6000,
                  quantity: 120,
                  type: 'TRADE',
                  walletImpact: { currency: 'EUR', fxRate: 0.85, netValue: -8470.59, realisedProfitLoss: 0, taxes: [] },
                },
              },
            ],
            nextPagePath: '/api/v0/equity/history/orders?cursor=2&limit=50',
          },
  },
  h => h.Authorization === auth,
);
