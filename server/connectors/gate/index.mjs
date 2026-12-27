// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Gate: spot balances via a read-only API v4 key (HMAC-SHA512).
// Docs: https://www.gate.io/docs/developers/apiv4/#list-spot-accounts
import { defineExchange, hmac, listOf, pricesOf, qty, readOnlyStep, sha, valueWith } from '../lib/crypto.mjs';

const API = 'https://api.gateio.ws';

export default defineExchange({
  id: 'gate',
  name: 'Gate',
  description: 'Spot account balances, valued at Gate market prices.',
  website: 'https://www.gate.io',
  docs: 'https://www.gate.io/help/guide/common/17405',
  steps: [
    'In Gate, open API Management and create an API v4 key.',
    `${readOnlyStep} (spot “Read only”).`,
    'Copy the key and secret.',
  ],
  fields: [
    { name: 'apiKey', label: 'API key', type: 'secret' },
    { name: 'apiSecret', label: 'API secret', type: 'secret' },
  ],
  async holdings(ctx, http) {
    const { apiKey, apiSecret } = ctx.credentials;
    const path = '/api/v4/spot/accounts';
    const ts = String(Math.floor(ctx.now().getTime() / 1000));
    const data = await http.json(API + path, {
      headers: {
        KEY: apiKey,
        Timestamp: ts,
        SIGN: hmac('sha512', apiSecret, ['GET', path, '', sha('sha512', ''), ts].join('\n')),
      },
    });
    const prices = pricesOf(
      listOf(await http.json(`${API}/api/v4/spot/tickers`), 'Gate')
        .filter(t => t.currency_pair?.endsWith('_USDT'))
        .map(t => [t.currency_pair.slice(0, -5), t.last]),
      'Gate',
    );
    return {
      holdings: listOf(data, 'Gate').map(a => {
        const amount = qty(a.available) + qty(a.locked);
        return { asset: a.currency, amount, usd: valueWith(prices, a.currency, amount) };
      }),
    };
  },
});
