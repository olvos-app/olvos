// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Binance: spot and funding wallets, deposits, distributions and trades of held assets, with a read-only key.
// Trades are listed per symbol, so history is never complete. Docs: https://developers.binance.com/docs
import { DAY } from '../../../shared/core/period.mjs';
import {
  defineExchange,
  hmac,
  isDollar,
  listOf,
  optionalWallet,
  pricesOf,
  qty,
  readOnlyStep,
  valueWith,
} from '../lib/crypto.mjs';
import { plainNumber } from '../lib/numbers.mjs';
import { ConnectorError } from '../sdk.mjs';

const API = 'https://api.binance.com';
const QUOTES = ['USDT', 'USDC', 'FDUSD', 'BTC', 'ETH', 'BNB', 'EUR', 'USD'];
const WINDOWS_BACK = 8; // 90-day windows of deposits and withdrawals: about two years a sync

const TRADE_PAGES = 3;
const MAX_HALVINGS = 200; // windows read again in halves, in one sync

/** Trades of one symbol by id from `fromId` on, up to three pages; `next` is where the following sync goes on. */
async function symbolTrades(signed, symbol, fromId) {
  const rows = [];
  let next = fromId;
  for (let page = 0; page < TRADE_PAGES; page++) {
    // Without fromId only the newest trades are given.
    const batch = listOf(await signed('/api/v3/myTrades', `symbol=${symbol}&limit=1000&fromId=${next}`), 'Binance');
    rows.push(...batch);
    if (batch.length) next = batch.at(-1).id + 1;
    if (batch.length < 1000) return { rows, next, more: false };
  }
  return { rows, next, more: true };
}

export function binanceActivities({ trades, deposits, withdrawals, dividends }) {
  const out = [];
  for (const t of trades) {
    const base = String(t.symbol).slice(0, -t.quote.length);
    const quantity = Number(t.qty);
    const quote = Number(t.quoteQty);
    if (!(quantity > 0)) continue;
    const date = new Date(Number(t.time)).toISOString();
    // Two legs, like a ledger: the base asset in, the quote asset out (or the reverse); cash is never involved.
    out.push({
      externalId: `binance:trade:${t.symbol}:${t.id}:base`,
      date,
      kind: t.isBuyer ? 'TradeOpen' : 'TradeClose',
      description: `${t.isBuyer ? 'Bought' : 'Sold'} ${quantity} ${base} for ${quote} ${t.quote}`,
      amount: '0.00',
      currency: 'USD',
      positionId: base,
      symbol: base,
      quantity: plainNumber(quantity),
      // The price is in the quote asset: a pair quoted in another (BTC, EUR) leaves the cost unknown.
      ...(isDollar(t.quote) && Number(t.price) > 0 ? { price: String(t.price) } : {}),
      ...(isDollar(t.quote) && t.commissionAsset === t.quote && Number(t.commission) > 0
        ? { fees: String(t.commission) }
        : {}),
    });
    out.push({
      externalId: `binance:trade:${t.symbol}:${t.id}:quote`,
      date,
      kind: t.isBuyer ? 'TradeClose' : 'TradeOpen',
      description: `${t.isBuyer ? 'Paid' : 'Received'} ${quote} ${t.quote} for ${quantity} ${base}`,
      amount: '0.00',
      currency: 'USD',
      positionId: t.quote,
      symbol: t.quote,
      quantity: plainNumber(quote),
    });
  }
  for (const d of deposits) {
    if (Number(d.status) === 1 && Number(d.amount) > 0) {
      out.push({
        externalId: `binance:deposit:${d.id ?? d.txId}`,
        date: new Date(Number(d.insertTime)).toISOString(),
        kind: 'Transfer',
        description: `deposit ${d.coin}`,
        amount: '0.00',
        currency: 'USD',
        positionId: d.coin,
        symbol: d.coin,
        quantity: plainNumber(Number(d.amount)),
      });
    }
  }
  for (const w of withdrawals) {
    if (Number(w.status) === 6 && Number(w.amount) > 0) {
      out.push({
        externalId: `binance:withdrawal:${w.id}`,
        date: new Date(
          String(w.applyTime).replace(' ', 'T') + (String(w.applyTime).endsWith('Z') ? '' : 'Z'),
        ).toISOString(),
        kind: 'Transfer',
        description: `withdrawal ${w.coin}`,
        amount: '0.00',
        currency: 'USD',
        positionId: w.coin,
        symbol: w.coin,
        quantity: plainNumber(-(Number(w.amount) + (Number(w.transactionFee) || 0))),
      });
    }
  }
  for (const r of dividends) {
    if (Number(r.amount) > 0) {
      out.push({
        externalId: `binance:dividend:${r.tranId ?? r.id}`,
        date: new Date(Number(r.divTime)).toISOString(),
        kind: Number(r.direction) === -1 ? 'Transfer' : 'TradeOpen',
        description: `${r.enInfo || 'distribution'} ${r.asset}`.slice(0, 200),
        amount: '0.00',
        currency: 'USD',
        positionId: r.asset,
        symbol: r.asset,
        quantity: plainNumber(Number(r.direction) === -1 ? -Number(r.amount) : Number(r.amount)),
      });
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

export default defineExchange({
  reach: { days: 720 },
  activity: true,
  id: 'binance',
  name: 'Binance',
  description:
    'Spot and funding wallet balances at Binance market prices, with deposits, withdrawals, distributions and trades of held assets.',
  website: 'https://www.binance.com',
  docs: 'https://www.binance.com/en/support/faq/how-to-create-api-keys-on-binance-360002502072',
  steps: [
    'In Binance, open Account → API Management and create a system-generated API key.',
    readOnlyStep,
    'Copy the API key and secret key.',
  ],
  fields: [
    { name: 'apiKey', label: 'API key', type: 'secret' },
    { name: 'apiSecret', label: 'Secret key', type: 'secret' },
  ],
  async holdings(ctx, http) {
    const { apiKey, apiSecret } = ctx.credentials;
    const signed = (path, extra = '', method = 'GET') => {
      const query = `${extra ? `${extra}&` : ''}timestamp=${ctx.now().getTime()}&recvWindow=10000`;
      return http.json(`${API}${path}?${query}&signature=${hmac('sha256', apiSecret, query)}`, {
        method,
        headers: { 'X-MBX-APIKEY': apiKey },
      });
    };
    const account = await signed('/api/v3/account');
    const warnings = [];
    const balances = listOf(account?.balances, 'Binance');
    const funding = await optionalWallet('The funding wallet', warnings, async () =>
      listOf(await signed('/sapi/v1/asset/get-funding-asset', '', 'POST'), 'Binance'),
    );
    const prices = pricesOf(
      listOf(await http.json(`${API}/api/v3/ticker/price`), 'Binance')
        .filter(t => t.symbol?.endsWith('USDT'))
        .map(t => [t.symbol.slice(0, -4), t.price]),
      'Binance',
    );
    // Simple Earn flexible positions appear as LD-prefixed assets in the spot wallet.
    const asset = a => (/^LD[A-Z0-9]{2,}$/.test(a) && prices.has(a.slice(2)) ? a.slice(2) : a);
    const rows = [
      ...balances.map(b => ({ asset: asset(b.asset), amount: qty(b.free) + qty(b.locked) })),
      ...funding.map(b => ({
        asset: b.asset,
        amount: qty(b.free) + qty(b.locked) + qty(b.freeze),
      })),
    ].filter(r => r.amount > 0);
    const now = ctx.now().getTime();
    // A window with as many rows as one answer holds is read again in halves.
    let halvings = MAX_HALVINGS;
    const window = async (path, limit, key, startTime, endTime) => {
      const answer = await signed(path, `startTime=${startTime}&endTime=${endTime}&limit=${limit}`);
      const items = listOf(key ? answer?.[key] : answer, 'Binance');
      if (items.length < limit || endTime - startTime < 60_000) return items;
      if (--halvings < 0) throw new ConnectorError('invalid-response', 'more history than one sync can read.');
      const middle = Math.floor((startTime + endTime) / 2);
      return [
        ...(await window(path, limit, key, startTime, middle)),
        ...(await window(path, limit, key, middle + 1, endTime)),
      ];
    };
    const windows = async (path, days, count, limit, key) => {
      const items = [];
      for (let i = 0; i < count; i++) {
        const endTime = now - i * days * DAY;
        items.push(...(await window(path, limit, key, endTime - days * DAY + 1, endTime)));
      }
      return items;
    };
    // A failed history call is named and leaves the rest in place.
    const read = async (label, fn) => {
      try {
        return await fn();
      } catch (error) {
        if (!(error instanceof ConnectorError)) throw error;
        warnings.push(`${label} could not be read: ${error.message}`);
        return null;
      }
    };
    const deposits = await read('Deposits', () => windows('/sapi/v1/capital/deposit/hisrec', 90, WINDOWS_BACK, 1000));
    const withdrawals = await read('Withdrawals', () =>
      windows('/sapi/v1/capital/withdraw/history', 90, WINDOWS_BACK, 1000),
    );
    const dividends = await read('Distributions', () => windows('/sapi/v1/asset/assetDividend', 180, 4, 500, 'rows'));
    const symbols = new Set(
      (await http.json(`${API}/api/v3/exchangeInfo`).catch(() => ({})))?.symbols?.map(s => s.symbol) ?? [],
    );
    const trades = [];
    // By symbol, the first trade not read yet.
    const tradesFrom = { ...ctx.previous?.coverage?.tradesFrom };
    const unfinished = [];
    for (const held of new Set(rows.map(r => r.asset))) {
      for (const quote of QUOTES) {
        const symbol = `${held}${quote}`;
        if (held === quote || (symbols.size && !symbols.has(symbol))) continue;
        const part = await read(`Trades of ${symbol}`, () => symbolTrades(signed, symbol, tradesFrom[symbol] ?? 0));
        if (!part) continue;
        trades.push(...part.rows.map(t => ({ ...t, quote })));
        tradesFrom[symbol] = part.next;
        if (part.more) unfinished.push(symbol);
      }
    }
    if (unfinished.length) {
      warnings.push(`Trades of ${unfinished.join(', ')} are being read in parts; sync again to continue.`);
    }
    const activities = binanceActivities({
      trades,
      deposits: deposits ?? [],
      withdrawals: withdrawals ?? [],
      dividends: dividends ?? [],
    });
    return {
      accountId: String(account.uid || 'spot'),
      holdings: rows.map(r => ({ ...r, usd: valueWith(prices, r.asset, r.amount) })),
      activities,
      // Never declared complete: Binance lists trades per symbol only, so assets no longer held are out of reach.
      activityFrom: null,
      coverage: { tradesFrom },
      warnings: [
        'Trades are read for the assets held now, against the usual quotes; assets sold out entirely are not covered, so value history is not rebuilt from Binance activity.',
        ...warnings,
      ],
    };
  },
});
