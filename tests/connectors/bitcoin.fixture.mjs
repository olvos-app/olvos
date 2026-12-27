// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { fakeApi, pub } from './lib/fake-api.mjs';
// BIP-173 example address; synthetic balances.
export const fields = { addresses: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq\n3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy' };
export const { fetch } = fakeApi({
  'GET /api/address/bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq': pub({
    chain_stats: { funded_txo_sum: 150000000, spent_txo_sum: 50000000 },
    mempool_stats: { funded_txo_sum: 0, spent_txo_sum: 0 },
  }),
  'GET /api/address/3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy': pub({
    chain_stats: { funded_txo_sum: 25000000, spent_txo_sum: 0 },
    mempool_stats: { funded_txo_sum: 0, spent_txo_sum: 0 },
  }),
  'GET /api/v1/prices': pub({ USD: 60000, EUR: 55000 }),
});
/** Where its prices come from. */
export const prices = /\/v1\/prices$/;
