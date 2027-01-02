// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// KuCoin: balances and ledgers in 24-hour windows (a year at most), thirty a sync, with a read-only key.
// Docs: https://www.kucoin.com/docs-new (a ledger amount is unsigned; `direction` says in or out)
import { DAY } from '../../../shared/core/period.mjs';
import {
  defineExchange,
  hmac,
  listOf,
  pricesOf,
  qty,
  readOnlyStep,
  refused,
  valueWith,
  windowedLedger,
} from '../lib/crypto.mjs';
import { plainNumber } from '../lib/numbers.mjs';
import { ConnectorError, toAmount } from '../sdk.mjs';

const API = 'https://api.kucoin.com';
const WINDOWS = 30;
const MAX_PAGES = 60; // of 500 rows, for one day
const CASH = new Set(['USD']);

// Its own codes (docs-new, error codes): anything but 200000 is a refusal, one not listed here a passing error.
const REFUSALS = {
  400001: 'authentication',
  400003: 'authentication',
  400004: 'authentication',
  400005: 'authentication',
  400006: 'permission',
  400007: 'permission',
  411100: 'permission',
  429000: 'rate_limit',
  200002: 'rate_limit',
  400305: 'rate_limit',
};

/** Ledger items as activities: trade legs, transfers, and rewards as zero-cost opens. */
export function ledgerActivities(items) {
  const out = [];
  for (const e of items) {
    const asset = String(e.currency || '').toUpperCase();
    const magnitude = Math.abs(Number(e.amount));
    if (!asset || !(magnitude > 0)) continue;
    const signed = e.direction === 'out' ? -magnitude : magnitude;
    const biz = String(e.bizType || '').toLowerCase();
    const date = new Date(Number(e.createdAt)).toISOString();
    const base = {
      externalId: `kucoin:${e.id}`,
      date,
      currency: 'USD',
      positionId: asset,
      ...(typeof e.balance === 'string' && CASH.has(asset) ? { balance: toAmount(e.balance, 'USD') } : {}),
    };
    const fee = Math.abs(Number(e.fee) || 0);
    if (CASH.has(asset)) {
      out.push({
        ...base,
        kind: /deposit/.test(biz)
          ? 'Deposit'
          : /withdraw/.test(biz)
            ? 'Withdrawal'
            : /trade|exchange/.test(biz)
              ? signed < 0
                ? 'TradeOpen'
                : 'TradeClose'
              : /transfer/.test(biz)
                ? 'Transfer'
                : 'Adjustment',
        description: `${e.bizType || 'movement'} USD`,
        amount: toAmount((signed - fee).toFixed(8), 'USD'),
      });
      continue;
    }
    if (/trade|exchange|instant|buy crypto|sell crypto|convert/.test(biz)) {
      out.push({
        ...base,
        kind: signed > 0 ? 'TradeOpen' : 'TradeClose',
        description: `${signed > 0 ? 'Bought' : 'Sold'} ${magnitude} ${asset}`,
        amount: '0.00',
        symbol: asset,
        quantity: plainNumber(magnitude),
      });
    } else if (/deposit|withdraw|transfer/.test(biz)) {
      out.push({
        ...base,
        kind: 'Transfer',
        description: `${e.bizType} ${asset}`,
        amount: '0.00',
        symbol: asset,
        quantity: plainNumber(signed - (signed < 0 ? fee : 0)),
      });
    } else if (
      /reward|bonus|staking|profit|distribution|airdrop|rebate|earn|vesting|interest/.test(biz) &&
      signed > 0
    ) {
      out.push({
        ...base,
        kind: 'TradeOpen',
        description: `${e.bizType} ${asset}`,
        amount: '0.00',
        symbol: asset,
        quantity: plainNumber(magnitude),
      });
    } else {
      out.push({
        ...base,
        kind: 'Adjustment',
        description: `${e.bizType || 'movement'} ${asset}`,
        amount: '0.00',
        symbol: asset,
        corporateAction: {
          type: 'unknown',
          reason: `KuCoin ${e.bizType || 'ledger'} entries carry no verified basis.`,
        },
      });
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

export default defineExchange({
  reach: { perSync: 30, max: 366 },
  activity: true,
  id: 'kucoin',
  name: 'KuCoin',
  description: 'Main, trading and other account balances at KuCoin market prices, with the ledger for value history.',
  website: 'https://www.kucoin.com',
  docs: 'https://www.kucoin.com/support/360015102174',
  steps: [
    'In KuCoin, open Account → API Management and create an API key with a passphrase.',
    `${readOnlyStep} (“General” only).`,
    'Copy the API key, secret and passphrase.',
  ],
  fields: [
    { name: 'apiKey', label: 'API key', type: 'secret' },
    { name: 'apiSecret', label: 'API secret', type: 'secret' },
    { name: 'passphrase', label: 'Passphrase', type: 'secret' },
  ],
  async holdings(ctx, http) {
    const { apiKey, apiSecret, passphrase } = ctx.credentials;
    const get = async path => {
      const ts = String(ctx.now().getTime());
      const answer = await http.json(API + path, {
        headers: {
          'KC-API-KEY': apiKey,
          'KC-API-SIGN': hmac('sha256', apiSecret, `${ts}GET${path}`, 'base64'),
          'KC-API-TIMESTAMP': ts,
          'KC-API-PASSPHRASE': hmac('sha256', apiSecret, passphrase, 'base64'),
          'KC-API-KEY-VERSION': '2',
        },
      });
      if (answer?.code !== '200000') throw refused('KuCoin', REFUSALS[answer?.code]);
      return answer.data;
    };
    const accounts = listOf(await get('/api/v1/accounts'), 'KuCoin');
    const prices = pricesOf(
      listOf((await get('/api/v1/market/allTickers'))?.ticker, 'KuCoin')
        .filter(t => t.symbol?.endsWith('-USDT'))
        .map(t => [t.symbol.slice(0, -5), t.last]),
      'KuCoin',
    );
    const warnings = [];
    const items = [];
    const ledger = await windowedLedger(ctx, warnings, {
      name: 'The ledger',
      pace: 'The ledger is read a month a sync; earlier history arrives with the next syncs (one year at most).',
      size: DAY,
      count: WINDOWS,
      reach: 366 * DAY,
      read: async (start, end) => {
        for (let page = 1, pages = 1; page <= pages; page++) {
          const data = await get(
            `/api/v1/accounts/ledgers?startAt=${start}&endAt=${end}&pageSize=500&currentPage=${page}`,
          );
          items.push(...listOf(data?.items, 'KuCoin'));
          pages = Number(data.totalPage) || 0;
          if (page >= MAX_PAGES && page < pages) {
            throw new ConnectorError('invalid-response', 'KuCoin reported more history than one sync can read.');
          }
        }
      },
    });
    const holdings = accounts.map(a => ({
      asset: a.currency,
      amount: qty(a.balance),
      usd: valueWith(prices, a.currency, a.balance),
    }));
    return {
      holdings,
      cash: holdings.filter(h => CASH.has(String(h.asset).toUpperCase())).reduce((s, h) => s + h.amount, 0),
      activities: ledgerActivities(items),
      ...ledger,
      warnings: [
        'Trades carry no cash effect (USDT is a holding, not cash); transfers and rewards carry no cost.',
        ...warnings,
      ],
    };
  },
});
