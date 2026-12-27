// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Bitget: spot balances via a read-only API key (HMAC-SHA256 + passphrase).
// Docs: https://www.bitget.com/api-doc/spot/account/Get-Account-Assets
import { defineExchange, hmac, listOf, pricesOf, qty, refused, valueWith } from '../lib/crypto.mjs';

const API = 'https://api.bitget.com';
// Its own codes (docs/classic/error-code/restapi): anything but 00000 is a refusal, one not listed a passing error.
const REFUSALS = {
  40006: 'authentication',
  40009: 'authentication',
  40012: 'authentication',
  40014: 'permission',
  40018: 'permission',
  40025: 'permission',
  40036: 'authentication',
  40037: 'authentication',
  40038: 'permission',
  429: 'rate_limit',
};

export default defineExchange({
  id: 'bitget',
  name: 'Bitget',
  description: 'Spot wallet balances, valued at Bitget market prices.',
  website: 'https://www.bitget.com',
  docs: 'https://www.bitget.com/support/articles/12560603785573',
  steps: [
    'In Bitget, open Profile → API Key Management and create a system-generated key with a passphrase.',
    'Choose “Read-only” as the permission. Never allow trading or withdrawals.',
    'Copy the API key, secret key and passphrase.',
  ],
  fields: [
    { name: 'apiKey', label: 'API key', type: 'secret' },
    { name: 'apiSecret', label: 'Secret key', type: 'secret' },
    { name: 'passphrase', label: 'Passphrase', type: 'secret' },
  ],
  async holdings(ctx, http) {
    const { apiKey, apiSecret, passphrase } = ctx.credentials;
    const path = '/api/v2/spot/account/assets';
    const ts = String(ctx.now().getTime());
    const data = await http.json(API + path, {
      headers: {
        'ACCESS-KEY': apiKey,
        'ACCESS-SIGN': hmac('sha256', apiSecret, `${ts}GET${path}`, 'base64'),
        'ACCESS-TIMESTAMP': ts,
        'ACCESS-PASSPHRASE': passphrase,
        locale: 'en-US',
      },
    });
    if (data?.code !== '00000') throw refused('Bitget', REFUSALS[data?.code]);
    const tickers = await http.json(`${API}/api/v2/spot/market/tickers`);
    const prices = pricesOf(
      listOf(tickers?.data, 'Bitget')
        .filter(t => t.symbol?.endsWith('USDT'))
        .map(t => [t.symbol.slice(0, -4), t.lastPr]),
      'Bitget',
    );
    return {
      holdings: listOf(data.data, 'Bitget').map(b => {
        const amount = qty(b.available) + qty(b.frozen) + qty(b.locked);
        return { asset: b.coin, amount, usd: valueWith(prices, b.coin, amount) };
      }),
    };
  },
});
