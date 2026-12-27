// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { fakeApi, mac, pub } from './lib/fake-api.mjs';
export const fields = { apiKey: 'synthetic-bitstamp-key-123456', apiSecret: 'synthetic-bitstamp-secret-123456' };
export const { fetch } = fakeApi(
  {
    'POST /api/v2/account_balances/': [
      { currency: 'btc', total: '0.4', available: '0.4' },
      { currency: 'usd', total: '150', available: '150' },
    ],
    'GET /api/v2/ticker/': pub([{ pair: 'BTC/USD', last: '60000' }]),
  },
  (h, u) =>
    h['X-Auth'] === `BITSTAMP ${fields.apiKey}` &&
    h['X-Auth-Signature'] ===
      mac(
        'sha256',
        fields.apiSecret,
        `${h['X-Auth']}POST${u.host}${u.pathname}${u.search}${h['X-Auth-Nonce']}${h['X-Auth-Timestamp']}${h['X-Auth-Version']}`,
      ),
);
/** Where its prices come from. */
export const prices = /\/ticker\/$/;
/** Errors it sends with HTTP 200. */
export const errors = [{ status: 'error', reason: 'API key not found', code: 'API0001' }];
