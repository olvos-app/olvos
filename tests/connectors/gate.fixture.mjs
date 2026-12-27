// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { digest, fakeApi, mac, pub } from './lib/fake-api.mjs';
export const fields = { apiKey: 'synthetic-gate-key-123456', apiSecret: 'synthetic-gate-secret-123456' };
export const { fetch } = fakeApi(
  {
    'GET /api/v4/spot/accounts': [{ currency: 'ETH', available: '2', locked: '0.5' }],
    'GET /api/v4/spot/tickers': pub([{ currency_pair: 'ETH_USDT', last: '3000' }]),
  },
  (h, u) =>
    h.KEY === fields.apiKey &&
    h.SIGN ===
      mac(
        'sha512',
        fields.apiSecret,
        `GET\n${u.pathname}\n${u.search.slice(1)}\n${digest('sha512', '', 'hex')}\n${h.Timestamp}`,
      ),
);
/** Where its prices come from. */
export const prices = /\/tickers$/;
/** Errors it sends with HTTP 200. */
export const errors = [{ label: 'INVALID_KEY', message: 'Invalid key provided' }];
