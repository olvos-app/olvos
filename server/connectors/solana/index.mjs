// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Solana wallet by public address (Phantom, Solflare, Backpack, Ledger…): SOL and SPL tokens via
// Solana JSON-RPC, prices via Jupiter. No keys needed (a private RPC URL is optional).
import { cryptoSnapshot, listOf, refused } from '../lib/crypto.mjs';
import { memo } from '../lib/memo.mjs';
import { addressList, sameWallet, walletId } from '../lib/wallets.mjs';
import { ConnectorError, createHttp, defineConnector } from '../sdk.mjs';

const PUBLIC_RPC = 'https://api.mainnet-beta.solana.com';
const PRICES = 'https://api.jup.ag/price/v3';
const PRICES_A_CALL = 50;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const SOL = 'So11111111111111111111111111111111111111112';
const TOKEN_PROGRAMS = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'];
const KNOWN = {
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: 'USDC',
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: 'USDT',
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: 'JUP',
  DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: 'BONK',
  mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So: 'mSOL',
  J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: 'JitoSOL',
};

const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_TOKENS = 1_000;

async function load(ctx) {
  return memo(ctx, 'solana', async () => {
    const http = createHttp({ provider: 'Solana', fetchImpl: ctx.fetch });
    const rpc = async (method, params) => {
      const data = await http.json(ctx.credentials.rpcUrl || PUBLIC_RPC, {
        method: 'POST',
        body: { jsonrpc: '2.0', id: 1, method, params },
      });
      if (data?.error || data?.result === undefined) throw refused('Solana');
      return data.result;
    };
    const amounts = new Map([[SOL, 0]]);
    for (const address of ctx.credentials.addresses) {
      const lamports = (await rpc('getBalance', [address]))?.value;
      if (!Number.isFinite(lamports)) throw refused('Solana');
      amounts.set(SOL, amounts.get(SOL) + lamports / 1e9);
      for (const programId of TOKEN_PROGRAMS) {
        const answer = await rpc('getTokenAccountsByOwner', [address, { programId }, { encoding: 'jsonParsed' }]);
        const accounts = listOf(answer?.value, 'Solana');
        for (const a of accounts) {
          const info = a.account?.data?.parsed?.info;
          const amount = Number(info?.tokenAmount?.uiAmount || 0);
          if (MINT.test(info?.mint) && amount > 0) amounts.set(info.mint, (amounts.get(info.mint) || 0) + amount);
        }
      }
    }
    // The ones known by name first, then in the order the chain lists them.
    const held = [...amounts.keys()].sort((a, b) => (b === SOL || b in KNOWN) - (a === SOL || a in KNOWN));
    const mints = held.slice(0, MAX_TOKENS);
    const prices = createHttp({ provider: 'Jupiter', fetchImpl: ctx.fetch });
    const quotes = {};
    for (let at = 0; at < mints.length; at += PRICES_A_CALL) {
      // Without a key Jupiter answers one call every two seconds.
      if (at) await pause(ctx.rateLimitMs ?? 2_100);
      const ids = mints.slice(at, at + PRICES_A_CALL).join(',');
      Object.assign(quotes, await prices.json(PRICES, { query: { ids } }));
    }
    const holdings = mints.map(mint => {
      const price = Number(quotes[mint]?.usdPrice);
      const amount = amounts.get(mint);
      return {
        asset: mint === SOL ? 'SOL' : KNOWN[mint] || `${mint.slice(0, 4)}…${mint.slice(-4)}`,
        amount,
        native: mint === SOL,
        usd: Number.isFinite(price) && price > 0 ? amount * price : null,
      };
    });
    return cryptoSnapshot(ctx, {
      institution: 'Solana',
      accountId: `solana:${walletId(ctx.credentials)}`,
      name: 'Solana wallet',
      holdings,
      warnings: [
        'Staked SOL and DeFi positions are not included yet; tokens without a price are left out.',
        ...(held.length > mints.length
          ? [`Only ${MAX_TOKENS} of this wallet’s ${held.length} tokens were read; the others are not counted.`]
          : []),
      ],
    });
  });
}

export default defineConnector({
  id: 'solana',
  version: 1,
  name: 'Solana wallet',
  category: 'crypto',
  description: 'Phantom, Solflare, Backpack or any Solana wallet: SOL and tokens by public address. No keys needed.',
  regions: ['Global'],
  website: 'https://solana.com',
  provides: ['balances', 'positions', 'history'],
  auth: {
    type: 'public',
    steps: [
      'Copy your wallet address. Public addresses only: never enter a seed phrase or private key anywhere.',
      'Optional: add a private RPC URL (e.g. from Helius or QuickNode) if the public one is slow.',
    ],
    fields: [
      { name: 'addresses', label: 'Wallet addresses', type: 'textarea', help: 'One per line.' },
      { name: 'rpcUrl', label: 'RPC URL', type: 'text', optional: true, placeholder: PUBLIC_RPC },
    ],
  },
  validate(input) {
    const addresses = addressList(input?.addresses, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/, 'Solana');
    const rpcUrl = String(input?.rpcUrl ?? '').trim();
    if (rpcUrl && !/^https:\/\//.test(rpcUrl)) {
      throw new ConnectorError('credentials', 'The RPC URL must start with https://');
    }
    return { addresses, ...(rpcUrl ? { rpcUrl } : {}) };
  },
  reconnect: sameWallet,
  read: async ctx => (await load(ctx)).snapshot,
  details: async ctx => (await load(ctx)).details,
});
