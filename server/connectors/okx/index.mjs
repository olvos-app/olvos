// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// OKX: trading and funding balances and the trading account’s bills (three months kept), with a read-only key.
// Docs: https://www.okx.com/docs-v5/en (balChg is signed; a charged fee is negative)
import { DAY } from '../../../shared/core/period.mjs';
import { readInParts } from '../lib/broker.mjs';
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
} from '../lib/crypto.mjs';
import { plainNumber } from '../lib/numbers.mjs';
import { toAmount } from '../sdk.mjs';

const API = 'https://www.okx.com';
const PAGES = 10;
const CASH = new Set(['USD']);
// Its own codes, sent with HTTP 200: anything but 0 is a refusal, one not listed here a passing error.
const REFUSALS = {
  50011: 'rate_limit',
  50101: 'authentication',
  50105: 'authentication',
  50110: 'permission', // the key's list of IP addresses
  50111: 'authentication',
  50113: 'authentication',
  50119: 'authentication',
  50120: 'permission',
};

/** Bills as activities: transfers, trades (by the sign of the balance change) and everything else as unknown. */
export function billActivities(bills) {
  const out = [];
  for (const b of bills) {
    const asset = String(b.ccy || '').toUpperCase();
    const change = Number(b.balChg);
    if (!asset || !Number.isFinite(change) || change === 0) continue;
    const date = new Date(Number(b.ts)).toISOString();
    const type = String(b.type);
    const fee = Math.abs(Number(b.fee) || 0);
    const base = {
      externalId: `okx:${b.billId}`,
      date,
      currency: 'USD',
      positionId: asset,
      ...(CASH.has(asset) && b.bal !== '' && b.bal != null ? { balance: toAmount(b.bal, 'USD') } : {}),
    };
    if (CASH.has(asset)) {
      out.push({
        ...base,
        kind: type === '1' ? 'Transfer' : type === '2' ? (change < 0 ? 'TradeOpen' : 'TradeClose') : 'Adjustment',
        description: `${type === '1' ? 'transfer' : type === '2' ? 'trade' : `bill type ${type}`} USD`,
        amount: toAmount(b.balChg, 'USD'),
      });
      continue;
    }
    if (type === '2') {
      out.push({
        ...base,
        kind: change > 0 ? 'TradeOpen' : 'TradeClose',
        description: `${change > 0 ? 'Bought' : 'Sold'} ${Math.abs(change)} ${asset}${b.instId ? ` (${b.instId})` : ''}`,
        amount: '0.00',
        symbol: asset,
        quantity: plainNumber(Math.abs(change)),
        // Both legs of a trade carry the pair's price, and each its fee in its own coin.
        ...(Number(b.px) > 0 && dollarPriced(asset, b.instId) ? { price: String(b.px) } : {}),
        ...(fee > 0 && isDollar(asset) ? { fees: String(fee) } : {}),
      });
    } else if (type === '1') {
      out.push({
        ...base,
        kind: 'Transfer',
        description: `transfer ${String(b.subType) === '12' ? 'out' : 'in'} ${asset}`,
        amount: '0.00',
        symbol: asset,
        quantity: plainNumber(change),
      });
    } else {
      out.push({
        ...base,
        kind: 'Adjustment',
        description: `bill type ${type}${b.subType ? `.${b.subType}` : ''} ${asset}`,
        amount: '0.00',
        symbol: asset,
        corporateAction: { type: 'unknown', reason: `OKX bill type ${type} entries carry no verified basis.` },
      });
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

export default defineExchange({
  reach: { days: 90 },
  activity: true,
  id: 'okx',
  name: 'OKX',
  description:
    'Trading and funding account balances valued in USD by OKX, with three months of bills for value history.',
  website: 'https://www.okx.com',
  docs: 'https://www.okx.com/help/how-can-i-create-an-api-key',
  steps: [
    'In OKX, open Profile → API keys and create a V5 API key with a passphrase.',
    `${readOnlyStep} (permission “Read”).`,
    'Copy the API key, secret key and passphrase.',
  ],
  fields: [
    { name: 'apiKey', label: 'API key', type: 'secret' },
    { name: 'apiSecret', label: 'Secret key', type: 'secret' },
    { name: 'passphrase', label: 'Passphrase', type: 'secret' },
  ],
  async holdings(ctx, http) {
    const { apiKey, apiSecret, passphrase } = ctx.credentials;
    const get = async path => {
      const ts = ctx.now().toISOString();
      const answer = await http.json(API + path, {
        headers: {
          'OK-ACCESS-KEY': apiKey,
          'OK-ACCESS-SIGN': hmac('sha256', apiSecret, `${ts}GET${path}`, 'base64'),
          'OK-ACCESS-TIMESTAMP': ts,
          'OK-ACCESS-PASSPHRASE': passphrase,
        },
      });
      if (answer?.code !== '0') throw refused('OKX', REFUSALS[answer?.code]);
      return listOf(answer.data, 'OKX');
    };
    const warnings = [];
    const trading = (await get('/api/v5/account/balance'))[0]?.details ?? [];
    const funding = await optionalWallet('The funding wallet', warnings, () => get('/api/v5/asset/balances'));
    // Bills of the trading account, newest first by billId, within the three months the API keeps.
    const previous = ctx.previous ?? null;
    const known = new Set((ctx.savedActivities?.() ?? previous?.activities ?? []).map(a => a.externalId));
    const bills = [];
    let complete = false;
    let billsAfter = previous?.coverage?.billsAfter ?? null;
    try {
      const read = await readInParts({
        page: async after => {
          const rows = await get(`/api/v5/account/bills-archive?limit=100${after ? `&after=${after}` : ''}`);
          return { rows, next: rows.length < 100 ? null : rows.at(-1).billId };
        },
        isSaved: r => known.has(`okx:${r.billId}`),
        resume: billsAfter,
        complete: Boolean(previous?.coverage?.activityFrom),
        budget: { left: PAGES },
      });
      bills.push(...read.items);
      if (read.next !== undefined) billsAfter = read.next;
      complete = read.next === null && !read.error;
      if (read.error) throw read.error;
    } catch (error) {
      warnings.push(`The bills could not be read completely (${error.message}) Sync again in a minute to continue.`);
    }
    const activities = billActivities(bills);
    const threeMonthsAgo = new Date(ctx.now().getTime() - 90 * DAY).toISOString().slice(0, 10);
    // More than three months since the last whole read leaves days nobody has, so the record starts over after them.
    const lastRead = previous?.coverage?.activityTo;
    const before = lastRead && lastRead < threeMonthsAgo ? null : previous?.coverage?.activityFrom;
    const activityFrom = complete ? [threeMonthsAgo, before].filter(Boolean).sort()[0] : (before ?? null);
    if (!complete) warnings.push('Bills are being read in parts; sync again in a minute to complete them.');
    const tickers = await http.json(`${API}/api/v5/market/tickers`, { query: { instType: 'SPOT' } });
    const prices = pricesOf(
      listOf(tickers?.data, 'OKX')
        .filter(t => t.instId?.endsWith('-USDT'))
        .map(t => [t.instId.slice(0, -5), t.last]),
      'OKX',
    );
    warnOwed(
      trading.map(d => [d.ccy, d.eq]),
      warnings,
    );
    const holdings = [
      ...trading.map(d => ({
        asset: d.ccy,
        amount: qty(d.eq),
        usd: d.eqUsd !== '' && d.eqUsd != null ? qty(d.eqUsd) : valueWith(prices, d.ccy, d.eq),
      })),
      ...funding.map(f => ({ asset: f.ccy, amount: qty(f.bal), usd: valueWith(prices, f.ccy, f.bal) })),
    ];
    return {
      holdings,
      cash: holdings.filter(h => CASH.has(String(h.asset).toUpperCase())).reduce((s, h) => s + h.amount, 0),
      activities,
      activityFrom,
      activityTo: complete ? undefined : (previous?.coverage?.activityTo ?? null),
      coverage: billsAfter ? { billsAfter } : {},
      warnings: [
        'OKX keeps three months of bills, so value history reaches back three months from the first sync and grows from there; trades carry no cash effect (USDT is a holding).',
        ...warnings,
      ],
    };
  },
});
