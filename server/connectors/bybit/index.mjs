// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Bybit: unified and funding balances and the transaction log (two years kept), read in 7-day windows.
// Docs: https://bybit-exchange.github.io/docs/v5/account/transaction-log
import { DAY } from '../../../shared/core/period.mjs';
import {
  defineExchange,
  dollarPriced,
  hmac,
  isDollar,
  listOf,
  optionalWallet,
  pricesOf,
  qty,
  readOnlyStep,
  refused,
  valueWith,
  warnOwed,
  windowedLedger,
} from '../lib/crypto.mjs';
import { plainNumber } from '../lib/numbers.mjs';
import { ConnectorError, toAmount } from '../sdk.mjs';

const API = 'https://api.bybit.com';
const WINDOWS = 26; // about six months a sync
const PAGES = 100; // of 50 rows, in one window
const SHORTEST = 60_000; // milliseconds a window is cut down to
const CASH = new Set(['USD']);
// Its own codes, sent with HTTP 200 (docs/v5/error): anything but 0 is a refusal.
const REFUSALS = {
  10003: 'authentication',
  10004: 'authentication',
  10005: 'permission',
  10006: 'rate_limit',
  10018: 'rate_limit',
  33004: 'authentication',
};
const MOVES =
  /^(TRANSFER_IN|TRANSFER_OUT|PEF_TRANSFER_IN|PEF_TRANSFER_OUT|ONCHAINEARN_|STRUCTURE_PRODUCT_|CLASSIC_WEALTH|PREMIMUM_WEALTH|LIQUIDITY_MINING_|PWM_|FLEXIBLE_STAKING_|FIXED_STAKING_|FIXED_SAVING|CUSTODY_)/;
const REWARDS =
  /^(AIRDROP|BONUS|FEE_REFUND|INTEREST|BYUSDT_INTEREST|PEF_PROFIT_SHARE|STOCK_CORPORATE_ACTION_DIVIDEND)$/;
const TRADES =
  /^(TRADE|CURRENCY_BUY|CURRENCY_SELL|CONVERT|SPOT_REPAYMENT_|EARNING_REDEMPTION_|STOCK_TRADE_|BYUSDT_MINT|BYUSDT_REDEMPTION)/;

/** Transaction-log rows as activities: each row is one currency's signed quantity change. */
export function logActivities(rows) {
  const out = [];
  for (const r of rows) {
    const asset = String(r.currency || '').toUpperCase();
    const quantity = Number(r.qty);
    const type = String(r.type || '');
    if (!asset || !Number.isFinite(quantity) || quantity === 0) continue;
    const date = new Date(Number(r.transactionTime)).toISOString();
    const base = {
      externalId: `bybit:${r.id}`,
      date,
      currency: 'USD',
      positionId: asset,
      ...(CASH.has(asset) && r.cashBalance !== '' && r.cashBalance != null
        ? { balance: toAmount(r.cashBalance, 'USD') }
        : {}),
    };
    const fee = Number(r.fee) || 0;
    if (CASH.has(asset)) {
      out.push({
        ...base,
        kind: MOVES.test(type)
          ? 'Transfer'
          : TRADES.test(type)
            ? quantity < 0
              ? 'TradeOpen'
              : 'TradeClose'
            : REWARDS.test(type)
              ? 'Interest'
              : 'Adjustment',
        description: `${type} USD`,
        amount: toAmount(r.change ?? quantity, 'USD'),
      });
      continue;
    }
    if (TRADES.test(type)) {
      out.push({
        ...base,
        kind: quantity > 0 ? 'TradeOpen' : 'TradeClose',
        description: `${quantity > 0 ? 'Bought' : 'Sold'} ${Math.abs(quantity)} ${asset}${r.symbol ? ` (${r.symbol})` : ''}`,
        amount: '0.00',
        symbol: asset,
        quantity: plainNumber(Math.abs(quantity)),
        // The log gives both legs the pair's price, and each its fee in its own coin.
        ...(Number(r.tradePrice) > 0 && dollarPriced(asset, r.symbol) ? { price: String(r.tradePrice) } : {}),
        ...(fee > 0 && isDollar(asset) ? { fees: fee.toFixed(8).replace(/\.?0+$/, '') } : {}),
      });
    } else if (MOVES.test(type)) {
      out.push({
        ...base,
        kind: 'Transfer',
        description: `${type} ${asset}`,
        amount: '0.00',
        symbol: asset,
        quantity: plainNumber(quantity),
      });
    } else if (REWARDS.test(type) && quantity > 0) {
      out.push({
        ...base,
        kind: 'TradeOpen',
        description: `${type} ${asset}`,
        amount: '0.00',
        symbol: asset,
        quantity: plainNumber(quantity),
      });
    } else {
      out.push({
        ...base,
        kind: 'Adjustment',
        description: `${type} ${asset}`,
        amount: '0.00',
        symbol: asset,
        corporateAction: { type: 'unknown', reason: `Bybit ${type} entries carry no verified basis.` },
      });
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

export default defineExchange({
  reach: { perSync: 182, max: 732 },
  activity: true,
  id: 'bybit',
  name: 'Bybit',
  description:
    'Unified trading and funding balances valued in USD by Bybit, with the transaction log for value history.',
  website: 'https://www.bybit.com',
  docs: 'https://www.bybit.com/en/help-center/article/How-to-create-your-API-key',
  steps: [
    'In Bybit, open Account → API and create a system-generated API key.',
    `${readOnlyStep} (“Read-Only”).`,
    'Copy the API key and secret.',
  ],
  fields: [
    { name: 'apiKey', label: 'API key', type: 'secret' },
    { name: 'apiSecret', label: 'API secret', type: 'secret' },
  ],
  async holdings(ctx, http) {
    const { apiKey, apiSecret } = ctx.credentials;
    const get = async (path, query) => {
      const ts = String(ctx.now().getTime());
      const qs = new URLSearchParams(query).toString();
      const answer = await http.json(`${API}${path}?${qs}`, {
        headers: {
          'X-BAPI-API-KEY': apiKey,
          'X-BAPI-TIMESTAMP': ts,
          'X-BAPI-RECV-WINDOW': '10000',
          'X-BAPI-SIGN': hmac('sha256', apiSecret, `${ts + apiKey}10000${qs}`),
        },
      });
      if (answer?.retCode !== 0) throw refused('Bybit', REFUSALS[answer?.retCode]);
      return answer.result ?? {};
    };
    const warnings = [];
    const unified = listOf((await get('/v5/account/wallet-balance', { accountType: 'UNIFIED' })).list, 'Bybit');
    const funding = await optionalWallet('The funding wallet', warnings, async () =>
      listOf((await get('/v5/asset/transfer/query-account-coins-balance', { accountType: 'FUND' })).balance, 'Bybit'),
    );
    const rows = [];
    /** Every row between two times, or null when they are more than one window's pages. */
    const logBetween = async (start, end) => {
      const found = [];
      let cursor = '';
      for (let page = 0; page < PAGES; page++) {
        const result = await get('/v5/account/transaction-log', {
          accountType: 'UNIFIED',
          startTime: String(start),
          endTime: String(end),
          limit: '50',
          ...(cursor ? { cursor } : {}),
        });
        found.push(...listOf(result.list, 'Bybit'));
        cursor = result.nextPageCursor;
        if (!cursor) return found;
      }
      return null;
    };
    let span = 7 * DAY;
    const ledger = await windowedLedger(ctx, warnings, {
      name: 'The transaction log',
      pace: 'The transaction log is read about six months a sync; earlier history arrives with the next syncs (two years at most).',
      size: 7 * DAY,
      count: WINDOWS,
      reach: 2 * 366 * DAY,
      // Bybit doesn't say in which order it lists, so a window cut short proves nothing: a shorter one is read instead.
      read: async (start, end) => {
        for (; span >= SHORTEST; span = Math.floor(span / 2)) {
          const from = Math.max(start, end - span);
          const found = await logBetween(from, end);
          if (found) {
            rows.push(...found);
            return from;
          }
        }
        throw new ConnectorError('provider', 'Bybit lists more entries at one time than Olvos can read.');
      },
    });
    const prices = pricesOf(
      listOf((await get('/v5/market/tickers', { category: 'spot' })).list, 'Bybit')
        .filter(t => t.symbol?.endsWith('USDT'))
        .map(t => [t.symbol.slice(0, -4), t.lastPrice]),
      'Bybit',
    );
    const coins = unified[0]?.coin ?? [];
    warnOwed(
      coins.map(c => [c.coin, c.walletBalance]),
      warnings,
    );
    const holdings = [
      ...coins.map(c => ({
        asset: c.coin,
        amount: qty(c.walletBalance),
        usd: c.usdValue !== '' && c.usdValue != null ? qty(c.usdValue) : valueWith(prices, c.coin, c.walletBalance),
      })),
      ...funding.map(c => ({
        asset: c.coin,
        amount: qty(c.walletBalance),
        usd: valueWith(prices, c.coin, c.walletBalance),
      })),
    ];
    return {
      holdings,
      cash: holdings.filter(h => CASH.has(String(h.asset).toUpperCase())).reduce((s, h) => s + h.amount, 0),
      activities: logActivities(rows),
      ...ledger,
      warnings: [
        'Trades carry no cash effect (USDT and USDC are holdings, not cash); transfers and rewards carry no cost.',
        ...warnings,
      ],
    };
  },
});
