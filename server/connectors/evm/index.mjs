// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Ethereum and EVM networks by public address (MetaMask, Rabby, Ledger, Coinbase Wallet, Safe, …).
// Native coins and tokens via Etherscan's multichain API (free key); prices via CoinGecko.
// Tokens without a market price (often spam) are left out of the total.
import { cryptoSnapshot, listOf, refused } from '../lib/crypto.mjs';
import { memo } from '../lib/memo.mjs';
import { addressList, sameWallet, walletId } from '../lib/wallets.mjs';
import { ConnectorError, createHttp, defineConnector } from '../sdk.mjs';

const ETHERSCAN = 'https://api.etherscan.io/v2/api';
const COINGECKO = 'https://api.coingecko.com/api/v3';
export const CHAINS = {
  ethereum: { id: 1, native: 'ETH', coin: 'ethereum', platform: 'ethereum' },
  base: { id: 8453, native: 'ETH', coin: 'ethereum', platform: 'base' },
  arbitrum: { id: 42161, native: 'ETH', coin: 'ethereum', platform: 'arbitrum-one' },
  optimism: { id: 10, native: 'ETH', coin: 'ethereum', platform: 'optimistic-ethereum' },
  polygon: { id: 137, native: 'POL', coin: 'polygon-ecosystem-token', platform: 'polygon-pos' },
  bsc: { id: 56, native: 'BNB', coin: 'binancecoin', platform: 'binance-smart-chain' },
};
const MAX_TOKENS = 40;
const TRANSFERS = 1000; // the latest of each address
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function load(ctx) {
  return memo(ctx, 'evm', async () => {
    const http = createHttp({ provider: 'Etherscan', fetchImpl: ctx.fetch });
    const prices = createHttp({ provider: 'CoinGecko', fetchImpl: ctx.fetch });
    const delay = ctx.rateLimitMs ?? 220; // free Etherscan keys allow ~5 requests per second
    const call = async params => {
      await pause(delay);
      const data = await http.json(ETHERSCAN, { query: { ...params, apikey: ctx.credentials.apiKey } });
      if (data?.status === '0' && !/no transactions/i.test(String(data.message))) {
        if (/invalid api key|missing/i.test(String(data.result))) {
          throw new ConnectorError('authentication', 'Etherscan rejected the API key.');
        }
        if (/not supported|upgrade/i.test(String(data.result))) return null;
        throw refused('Etherscan', /rate limit/i.test(String(data.result)) ? 'rate_limit' : 'provider');
      }
      return data?.result;
    };
    // A balance in the coin's smallest unit; an answer that isn't one was not read.
    const units = value => {
      if (!/^\d+$/.test(String(value))) throw refused('Etherscan');
      return Number(value);
    };
    // Without a key CoinGecko answers about five calls a minute.
    let asked = 0;
    const quotes = async (path, query) => {
      if (++asked > 4) await pause(ctx.rateLimitMs ?? 12_500);
      return prices.json(`${COINGECKO}${path}`, { query: { ...query, vs_currencies: 'usd' } });
    };
    const holdings = [];
    const warnings = [];
    const natives = new Set();
    for (const chain of ctx.credentials.chains) {
      const cfg = CHAINS[chain];
      const tokens = new Map();
      const readable = [];
      let cut = false;
      for (const address of ctx.credentials.addresses) {
        const wei = await call({ chainid: cfg.id, module: 'account', action: 'balance', address, tag: 'latest' });
        if (wei === null) {
          warnings.push(`${chain}: not available with this Etherscan plan.`);
          break;
        }
        readable.push(address);
        natives.add(cfg.coin);
        holdings.push({ asset: cfg.native, amount: units(wei) / 1e18, native: true, coin: cfg.coin });
        const transfers = listOf(
          await call({
            chainid: cfg.id,
            module: 'account',
            action: 'tokentx',
            address,
            page: 1,
            offset: TRANSFERS,
            sort: 'desc',
          }),
          'Etherscan',
        );
        cut ||= transfers.length >= TRANSFERS;
        for (const t of transfers) {
          const key = String(t.contractAddress).toLowerCase();
          if (!tokens.has(key)) {
            tokens.set(key, {
              contract: key,
              symbol: String(t.tokenSymbol || '?').slice(0, 16),
              decimals: Number(t.tokenDecimal || 18),
              amount: 0,
              usedAt: 0,
            });
          }
          const token = tokens.get(key);
          token.usedAt = Math.max(token.usedAt, Number(t.timeStamp) || 0);
        }
      }
      // Every token found is asked for at every address: one may hold what only another's transfers show.
      const checked = [...tokens.values()]
        .sort((a, b) => b.usedAt - a.usedAt || a.contract.localeCompare(b.contract))
        .slice(0, MAX_TOKENS);
      for (const address of readable) {
        for (const token of checked) {
          const raw = await call({
            chainid: cfg.id,
            module: 'account',
            action: 'tokenbalance',
            contractaddress: token.contract,
            address,
            tag: 'latest',
          });
          token.amount += units(raw) / 10 ** token.decimals;
        }
      }
      if (tokens.size > MAX_TOKENS) {
        warnings.push(`${chain}: only the ${MAX_TOKENS} most recently used tokens were checked.`);
      }
      if (cut) {
        warnings.push(
          `${chain}: tokens were looked for in the latest 1,000 transfers of each address; others may be missing.`,
        );
      }
      const held = checked.filter(t => t.amount > 0);
      if (held.length) {
        const quote = await quotes(`/simple/token_price/${cfg.platform}`, {
          contract_addresses: held.map(t => t.contract).join(','),
        });
        for (const t of held) {
          holdings.push({
            asset: t.symbol,
            amount: t.amount,
            usd: quote?.[t.contract]?.usd != null ? t.amount * quote[t.contract].usd : null,
          });
        }
      }
    }
    const coinPrices = natives.size ? await quotes('/simple/price', { ids: [...natives].join(',') }) : {};
    for (const h of holdings) {
      if (h.coin) h.usd = coinPrices?.[h.coin]?.usd != null ? h.amount * coinPrices[h.coin].usd : null;
    }
    return cryptoSnapshot(ctx, {
      institution: 'Ethereum & EVM',
      accountId: `evm:${walletId(ctx.credentials)}`,
      name: 'EVM wallet',
      holdings: holdings.map(({ coin: _coin, ...h }) => h),
      warnings: [
        ...warnings,
        'Tokens without a market price (often spam) and DeFi positions (liquidity pools, lending) are not included.',
      ],
    });
  });
}

export default defineConnector({
  id: 'evm',
  version: 1,
  name: 'Ethereum & EVM wallet',
  category: 'crypto',
  description:
    'MetaMask, Rabby, Ledger, Coinbase Wallet and any EVM wallet: ETH and tokens on Ethereum, Base, Arbitrum, Optimism, Polygon and BNB Chain.',
  regions: ['Global'],
  website: 'https://etherscan.io',
  docs: 'https://docs.etherscan.io/getting-started/viewing-api-usage-statistics',
  provides: ['balances', 'positions', 'history'],
  auth: {
    type: 'public',
    steps: [
      'Create a free Etherscan account and an API key (Etherscan → API Keys). One key works for all supported networks.',
      'Copy your wallet addresses (0x…). Public addresses only: never enter a seed phrase or private key anywhere.',
    ],
    fields: [
      { name: 'addresses', label: 'Wallet addresses', type: 'textarea', placeholder: '0x…', help: 'One per line.' },
      { name: 'apiKey', label: 'Etherscan API key', type: 'secret' },
      {
        name: 'chains',
        label: 'Networks',
        type: 'text',
        placeholder: 'ethereum, base, arbitrum',
        optional: true,
        help: `Default: ethereum. Available: ${Object.keys(CHAINS).join(', ')}.`,
      },
    ],
  },
  validate(input) {
    const addresses = addressList(input?.addresses, /^0x[0-9a-fA-F]{40}$/, 'EVM');
    const apiKey = String(input?.apiKey ?? '').trim();
    if (!/^[A-Za-z0-9]{20,64}$/.test(apiKey)) throw new ConnectorError('credentials', 'Enter your Etherscan API key.');
    const chains = String(input?.chains || 'ethereum')
      .toLowerCase()
      .split(/[\s,]+/)
      .filter(Boolean);
    const unknown = chains.find(c => !CHAINS[c]);
    if (unknown) {
      throw new ConnectorError(
        'credentials',
        `Unknown network “${unknown}”. Available: ${Object.keys(CHAINS).join(', ')}.`,
      );
    }
    return { addresses, apiKey, chains: [...new Set(chains)] };
  },
  reconnect: sameWallet,
  read: async ctx => (await load(ctx)).snapshot,
  details: async ctx => (await load(ctx)).details,
});
