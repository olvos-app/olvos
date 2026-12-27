// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { fakeApi, mac, pub } from './lib/fake-api.mjs';
export const fields = {
  apiKey: 'synthetic-bitget-key-123456',
  apiSecret: 'synthetic-bitget-secret-123456',
  passphrase: 'synthetic-passphrase',
};
export const { fetch } = fakeApi(
  {
    'GET /api/v2/spot/account/assets': {
      code: '00000',
      data: [
        { coin: 'BTC', available: '0.05', frozen: '0', locked: '0' },
        { coin: 'USDT', available: '20', frozen: '0', locked: '0' },
      ],
    },
    'GET /api/v2/spot/market/tickers': pub({ data: [{ symbol: 'BTCUSDT', lastPr: '60000' }] }),
  },
  (h, u) =>
    h['ACCESS-KEY'] === fields.apiKey &&
    h['ACCESS-PASSPHRASE'] === fields.passphrase &&
    h['ACCESS-SIGN'] ===
      mac('sha256', fields.apiSecret, `${h['ACCESS-TIMESTAMP']}GET${u.pathname}${u.search}`, 'base64'),
);
/** Where its prices come from. */
export const prices = /\/tickers$/;
/** Errors it sends with HTTP 200. */
export const errors = [{ code: '40006', msg: 'Invalid ACCESS_KEY', data: null }];
