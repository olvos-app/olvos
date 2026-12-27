// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Bitcoin wallet by public address (works for any wallet: Ledger, Trezor, Sparrow, BlueWallet, …).
// Balances and the BTC price come from the public mempool.space API; no keys are needed.
import { cryptoSnapshot, refused } from '../lib/crypto.mjs';
import { memo } from '../lib/memo.mjs';
import { addressList, sameWallet, walletId } from '../lib/wallets.mjs';
import { createHttp, defineConnector } from '../sdk.mjs';

const API = 'https://mempool.space/api';
const ADDRESS = /^(bc1[02-9ac-hj-np-z]{11,71}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/;

async function load(ctx) {
  return memo(ctx, 'bitcoin', async () => {
    const http = createHttp({ provider: 'mempool.space', fetchImpl: ctx.fetch });
    let sats = 0;
    for (const address of ctx.credentials.addresses) {
      const a = await http.json(`${API}/address/${address}`);
      const s = x => Number(x?.funded_txo_sum) - Number(x?.spent_txo_sum);
      const held = s(a?.chain_stats) + s(a?.mempool_stats);
      if (!Number.isFinite(held)) throw refused('mempool.space');
      sats += held;
    }
    const price = Number((await http.json(`${API}/v1/prices`))?.USD);
    const btc = sats / 1e8;
    return cryptoSnapshot(ctx, {
      institution: 'Bitcoin',
      accountId: `bitcoin:${walletId(ctx.credentials)}`,
      name: 'Bitcoin wallet',
      holdings: [
        { asset: 'BTC', amount: btc, native: true, usd: Number.isFinite(price) && price > 0 ? btc * price : null },
      ],
      warnings: ['Add every receiving address you use; extended public keys (xpub) are not supported yet.'],
    });
  });
}

export default defineConnector({
  id: 'bitcoin',
  version: 1,
  name: 'Bitcoin wallet',
  category: 'crypto',
  description: 'Any Bitcoin wallet (Ledger, Trezor, Sparrow, BlueWallet…) by public address. No keys needed.',
  regions: ['Global'],
  website: 'https://mempool.space',
  provides: ['balances', 'positions', 'history'],
  auth: {
    type: 'public',
    steps: [
      'Copy your wallet’s receiving addresses (bc1…, 1… or 3…). Public addresses only: never enter a seed phrase or private key anywhere.',
    ],
    fields: [
      {
        name: 'addresses',
        label: 'Bitcoin addresses',
        type: 'textarea',
        placeholder: 'bc1q…\nbc1q…',
        help: 'One per line.',
      },
    ],
  },
  validate: input => ({ addresses: addressList(input?.addresses, ADDRESS, 'Bitcoin') }),
  reconnect: sameWallet,
  read: async ctx => (await load(ctx)).snapshot,
  details: async ctx => (await load(ctx)).details,
});
