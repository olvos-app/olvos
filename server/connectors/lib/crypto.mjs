// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Building blocks for crypto exchanges and wallets: request signing, USD valuation, and balances into one Crypto
// account snapshot plus holdings.
import { createHash, createHmac } from 'node:crypto';

import { ConnectorError, createHttp, defineConnector, toAmount } from '../sdk.mjs';
import { readWindows } from './broker.mjs';
import { memo } from './memo.mjs';
import { plainNumber } from './numbers.mjs';

/** Dollars and coins pegged to one: worth 1 USD each, whatever the price list says. */
export const USD_STABLE = new Set([
  'USD',
  'ZUSD',
  'USDT',
  'USDC',
  'DAI',
  'FDUSD',
  'TUSD',
  'USDP',
  'PYUSD',
  'BUSD',
  'USDE',
  'USDS',
  'USD1',
]);

/** What a pair may be quoted in for its prices to count as dollars. */
const DOLLARS = new Set(['USD', 'USDT', 'USDC', 'FDUSD']);
export const isDollar = asset => DOLLARS.has(asset);
/** Whether a pair's price is dollars for one `asset`: it must be the pair's base, quoted in dollars ("BTC-USDT"). */
export const dollarPriced = (asset, pair) => {
  const text = String(pair ?? '')
    .toUpperCase()
    .replace(/[-_/]/g, '');
  return text.startsWith(asset) && isDollar(text.slice(asset.length));
};

// encoding 'buffer' returns raw bytes (needed when a signature is computed over a hash).
const digest = (h, encoding) => (encoding === 'buffer' ? h.digest() : h.digest(encoding));
export const hmac = (algorithm, key, data, encoding = 'hex') =>
  digest(createHmac(algorithm, key).update(data), encoding);
export const sha = (algorithm, data, encoding = 'hex') => digest(createHash(algorithm).update(data), encoding);

/** Positive finite number from a provider value, else 0. */
export const qty = value => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const ADVICE = {
  authentication: name => `${name} rejected the request. Check the key and its read permission.`,
  permission: name =>
    `This ${name} key has no permission to read this. Check its read permissions and allowed IP addresses.`,
  rate_limit: name => `${name} is limiting requests. Sync again in a minute.`,
  provider: name => `${name} answered with an error. Try again later.`,
};
/** An exchange's error sent with HTTP 200, in our own words; `code` is one of ConnectorError's. */
export const refused = (name, code = 'provider') =>
  new ConnectorError(code, ADVICE[code](name), undefined, { passing: ['rate_limit', 'provider'].includes(code) });

/** A list an exchange must return: anything else is an unread answer, never an empty account. */
export function listOf(value, name) {
  if (!Array.isArray(value)) {
    throw new ConnectorError('invalid_response', `${name} returned data Olvos could not read.`);
  }
  return value;
}

export const noPrices = name =>
  new ConnectorError('provider', `${name} gave no prices, so the last known value stays. Try again later.`, undefined, {
    passing: true,
  });
/** USD prices by asset from [asset, price] pairs. None at all is a failed price read, not coins without a price. */
export function pricesOf(pairs, name) {
  const prices = new Map(pairs.filter(([asset, price]) => asset && Number(price) > 0).map(([a, p]) => [a, Number(p)]));
  if (!prices.size) throw noPrices(name);
  return prices;
}

/** A wallet the key may not read is left out and named; any other failure stops the sync, so no total comes out short. */
export async function optionalWallet(label, warnings, read) {
  try {
    return await read();
  } catch (error) {
    if (!['authentication', 'permission'].includes(error.code)) throw error;
    warnings.push(`${label} isn’t counted: this key has no permission to read it.`);
    return [];
  }
}

/** Coins owed (a negative balance) aren't part of the value: they are named, so the total isn't taken for net. */
export function warnOwed(rows, warnings) {
  const owed = rows.filter(([, amount]) => Number(amount) < 0).map(([asset]) => String(asset).toUpperCase());
  if (owed.length) warnings.push(`Borrowed coins aren’t taken off the value: ${owed.slice(0, 8).join(', ')}.`);
}

/**
 * An exchange's ledger read in windows of time (readWindows), with what is missing added to `warnings`; the answer goes
 * into what `holdings` returns. `name` is what the exchange calls it, `pace` how it arrives over the syncs.
 */
export async function windowedLedger(ctx, warnings, { name, pace, ...windows }) {
  const { error, historyComplete, ...ledger } = await readWindows({
    previous: ctx.previous ?? null,
    now: ctx.now().getTime(),
    ...windows,
  });
  if (error) {
    warnings.push(`${name} could not be read completely (${error.message}) Sync again in a minute to continue.`);
  }
  if (!historyComplete) warnings.push(pace);
  return ledger;
}

const day = ctx => ctx.now().toISOString().slice(0, 10);

/** Holdings to snapshot and details; unpriced assets are warned about and left out, never guessed; dust is ignored. */
export function cryptoSnapshot(
  ctx,
  {
    institution,
    accountId,
    name,
    holdings,
    warnings = [],
    activities = [],
    activityFrom = null,
    // How far the ledger is complete: today, unless the read stopped short (then where the last whole one reached).
    activityTo = undefined,
    cash = null,
    coverage: extra = {},
  },
) {
  const merged = new Map();
  const unpriced = new Set();
  for (const h of holdings) {
    const held = qty(h.amount);
    if (!held) continue;
    const asset = String(h.asset).toUpperCase();
    if (h.usd == null || !Number.isFinite(Number(h.usd))) {
      // A network's own coin always has a market price: without one the price read failed.
      if (h.native) throw noPrices(institution);
      unpriced.add(asset);
      continue;
    }
    const entry = merged.get(asset) ?? { asset, amount: 0, usd: 0 };
    entry.amount += held;
    entry.usd += Number(h.usd);
    merged.set(asset, entry);
  }
  const priced = [...merged.values()].filter(h => h.usd >= 0.01);
  const total = priced.reduce((sum, h) => sum + h.usd, 0);
  const now = ctx.now().toISOString();
  const amount = toAmount(total.toFixed(2), 'USD');
  const notes = [...warnings];
  if (unpriced.size) {
    // Anyone can name a token after a coin that is held, so one without a price says it is another.
    const names = [...unpriced].map(asset => (merged.has(asset) ? `another token called ${asset}` : asset));
    notes.push(
      `No USD price for ${names.slice(0, 8).join(', ')}${names.length > 8 ? '…' : ''}; left out of the total.`,
    );
  }
  notes.push('Values use current market prices in USD. Purchase prices are not available, so gains are not shown.');
  return {
    snapshot: {
      version: 1,
      fetchedAt: now,
      accounts: [
        { externalId: `${accountId}:USD`, name, institution, kind: 'Crypto', currency: 'USD', amount, asOf: now },
      ],
      warnings: notes,
    },
    details: {
      version: 1,
      fetchedAt: now,
      positions: priced
        .sort((a, b) => b.usd - a.usd)
        .map(h => ({
          externalId: h.asset,
          instrumentId: null,
          name: h.asset,
          symbol: h.asset,
          copyId: null,
          copyName: null,
          openedAt: now,
          direction: 'Long',
          quantity: plainNumber(h.amount.toPrecision(12)),
          invested: toAmount(h.usd.toFixed(2), 'USD'),
          // The amount is today's value, not a cost: the gain isn't known, the worth is.
          investedIsValue: true,
          pnl: null,
          fees: null,
          leverage: 1,
          openPrice: null,
          currency: 'USD',
          assetClass: 'Crypto',
        })),
      copies: [],
      trades: [],
      // One point per sync; with a ledger (activities and the USD cash balance) history is rebuilt back to the start.
      balances: [
        {
          date: day(ctx),
          accounts: [
            {
              currency: 'USD',
              total: amount,
              cash: cash == null ? null : toAmount(Number(cash).toFixed(4), 'USD'),
              invested: null,
              pnl: null,
            },
          ],
        },
      ],
      activities,
      coverage: {
        from: day(ctx),
        to: day(ctx),
        ...(activityFrom && activityTo !== null ? { activityFrom, activityTo: activityTo ?? day(ctx) } : {}),
        closedTradesComplete: false,
        lifetimeComplete: false,
        ...extra,
      },
      warnings: notes,
    },
  };
}

/** USD value from a price map keyed by asset (stablecoins are 1). */
export function valueWith(prices, asset, amount) {
  const a = String(asset).toUpperCase();
  if (USD_STABLE.has(a)) return qty(amount);
  const p = prices.get(a);
  return p == null ? null : qty(amount) * p;
}

/**
 * Define an exchange connector from its balance reader. `holdings(ctx, http)` returns
 * { accountId, holdings: [{ asset, amount, usd }], warnings? }.
 */
export function defineExchange({
  id,
  name,
  description,
  website,
  docs,
  regions = ['Global'],
  steps,
  fields,
  validate,
  holdings,
  // Whether `holdings` also returns the account's ledger (deposits, trades, withdrawals) as activities.
  activity = false,
  reach,
}) {
  async function load(ctx) {
    return memo(ctx, `${id}:${ctx.accountKey ?? ''}`, async () => {
      const http = createHttp({ provider: name, fetchImpl: ctx.fetch });
      const result = await holdings(ctx, http);
      if (!result || !Array.isArray(result.holdings)) {
        throw new ConnectorError('invalid_response', `${name} returned balances Olvos could not read.`);
      }
      return cryptoSnapshot(ctx, {
        institution: name,
        accountId: `${id}:${result.accountId || ctx.accountKey || 'main'}`,
        name,
        holdings: result.holdings,
        warnings: result.warnings,
        activities: result.activities,
        activityFrom: result.activityFrom,
        activityTo: result.activityTo,
        cash: result.cash,
        coverage: result.coverage,
      });
    });
  }
  return defineConnector({
    id,
    version: 1,
    name,
    category: 'crypto',
    status: 'beta',
    description,
    regions,
    website,
    docs,
    provides: ['balances', 'positions', ...(activity ? ['activity'] : []), 'history'],
    ...(reach ? { reach } : {}),
    unnamedAccounts: true,
    auth: { type: 'api-keys', steps, fields },
    validate,
    read: async ctx => (await load(ctx)).snapshot,
    details: async ctx => (await load(ctx)).details,
  });
}

export const readOnlyStep = 'Give the key view (read-only) permission only. Never allow trading or withdrawals.';
