// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { fakeApi, pub } from './lib/fake-api.mjs';
export const fields = { addresses: 'Gx1aMx8jXxW2ZJYP8tFk2gKdXo6Hk8w1ZqFQvZ3uYbLp' };
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const api = fakeApi({
  'POST api.mainnet-beta.solana.com/': pub(null),
  'GET /price/v3': pub({ So11111111111111111111111111111111111111112: { usdPrice: 150 }, [USDC]: { usdPrice: 1 } }),
});
// RPC answers depend on the method, so wrap the router.
const route = api.fetch;
export async function rpcFetch(url, options = {}) {
  if (new URL(url).hostname === 'api.mainnet-beta.solana.com') {
    const { method, params } = JSON.parse(options.body);
    const result =
      method === 'getBalance'
        ? { value: 2500000000 }
        : params[1].programId.startsWith('Tokenkeg')
          ? { value: [{ account: { data: { parsed: { info: { mint: USDC, tokenAmount: { uiAmount: 40 } } } } } }] }
          : { value: [] };
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  }
  return route(url, options);
}
export { rpcFetch as fetch };
/** Where its prices come from. */
export const prices = /\/price\/v3$/;
/** Errors it sends with HTTP 200. */
export const errors = [{ jsonrpc: '2.0', id: 1, error: { code: -32005, message: 'Node is behind' } }];
