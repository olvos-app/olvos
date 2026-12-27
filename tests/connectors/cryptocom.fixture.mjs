// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { fakeApi, mac } from './lib/fake-api.mjs';
export const fields = { apiKey: 'synthetic-cryptocom-key-123456', apiSecret: 'synthetic-cryptocom-secret-123456' };
export const { fetch } = fakeApi(
  {
    'POST /exchange/v1/private/user-balance': {
      code: 0,
      result: {
        data: [
          {
            position_balances: [
              { instrument_name: 'CRO', quantity: '1000', market_value: '90' },
              { instrument_name: 'BTC', quantity: '0.01', market_value: '600' },
            ],
          },
        ],
      },
    },
  },
  (h, u, o) => {
    const { id, method, api_key: key, params, nonce, sig } = JSON.parse(o.body || '{}');
    // Parameters are signed as sorted names and values; this request has none.
    return (
      key === fields.apiKey &&
      Object.keys(params).length === 0 &&
      u.pathname.endsWith(`/${method}`) &&
      sig === mac('sha256', fields.apiSecret, `${method}${id}${key}${nonce}`)
    );
  },
);
/** Errors it sends with HTTP 200. */
export const errors = [{ code: 40101, message: 'UNAUTHORIZED' }];
