// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Crypto.com Exchange: wallet balances (with USD market values) via a read-only API key.
// Docs: https://exchange-docs.crypto.com/exchange/v1/rest-ws/index.html#private-user-balance
import { defineExchange, hmac, listOf, qty, readOnlyStep, refused } from '../lib/crypto.mjs';

const API = 'https://api.crypto.com/exchange/v1/';
const REFUSALS = { 40101: 'authentication', 40102: 'authentication', 40103: 'authentication', 42901: 'rate_limit' };

export default defineExchange({
  id: 'cryptocom',
  name: 'Crypto.com Exchange',
  description:
    'Exchange wallet balances with USD market values. (The Crypto.com App has no API; export its CSV instead.)',
  website: 'https://crypto.com/exchange',
  docs: 'https://help.crypto.com/en/articles/3511424-api',
  steps: [
    'In the Crypto.com Exchange, open Settings → API Keys and create a key.',
    `${readOnlyStep} (“Can Read” only).`,
    'Copy the API key and secret key.',
  ],
  fields: [
    { name: 'apiKey', label: 'API key', type: 'secret' },
    { name: 'apiSecret', label: 'Secret key', type: 'secret' },
  ],
  async holdings(ctx, http) {
    const { apiKey, apiSecret } = ctx.credentials;
    const method = 'private/user-balance';
    const id = ctx.now().getTime();
    const nonce = id;
    const body = {
      id,
      method,
      api_key: apiKey,
      params: {},
      nonce,
      sig: hmac('sha256', apiSecret, `${method}${id}${apiKey}${nonce}`),
    };
    const data = await http.json(API + method, { method: 'POST', body });
    if (Number(data?.code) !== 0) throw refused('Crypto.com', REFUSALS[data?.code]);
    return {
      holdings: listOf(data.result?.data?.[0]?.position_balances, 'Crypto.com').map(p => ({
        asset: p.instrument_name,
        amount: qty(p.quantity),
        usd: p.market_value == null || p.market_value === '' ? null : qty(p.market_value),
      })),
    };
  },
});
