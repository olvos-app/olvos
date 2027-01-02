// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Positions, closed trades, cash and value rebuilt from an account's saved activity, for sources without a connection.
import { currencies, minor, plainAmount, toAmount } from '../../../shared/core/domain.mjs';
import { reinvestmentPairs } from '../../../shared/investments/lots.mjs';
import { fail } from '../../lib/errors.mjs';
import { completeCashPeriod } from '../../storage/coverage.mjs';

// Money at ten decimals, in whole numbers: binary fractions would lose a cent on quotes like 1.005.
const TEN_PLACES = 10;
const scaled = amount => minor(Number(amount).toFixed(TEN_PLACES), TEN_PLACES);
const divide = (value, by) => (value < 0n ? -((-value + by / 2n) / by) : (value + by / 2n) / by);
// Share quantities at twelve decimals, in whole numbers too, so lots, splits and sales add up exactly.
const UNIT = 10n ** 12n;
const units = text => {
  const n = Number(text);
  return Number.isFinite(n) && n !== 0 ? minor(n.toFixed(12), 12) : null;
};
const unitsText = q => plainAmount(q, 12);
function money(value, currency) {
  const places = currencies[currency] ?? 2;
  return toAmount(divide(value, 10n ** BigInt(TEN_PLACES - places)), places);
}
/** A value as `money` shows it, still at ten decimals: what a sale takes from a lot is what the lot loses. */
const rounded = (value, currency) => scaled(money(value, currency));

/** Lots changed by splits in one history: far more than any real one, and about a second's work. */
const MAX_SPLIT_LOTS = 2_000_000;

/**
 * Positions and closed trades rebuilt FIFO from the archive's activity, with cash and value. `prices`
 * ({ SYMBOL: { price, date } } in the account's currency) value holdings; without one they count at cost.
 * `cash: false` leaves cash out of the value: hand-entered holdings track what's held, not a cash balance.
 */
export function fromHistory(history, { currency, now = new Date(), prices = {}, cash: withCash = true }) {
  // Entries typed by hand have a day and no time: on one day a buy comes before the sale that may have come out of it.
  const activities = [...(history.activities || [])].sort(
    (a, b) => a.date.localeCompare(b.date) || (a.kind === 'TradeClose') - (b.kind === 'TradeClose'),
  );
  const lots = new Map(); // symbol → [{ quantity, cost, openedAt }]
  const soldOut = new Map(); // symbol → how many of its lots, from the first, are sold
  let splitLots = 0;
  const trades = [];
  const missingBuys = new Set();
  const unknownReinvestments = new Set();
  const reinvestedBuys = new Set();
  const pairOf = reinvestmentPairs(activities);
  // Names and classes entered by hand (statements only have the ticker): the latest entry's wins.
  const names = new Map();
  const classes = new Map();
  let cash = 0n; // at ten decimals
  for (const a of activities) {
    cash += scaled(a.amount);
    const symbol = a.symbol;
    if (symbol && typeof a.name === 'string' && a.name) names.set(symbol, a.name);
    if (symbol && typeof a.assetClass === 'string' && a.assetClass) classes.set(symbol, a.assetClass);
    const quantity = units(a.quantity);
    if (!symbol || quantity === null) continue;
    const open = lots.get(symbol) || [];
    if (a.kind === 'Dividend' && a.corporateAction?.type === 'reinvestment') {
      const pair = pairOf(a);
      if (pair.invalid || (pair.buy && reinvestedBuys.has(pair.buy)) || quantity <= 0n || !(Number(a.price) > 0)) {
        unknownReinvestments.add(symbol);
        continue;
      }
      if (pair.buy) {
        reinvestedBuys.add(pair.buy);
        continue;
      }
      const cost = divide(quantity * minor(a.price, 12), 10n ** 14n);
      open.push({ quantity, cost, openedAt: a.date });
      lots.set(symbol, open);
      cash -= scaled(money(cost, currency));
    } else if (a.kind === 'TradeOpen') {
      open.push({ quantity, cost: scaled(Math.abs(Number(a.amount))), openedAt: a.date });
      lots.set(symbol, open);
    } else if (a.split) {
      // Same cost, more (or fewer) shares: scale every lot by the change.
      const from = soldOut.get(symbol) ?? 0;
      splitLots += open.length - from;
      if (splitLots > MAX_SPLIT_LOTS) throw fail('This history has too many splits to work out what is held.');
      let held = 0n;
      for (let i = from; i < open.length; i++) held += open[i].quantity;
      if (held > 0n && held + quantity > 0n) {
        for (let i = from; i < open.length; i++) {
          open[i].quantity = divide(open[i].quantity * (held + quantity), held);
        }
      }
    } else if (a.kind === 'TradeClose') {
      let left = quantity;
      let cost = 0n;
      let openedAt = a.date;
      let first = soldOut.get(symbol) ?? 0;
      while (left > 0n && first < open.length) {
        const lot = open[first];
        const take = lot.quantity < left ? lot.quantity : left;
        const part = take === lot.quantity ? lot.cost : rounded(divide(lot.cost * take, lot.quantity), currency);
        cost += part;
        openedAt = lot.openedAt < openedAt ? lot.openedAt : openedAt;
        lot.quantity -= take;
        lot.cost -= part;
        left -= take;
        if (lot.quantity <= 0n) first++;
      }
      soldOut.set(symbol, first);
      const sold = quantity - left;
      if (left > 0n) missingBuys.add(symbol); // sold more than was bought: an earlier statement is missing
      if (sold > 0n) {
        trades.push({
          externalId: JSON.stringify([`${symbol}:${a.date}`, a.externalId]),
          positionId: `${symbol}:${a.externalId}`,
          name: names.get(symbol) ?? symbol,
          symbol,
          copyName: null,
          direction: 'Long',
          openedAt,
          closedAt: a.date,
          quantity: unitsText(sold),
          invested: money(cost, currency),
          // The share of the proceeds for what was matched, less its cost.
          pnl: money(divide(scaled(Number(a.amount)) * sold, quantity) - cost, currency),
          fees: null,
          currency,
        });
      }
    }
  }
  const positions = [];
  let worth = 0n;
  let unpriced = 0;
  const priceDates = [];
  for (const [symbol, bought] of lots) {
    const open = bought.slice(soldOut.get(symbol) ?? 0);
    const quantity = open.reduce((s, l) => s + l.quantity, 0n);
    if (quantity <= 0n) continue;
    const cost = open.reduce((s, l) => s + l.cost, 0n);
    const quote = prices[symbol];
    const value = quote ? divide(quantity * scaled(quote.price), UNIT) : null;
    worth += value ?? cost;
    if (quote) priceDates.push(quote.date);
    else unpriced++;
    positions.push({
      externalId: symbol,
      instrumentId: null,
      name: names.get(symbol) ?? symbol,
      symbol,
      copyId: null,
      copyName: null,
      openedAt: open[0].openedAt,
      direction: 'Long',
      quantity: unitsText(quantity),
      invested: money(cost, currency),
      pnl: value === null ? null : money(value - cost, currency), // unknown without a price
      fees: null,
      leverage: 1,
      openPrice: null,
      ...(quote ? { price: quote.price, priceDate: quote.date } : {}),
      ...(value === null ? { valueUnknown: true } : {}),
      currency,
      assetClass: classes.get(symbol) ?? null,
    });
  }
  const dates = activities.map(a => a.date.slice(0, 10));
  const span = dates.length ? { from: dates[0], to: dates.at(-1) } : null;
  // A statement holds everything between its first and last row; days between two statements aren't known. One saved
  // before its period was kept covers the rows only when it is the only one. Entries typed by hand are their own record.
  const imports = history.imports ?? [];
  const known = withCash
    ? completeCashPeriod({
        imports: imports.map(i => ({ ...i, period: i.period ?? (imports.length === 1 ? span : null) })),
      })
    : span;
  return {
    details: {
      version: 1,
      fetchedAt: now.toISOString(),
      derived: true,
      positions: positions.sort((a, b) => Number(b.invested) - Number(a.invested)),
      copies: [],
      trades: trades.sort((a, b) => b.closedAt.localeCompare(a.closedAt)),
      balances: [],
      activities: [],
      coverage: {
        from: dates[0] ?? null,
        to: dates.at(-1) ?? null,
        activityFrom: known?.from ?? null,
        activityTo: known?.to ?? null,
        // A sale without its purchase has no known cost, so its gain is missing from the closed trades.
        closedTradesComplete: missingBuys.size === 0 && unknownReinvestments.size === 0,
        lifetimeComplete: false,
      },
      warnings: [
        ...(unknownReinvestments.size
          ? [
              `Cannot rebuild dividend reinvestments for ${[...unknownReinvestments].join(', ')}: quantities, prices or matching buys are unclear.`,
            ]
          : []),
        ...(unpriced
          ? [
              `${unpriced === 1 ? '1 holding is' : `${unpriced} holdings are`} valued at cost: no current price was found.`,
            ]
          : []),
        ...(missingBuys.size
          ? [
              `Sold more than was bought for ${[...missingBuys].join(', ')}: import earlier statements so holdings and gains are right.`,
            ]
          : []),
      ],
    },
    cash: money(withCash ? cash : 0n, currency),
    value: money(withCash ? (worth + cash > 0n ? worth + cash : 0n) : worth, currency),
    unpriced,
    pricedAt: priceDates.sort()[0] ?? null, // the oldest price used
  };
}
