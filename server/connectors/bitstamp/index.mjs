// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Bitstamp: account balances via a read-only API key (v2 HMAC-SHA256 authentication).
// Docs: https://www.bitstamp.net/api/#tag/Account-balances
import { randomUUID } from 'node:crypto';

import { defineExchange, hmac, listOf, pricesOf, qty, readOnlyStep, refused, valueWith } from '../lib/crypto.mjs';

const HOST = 'www.bitstamp.net';

// Its own codes (bitstamp.net/api, authentication): one not listed here is a passing error.
const REFUSALS = {
  API0001: 'authentication',
  API0002: 'permission', // the key's list of IP addresses
  API0003: 'permission',
  API0005: 'authentication',
  API0008: 'authentication',
  API0011: 'authentication',
  400.002: 'rate_limit',
};

export default defineExchange({
  id: 'bitstamp',
  name: 'Bitstamp',
  description: 'Account balances, valued at Bitstamp market prices.',
  website: 'https://www.bitstamp.net',
  docs: 'https://www.bitstamp.net/faq/how-do-i-create-an-api-key/',
  steps: [
    'In Bitstamp, open Settings → API access and create a new API key.',
    `${readOnlyStep} (only “Account balance”).`,
    'Activate the key, then copy the key and secret.',
  ],
  fields: [
    { name: 'apiKey', label: 'API key', type: 'secret' },
    { name: 'apiSecret', label: 'API secret', type: 'secret' },
  ],
  async holdings(ctx, http) {
    const { apiKey, apiSecret } = ctx.credentials;
    const path = '/api/v2/account_balances/';
    const nonce = randomUUID();
    const ts = String(ctx.now().getTime());
    const message = `BITSTAMP ${apiKey}POST${HOST}${path}${nonce}${ts}v2`;
    const balances = await http.json(`https://${HOST}${path}`, {
      method: 'POST',
      headers: {
        'X-Auth': `BITSTAMP ${apiKey}`,
        'X-Auth-Signature': hmac('sha256', apiSecret, message),
        'X-Auth-Nonce': nonce,
        'X-Auth-Timestamp': ts,
        'X-Auth-Version': 'v2',
      },
    });
    if (balances?.status === 'error') {
      throw refused('Bitstamp', REFUSALS[balances.code ?? balances.response_code]);
    }
    const prices = pricesOf(
      listOf(await http.json(`https://${HOST}/api/v2/ticker/`), 'Bitstamp')
        .filter(t => t.pair?.endsWith('/USD'))
        .map(t => [t.pair.slice(0, -4), t.last]),
      'Bitstamp',
    );
    return {
      holdings: listOf(balances, 'Bitstamp').map(b => ({
        asset: b.currency,
        amount: qty(b.total),
        usd: valueWith(prices, b.currency, b.total),
      })),
    };
  },
});
