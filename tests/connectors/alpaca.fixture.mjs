// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { fakeApi } from './lib/fake-api.mjs';
export const fields = { keyId: 'AKSYNTHETICKEY000001', secretKey: 'synthetic-alpaca-secret-000001' };
export const { fetch } = fakeApi(
  {
    '/v2/account': { account_number: 'PA0000001', currency: 'USD', equity: '25250.50', cash: '1250.50' },
    '/v2/positions': [
      {
        asset_id: 'asset-spy',
        symbol: 'SPY',
        qty: '40',
        cost_basis: '18000',
        unrealized_pl: '4000',
        asset_class: 'us_equity',
        side: 'long',
      },
      {
        asset_id: 'asset-btc',
        symbol: 'BTC/USD',
        qty: '0.03',
        cost_basis: '1500',
        unrealized_pl: '500',
        asset_class: 'crypto',
        side: 'long',
      },
    ],
    '/v2/account/portfolio/history': { timestamp: [1735689600, 1735776000], equity: [24000, 25250.5] },
    '/v2/account/activities': [
      {
        id: 'act-1',
        activity_type: 'DIV',
        date: '2025-01-02',
        net_amount: '35.20',
        symbol: 'SPY',
        description: 'SPY dividend',
      },
      { id: 'act-2', activity_type: 'CSD', date: '2024-12-01', net_amount: '5000' },
    ],
  },
  h => h['APCA-API-KEY-ID'] === fields.keyId && h['APCA-API-SECRET-KEY'] === fields.secretKey,
);
