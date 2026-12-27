// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { fakeApi, pub } from './lib/fake-api.mjs';
export const fields = {
  addresses: '0x1111111111111111111111111111111111111111',
  apiKey: 'SYNTHETICETHERSCANKEY12345',
  chains: 'ethereum, base',
};
const USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
const SPAM = '0x00000000000000000000000000000000deadbeef';
export const { fetch } = fakeApi(
  {
    'GET /v2/api': u => {
      const p = Object.fromEntries(u.searchParams);
      if (p.action === 'balance') {
        return { status: '1', message: 'OK', result: p.chainid === '1' ? '2000000000000000000' : '500000000000000000' };
      }
      if (p.action === 'tokentx') {
        return p.chainid === '1'
          ? {
              status: '1',
              result: [
                { contractAddress: USDC, tokenSymbol: 'USDC', tokenDecimal: '6' },
                { contractAddress: SPAM, tokenSymbol: 'FREE', tokenDecimal: '18' },
              ],
            }
          : { status: '0', message: 'No transactions found', result: [] };
      }
      if (p.action === 'tokenbalance') {
        return { status: '1', result: p.contractaddress === USDC ? '250000000' : '1000000000000000000000' };
      }
      return { status: '0', result: 'unknown' };
    },
    'GET /api/v3/simple/token_price/ethereum': pub({ [USDC]: { usd: 1 } }),
    'GET /api/v3/simple/price': pub({ ethereum: { usd: 3000 } }),
  },
  (h, u) => u.hostname !== 'api.etherscan.io' || u.searchParams.get('apikey') === fields.apiKey,
);
/** Where its prices come from. */
export const prices = /\/simple\/price$/;
/** Errors it sends with HTTP 200. */
export const errors = [
  { status: '0', message: 'NOTOK', result: 'Max rate limit reached' },
  { status: '0', message: 'NOTOK', result: 'Unexpected error' },
];
