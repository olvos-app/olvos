// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { fakeApi } from './lib/fake-api.mjs';
export const fields = { refreshToken: 'synthetic-questrade-refresh' };
export const { fetch } = fakeApi(
  {
    'GET login.questrade.com/oauth2/token': {
      access_token: 'synthetic-qt-access',
      refresh_token: 'synthetic-questrade-refresh',
      api_server: 'https://api01.iq.questrade.com/',
      expires_in: 1800,
    },
    'GET api01.iq.questrade.com/v1/accounts': { accounts: [{ number: '51000001', type: 'TFSA' }] },
    'GET api01.iq.questrade.com/v1/accounts/51000001/balances': {
      combinedBalances: [
        { currency: 'CAD', totalEquity: 41000, cash: 1000 },
        { currency: 'USD', totalEquity: 30000, cash: 730 },
      ],
    },
    // Activities come in 31-day windows; the fixture answers by window start with trades, a dividend and a deposit.
    'GET api01.iq.questrade.com/v1/accounts/51000001/activities': u => {
      const start = u.searchParams.get('startTime').slice(0, 10);
      const end = u.searchParams.get('endTime').slice(0, 10);
      const rows = [
        {
          tradeDate: '2025-01-15T00:00:00.000000-05:00',
          transactionDate: '2025-01-15T00:00:00.000000-05:00',
          action: 'Buy',
          symbol: 'XEQT.TO',
          symbolId: 9292,
          description: 'ISHARES CORE EQUITY ETF',
          currency: 'CAD',
          quantity: 100,
          price: 30,
          grossAmount: -3000,
          commission: -5.01,
          netAmount: -3005.01,
          type: 'Trades',
        },
        {
          tradeDate: '2024-12-30T00:00:00.000000-05:00',
          transactionDate: '2024-12-30T00:00:00.000000-05:00',
          action: '',
          symbol: 'XEQT.TO',
          symbolId: 9292,
          description: 'ISHARES CORE EQUITY ETF DIST',
          currency: 'CAD',
          quantity: 0,
          price: 0,
          grossAmount: 0,
          commission: 0,
          netAmount: 42.5,
          type: 'Dividends',
        },
        {
          tradeDate: '2024-10-02T00:00:00.000000-04:00',
          transactionDate: '2024-10-02T00:00:00.000000-04:00',
          action: 'CON',
          symbol: '',
          symbolId: 0,
          description: 'CONTRIBUTION',
          currency: 'CAD',
          quantity: 0,
          price: 0,
          grossAmount: 0,
          commission: 0,
          netAmount: 5000,
          type: 'Deposits',
        },
      ].filter(r => r.transactionDate.slice(0, 10) > start && r.transactionDate.slice(0, 10) <= end);
      return { activities: rows };
    },
    'GET api01.iq.questrade.com/v1/symbols': {
      symbols: [
        { symbolId: 9292, symbol: 'XEQT.TO', currency: 'CAD' },
        { symbolId: 8049, symbol: 'AAPL', currency: 'USD' },
      ],
    },
    'GET api01.iq.questrade.com/v1/accounts/51000001/positions': {
      positions: [
        { symbolId: 9292, symbol: 'XEQT.TO', openQuantity: 1000, totalCost: 30000, openPnl: 3000 },
        { symbolId: 8049, symbol: 'AAPL', openQuantity: 20, totalCost: 3000, openPnl: 1000 },
      ],
    },
  },
  (h, u) =>
    u.hostname === 'login.questrade.com'
      ? u.searchParams.get('refresh_token') === fields.refreshToken
      : h.Authorization === 'Bearer synthetic-qt-access',
);
