// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Separate, exact long-position lots reconstructed only from saved trade evidence.
import { currencies, dateValid, LOT_METHODS, minor, plainAmount, toAmount } from '../core/domain.mjs';
import { DAY } from '../core/period.mjs';

const UNIT = 10n ** 12n;
/** How much matching one listing may take: far more than any person's trades, and a moment's work. */
const MAX_STEPS = 20_000_000;
const DECIMAL = /^\d{1,12}(?:\.\d{1,12})?$/;
const rounded = (value, divisor) => (value + divisor / 2n) / divisor;
const quantityText = value => plainAmount(value, 12);
const unknown = (symbol, currency, reason) => ({
  symbol,
  currency,
  status: 'unknown',
  reason,
  quantity: null,
  cost: null,
  openLots: [],
  disposals: [],
  corporateActions: [],
});

const actionType = event => event.corporateAction?.type ?? (event.split || event.kind === 'Split' ? 'split' : null);
const isReinvestment = event =>
  event.kind === 'Dividend' &&
  (!actionType(event) || actionType(event) === 'reinvestment') &&
  (event.quantity != null || actionType(event) === 'reinvestment');
const relevant = event =>
  ['TradeOpen', 'TradeClose', 'Adjustment', 'Split', 'CorporateAction'].includes(event.kind) ||
  event.split ||
  event.corporateAction ||
  isReinvestment(event);
const positive = value => typeof value === 'string' && DECIMAL.test(value) && minor(value, 12) > 0n;
function* fromEnd(list) {
  for (let i = list.length - 1; i >= 0; i--) yield list[i];
}
const gcd = (left, right) => (right ? gcd(right, left % right) : left);

/** Finds the buy a reinvested dividend paid for among `events`, which are gone through once for all of them. */
export function reinvestmentPairs(events) {
  const buys = new Map();
  const add = (key, event) => buys.set(key, [...(buys.get(key) ?? []), event].slice(0, 2)); // two already settle nothing
  const contents = e =>
    positive(e.quantity) && positive(e.price)
      ? ['same', e.symbol, e.date?.slice(0, 10), e.currency, minor(e.quantity, 12), minor(e.price, 12)].join('|')
      : null;
  for (const event of events) {
    if (event.kind !== 'TradeOpen') continue;
    if (event.externalId) add(`id|${event.symbol}|${event.externalId}`, event);
    if (contents(event)) add(contents(event), event);
  }
  return event => {
    const reference = event.corporateAction?.tradeExternalId;
    return paired(event, buys.get(reference ? `id|${event.symbol}|${reference}` : contents(event)) ?? []);
  };
}

function paired(event, candidates) {
  const reference = event.corporateAction?.tradeExternalId;
  const sameDecimal = (left, right) => positive(left) && positive(right) && minor(left, 12) === minor(right, 12);
  if (candidates.length > 1 || (reference && candidates.length !== 1)) return { invalid: true };
  const buy = candidates[0];
  if (
    buy &&
    (buy.currency !== event.currency ||
      !sameDecimal(buy.quantity, event.quantity) ||
      !sameDecimal(buy.price, event.price))
  ) {
    return { invalid: true };
  }
  return { buy };
}

/** What joins the two legs of a merger or symbol change: the broker's action reference. */
const exchangeTerms = (event, cash) =>
  [minor(event.corporateAction.numerator, 12), minor(event.corporateAction.denominator, 12), cash ?? 'none'].join('|');
const exchangeKey = event => {
  const { actionId, fromSymbol, toSymbol } = event.corporateAction ?? {};
  return [actionId, fromSymbol ?? event.symbol, toSymbol ?? event.symbol].join('|');
};

const dayNumber = date =>
  typeof date === 'string' && dateValid(date.slice(0, 10)) ? Date.parse(date.slice(0, 10)) / DAY : null;
/** Cash paid for a fraction, also where the source didn't say enough to read it as a sale. */
const isFraction = event =>
  actionType(event) === 'cashInLieu' ||
  (actionType(event) === 'unknown' && /^cash[- ]in[- ]lieu/i.test(event.corporateAction.reason ?? ''));

/**
 * The exchanges whose received quantity was rounded, by `exchangeKey`: cash for a fraction came within seven calendar
 * days of them, before or after, under the old listing, the new one, or one the new one was handed on to meanwhile.
 * Their ratio can't be trusted, so neither leg can.
 */
function roundedExchanges(events) {
  const near = (left, right) => left !== null && right !== null && Math.abs(left - right) <= 7;
  const fractions = Map.groupBy(events.filter(isFraction), event => event.symbol);
  const legs = events
    .filter(event => ['exchange', 'exchangeIn'].includes(actionType(event)))
    .map(event => ({
      key: exchangeKey(event),
      from: event.corporateAction.fromSymbol ?? event.symbol,
      to: event.corporateAction.toSymbol ?? event.symbol,
      day: dayNumber(event.date),
    }));
  // A fraction left by a split of the same listing, split and cash both before the exchange, is that split's own.
  const splits = Map.groupBy(
    events.filter(event => actionType(event) === 'split'),
    event => event.symbol,
  );
  const next = Map.groupBy(legs, leg => leg.from);
  let steps = 0;
  const explained = (fraction, day) => {
    const paid = dayNumber(fraction.date);
    return (
      paid < day &&
      (splits.get(fraction.symbol) ?? []).some(split => {
        const done = dayNumber(split.date);
        steps++;
        return done !== null && done <= paid && near(done, paid);
      })
    );
  };
  const refused = new Set();
  for (const leg of fractions.size ? legs : []) {
    // More than can be followed: not one of them is trusted.
    if (steps > MAX_STEPS) return new Set(legs.map(each => each.key));
    const later = new Set([leg.to]);
    // A set also visits what is added to it on the way, so a chain is followed to its end.
    for (const symbol of later) {
      for (const on of next.get(symbol) ?? []) {
        steps++;
        if (on.day >= leg.day && near(on.day, leg.day)) later.add(on.to);
      }
    }
    if (
      [...later.add(leg.from)].some(symbol =>
        (fractions.get(symbol) ?? []).some(event => {
          steps++;
          return near(dayNumber(event.date), leg.day) && !explained(event, leg.day);
        }),
      )
    ) {
      refused.add(leg.key);
    }
  }
  return refused;
}

/**
 * @param {Set<string>} refused exchanges that settle nothing (see `roundedExchanges`)
 * @param {Map<string, { from: string, lots: object[] }>} incoming lots handed on by a merger or symbol change: an
 *   `exchange` leg puts its open lots here, the `exchangeIn` leg of the new listing takes them (scaled by the ratio)
 */
function calculate(events, symbol, currency, method, refused, incoming = new Map()) {
  const precision = currencies[currency];
  const money = value => toAmount(value, precision);
  const unitCost = (cost, quantity) =>
    plainAmount(rounded(cost * UNIT * UNIT, quantity * 10n ** BigInt(precision)), 12);
  const open = [];
  // Kept as it goes, so a sale doesn't count every open lot again; null when an action changed the lots.
  let units = 0n;
  const heldNow = () => (units ??= open.reduce((sum, lot) => sum + lot.quantity, 0n));
  // Under average, every lot's cost is its share of one pool. The shares follow from the pool and the quantities alone,
  // so they are worked out when something needs them, not again at every buy.
  let unspread = false;
  const spread = () => {
    if (!unspread) return;
    unspread = false;
    let totalCost = open.reduce((sum, lot) => sum + lot.cost, 0n);
    let totalQuantity = open.reduce((sum, lot) => sum + lot.quantity, 0n);
    for (const lot of open) {
      lot.cost = (totalCost * lot.quantity) / totalQuantity;
      totalCost -= lot.cost;
      totalQuantity -= lot.quantity;
    }
    // An open question in part of the pool is in all of it.
    if (open.some(lot => lot.basisPending)) for (const lot of open) lot.basisPending = true;
  };
  let anyPending = false;
  let pairOf = null;
  let steps = 0;
  // Shares sold short and not yet bought back: what each sale brought in is its basis.
  const shorts = [];
  const disposals = [];
  const corporateActions = [];
  const reinvestedBuys = new Set();
  for (const [place, saved] of events.entries()) {
    let event = saved;
    const type = actionType(event);
    // First in, first out and last in, first out stop at the lots a sale takes; a sale under the others weighs every one.
    const weighsAll = type || (event.kind === 'TradeClose' && ['average', 'hifo'].includes(method));
    steps += weighsAll ? open.length * 4 + 1 : 1;
    if (shorts.length) steps += shorts.length * 2;
    if (steps > MAX_STEPS) return unknown(symbol, currency, 'too many trades');
    if (type) {
      units = null;
      spread();
    }
    if (event.corporateAction && !type) return unknown(symbol, currency, 'corporate action');
    if (type === 'unknown' && event.corporateAction.reason) {
      return unknown(symbol, currency, event.corporateAction.reason);
    }
    if (
      type &&
      ![
        'split',
        'reinvestment',
        'spinoff',
        'dividendInKind',
        'cashInLieu',
        'cashMerger',
        'maturity',
        'worthless',
        'exchange',
        'exchangeIn',
      ].includes(type)
    ) {
      return unknown(symbol, currency, `unsupported corporate action: ${type}`);
    }
    if (
      typeof event.date !== 'string' ||
      !dateValid(event.date.slice(0, 10)) ||
      !Number.isFinite(Date.parse(event.date))
    ) {
      return unknown(symbol, currency, 'unknown date');
    }
    if (event.currency !== currency) return unknown(symbol, currency, 'different currency');
    // A short sale counts only where the broker says whether the trade opened or closed it.
    const short = event.direction === 'Short' && ['open', 'close'].includes(event.positionEffect);
    if (
      (event.direction && event.direction !== 'Long' && !short) ||
      (event.leverage && String(event.leverage) !== '1') ||
      event.copyId ||
      event.copyName
    ) {
      return unknown(symbol, currency, 'unsupported position');
    }
    if ((short || shorts.length) && (type || !['TradeOpen', 'TradeClose'].includes(event.kind))) {
      return unknown(symbol, currency, 'corporate action on a short position');
    }
    if (short && method === 'hifo') {
      return unknown(symbol, currency, 'highest-cost matching has no meaning for short sales');
    }
    const action = { id: event.externalId ?? `action:${place}`, date: event.date, type };
    let allocatedBasis = null;
    let cashProceeds = null;
    if (type === 'exchange' || type === 'exchangeIn') {
      // A merger paid in shares, or a change of symbol or ISIN: the lots move to the new listing with their cost and
      // acquisition dates, their quantities scaled by the reported ratio. No sale is recorded.
      const reported = event.corporateAction;
      if (refused.has(exchangeKey(event))) {
        return unknown(symbol, currency, 'an exchange with cash in lieu of a fraction');
      }
      if (!reported.actionId || !positive(reported.numerator) || !positive(reported.denominator)) {
        return unknown(symbol, currency, 'unknown exchange ratio');
      }
      // Cash paid with the new shares: the lots still move whole, but how their cost splits between the cash and the
      // shares depends on the country, so they carry that open question with them.
      let cash = null;
      if (reported.cash !== undefined) {
        if (!positive(reported.cash)) return unknown(symbol, currency, 'unknown merger cash');
        try {
          cash = money(minor(reported.cash, precision));
        } catch {
          return unknown(symbol, currency, 'unknown merger cash');
        }
      }
      const withCash = cash === null ? {} : { cash };
      if (type === 'exchange') {
        const held = open.reduce((sum, lot) => sum + lot.quantity, 0n);
        if (!held || !positive(event.quantity) || minor(event.quantity, 12) !== held) {
          return unknown(symbol, currency, 'exchanged quantity does not match saved lots');
        }
        // Their ids stay unique beside the new listing's own lots.
        const leaving = open
          .splice(0)
          .map(lot => ({ ...lot, id: `${symbol}:${lot.id}`, ...(cash === null ? {} : { basisPending: true }) }));
        incoming.set(exchangeKey(event), { from: symbol, lots: leaving, terms: exchangeTerms(event, cash) });
        corporateActions.push({
          ...action,
          other: reported.toSymbol,
          ...withCash,
          label: `Exchanged for ${reported.toSymbol}${cash === null ? '' : `, with ${cash} ${currency} in cash`}`,
        });
        continue;
      }
      const arriving = incoming.get(exchangeKey(event))?.lots;
      if (!arriving) return unknown(symbol, currency, `exchange without the saved lots of ${reported.fromSymbol}`);
      // Both legs of one merger say the same: a different ratio or payment on one of them settles nothing.
      if (incoming.get(exchangeKey(event)).terms !== exchangeTerms(event, cash)) {
        return unknown(symbol, currency, 'the two legs of the exchange disagree');
      }
      let numerator = minor(reported.numerator, 12);
      let denominator = minor(reported.denominator, 12);
      const divisor = gcd(numerator, denominator);
      numerator /= divisor;
      denominator /= divisor;
      // The whole holding scales exactly, or not at all; a lot that doesn't divide at 12 decimals is rounded down
      // and the last one takes what is left, so the total is exact.
      const before = arriving.reduce((sum, lot) => sum + lot.quantity, 0n);
      if ((before * numerator) % denominator) {
        return unknown(symbol, currency, 'exchange exceeds 12-decimal quantity precision');
      }
      const received = (before * numerator) / denominator;
      let placed = 0n;
      for (const lot of arriving) {
        lot.quantity = (lot.quantity * numerator) / denominator;
        lot.originalQuantity = (lot.originalQuantity * numerator) / denominator;
        placed += lot.quantity;
      }
      arriving.at(-1).quantity += received - placed;
      if (arriving.some(lot => lot.quantity <= 0n)) {
        return unknown(symbol, currency, 'exchange exceeds 12-decimal quantity precision');
      }
      if (!positive(event.quantity) || minor(event.quantity, 12) !== received) {
        return unknown(symbol, currency, 'received quantity does not match the exchanged lots');
      }
      incoming.delete(exchangeKey(event));
      // Oldest first, as bought: matching a later sale follows the original acquisition dates.
      for (const lot of arriving) open.push(lot);
      if (arriving.some(lot => lot.basisPending)) anyPending = true;
      open.sort((left, right) => String(left.date).localeCompare(String(right.date)));
      unspread = method === 'average';
      spread();
      corporateActions.push({
        ...action,
        other: reported.fromSymbol,
        ...withCash,
        label: `Exchanged from ${reported.fromSymbol}${cash === null ? '' : `, with ${cash} ${currency} in cash`}`,
      });
      continue;
    }
    if (type === 'split') {
      const held = open.reduce((sum, lot) => sum + lot.quantity, 0n);
      if (!held) return unknown(symbol, currency, 'missing opening position');
      let numerator, denominator;
      const reported = event.corporateAction;
      if (reported) {
        if (
          reported.previousQuantity !== undefined &&
          (!positive(reported.previousQuantity) || minor(reported.previousQuantity, 12) !== held)
        ) {
          return unknown(symbol, currency, 'split opening quantity does not match saved lots');
        }
        if (!positive(reported.numerator) || !positive(reported.denominator)) {
          return unknown(symbol, currency, 'unknown split ratio');
        }
        numerator = minor(reported.numerator, 12);
        denominator = minor(reported.denominator, 12);
      } else {
        if (typeof event.quantity !== 'string' || !/^-?\d{1,12}(?:\.\d{1,12})?$/.test(event.quantity)) {
          return unknown(symbol, currency, 'unknown split ratio');
        }
        numerator = held + minor(event.quantity, 12);
        denominator = held;
        if (numerator <= 0n) return unknown(symbol, currency, 'unknown split ratio');
      }
      const divisor = gcd(numerator, denominator);
      numerator /= divisor;
      denominator /= divisor;
      for (const lot of open) {
        if ((lot.quantity * numerator) % denominator || (lot.originalQuantity * numerator) % denominator) {
          return unknown(symbol, currency, 'split exceeds 12-decimal quantity precision');
        }
        lot.quantity = (lot.quantity * numerator) / denominator;
        lot.originalQuantity = (lot.originalQuantity * numerator) / denominator;
      }
      corporateActions.push({
        ...action,
        ratio: `${numerator}:${denominator}`,
        label: `Split ${numerator}:${denominator}`,
      });
      const cash = reported?.cashInLieu;
      if (!cash) continue;
      event = { ...event, kind: 'TradeClose', quantity: cash.quantity, amount: cash.amount, fees: cash.fees ?? '0' };
    } else if (isReinvestment(event)) {
      if (type && type !== 'reinvestment') return unknown(symbol, currency, 'unsupported dividend action');
      if (!positive(event.quantity)) return unknown(symbol, currency, 'unknown reinvestment quantity');
      if (!positive(event.price)) return unknown(symbol, currency, 'unknown reinvestment price');
      pairOf ??= reinvestmentPairs(events);
      const pair = pairOf(event);
      if (pair.invalid) return unknown(symbol, currency, 'ambiguous reinvestment buy');
      corporateActions.push({ ...action, type: 'reinvestment', label: 'Dividend reinvestment' });
      if (pair.buy) {
        if (reinvestedBuys.has(pair.buy)) return unknown(symbol, currency, 'ambiguous reinvestment buy');
        reinvestedBuys.add(pair.buy);
        continue;
      }
      event = { ...event, kind: 'TradeOpen' };
    } else if (type === 'spinoff' || type === 'dividendInKind') {
      try {
        if (event.corporateAction.costBasis == null) throw Error();
        allocatedBasis = minor(event.corporateAction.costBasis, precision);
        if (allocatedBasis < 0n) throw Error();
      } catch {
        return unknown(symbol, currency, 'missing corporate-action cost basis');
      }
      corporateActions.push({ ...action, label: type === 'spinoff' ? 'Spin-off' : 'Dividend in kind' });
      event = { ...event, kind: 'TradeOpen' };
    } else if (
      type !== 'cashInLieu' &&
      type !== 'cashMerger' &&
      type !== 'maturity' &&
      type !== 'worthless' &&
      (type || !['TradeOpen', 'TradeClose'].includes(event.kind))
    ) {
      return unknown(symbol, currency, 'corporate action');
    }
    if (
      type === 'cashInLieu' ||
      type === 'cashMerger' ||
      type === 'maturity' ||
      type === 'worthless' ||
      (type === 'split' && event.kind === 'TradeClose')
    ) {
      try {
        if (typeof event.amount !== 'string') throw Error();
        cashProceeds = minor(event.amount, precision);
        if (cashProceeds < 0n) throw Error();
      } catch {
        return unknown(
          symbol,
          currency,
          type === 'cashMerger'
            ? 'unknown merger proceeds'
            : type === 'maturity'
              ? 'unknown maturity payment'
              : 'unknown cash-in-lieu proceeds',
        );
      }
      corporateActions.push(
        type === 'cashMerger' || type === 'maturity' || type === 'worthless'
          ? {
              ...action,
              id: `${action.id}:cash`,
              label: { maturity: 'Matured', worthless: 'Delisted, worth nothing' }[type] ?? 'Cash merger',
            }
          : { ...action, id: `${action.id}:cash`, type: 'cashInLieu', label: 'Cash in lieu' },
      );
      event = { ...event, kind: 'TradeClose' };
    }
    if (!positive(event.quantity)) return unknown(symbol, currency, 'unknown quantity');
    if (allocatedBasis === null && cashProceeds === null && !DECIMAL.test(event.price)) {
      return unknown(symbol, currency, 'unknown price');
    }
    const quantity = minor(event.quantity, 12);
    let fees;
    try {
      if (event.fees === null) return unknown(symbol, currency, 'unknown fees');
      fees = minor(event.fees ?? '0', precision);
      if (fees < 0n) return unknown(symbol, currency, 'unknown fees');
    } catch {
      return unknown(symbol, currency, 'unknown fees');
    }
    const principal =
      allocatedBasis ?? cashProceeds ?? rounded(quantity * minor(event.price, 12), 10n ** BigInt(24 - precision));
    if (short && event.positionEffect === 'open') {
      if (open.length) return unknown(symbol, currency, 'long and short at once');
      if (principal < fees) return unknown(symbol, currency, 'fees exceed proceeds');
      const proceeds = principal - fees;
      shorts.push({
        date: event.date,
        id: event.externalId ?? `${symbol}:${place}`,
        quantity,
        proceeds,
        originalQuantity: quantity,
      });
      if (method === 'average') {
        let total = shorts.reduce((sum, lot) => sum + lot.proceeds, 0n);
        let units = shorts.reduce((sum, lot) => sum + lot.quantity, 0n);
        for (const lot of shorts) {
          lot.proceeds = (total * lot.quantity) / units;
          total -= lot.proceeds;
          units -= lot.quantity;
        }
      }
      continue;
    }
    if (short) {
      // Bought back: the oldest short sale first (the newest under LIFO), each sale's proceeds against its share of
      // what buying back cost.
      const held = shorts.reduce((sum, lot) => sum + lot.quantity, 0n);
      if (quantity > held) return unknown(symbol, currency, 'missing opening short sale');
      const cost = principal + fees;
      const ordered = method === 'lifo' ? [...shorts].reverse() : [...shorts];
      let left = quantity;
      let remainingHeld = held;
      let costLeft = cost;
      let proceeds = 0n;
      let weightedDays = 0n;
      const matched = [];
      for (const lot of ordered) {
        if (!left) break;
        // Under average, every open short sale gives up its share; otherwise oldest (or newest) first.
        const take =
          method === 'average' ? (left * lot.quantity) / remainingHeld : lot.quantity < left ? lot.quantity : left;
        remainingHeld -= lot.quantity;
        if (!take) continue;
        const lotProceeds = rounded(lot.proceeds * take, lot.quantity);
        const lotCost = take === left ? costLeft : rounded(cost * take, quantity);
        costLeft -= lotCost;
        const days = Math.floor((Date.parse(event.date.slice(0, 10)) - Date.parse(lot.date.slice(0, 10))) / DAY);
        weightedDays += BigInt(days) * take;
        // Each short sale brought in its own amount: its proceeds are its own, not a share of the total.
        matched.push({
          id: lot.id,
          date: lot.date,
          quantity: quantityText(take),
          costBasis: money(lotCost),
          proceeds: money(lotProceeds),
          holdingPeriodDays: days,
        });
        proceeds += lotProceeds;
        lot.proceeds -= lotProceeds;
        lot.quantity -= take;
        left -= take;
      }
      for (let index = shorts.length - 1; index >= 0; index--) if (!shorts[index].quantity) shorts.splice(index, 1);
      disposals.push({
        date: event.date,
        quantity: quantityText(quantity),
        costBasis: money(cost),
        proceeds: money(proceeds),
        realisedGain: money(proceeds - cost),
        ...(event.optionEvent ? { optionEvent: event.optionEvent } : {}),
        holdingPeriodDays: Number(weightedDays / quantity),
        lots: matched,
        short: true,
      });
      continue;
    }
    if (shorts.length) return unknown(symbol, currency, 'long and short at once');
    if (event.kind === 'TradeOpen') {
      const cost = allocatedBasis ?? principal + fees;
      open.push({
        date: event.date,
        id: event.externalId ?? String(place),
        quantity,
        cost,
        originalCost: cost,
        originalQuantity: quantity,
      });
      if (units !== null) units += quantity;
      unspread = method === 'average';
      continue;
    }
    const held = heldNow();
    if (quantity > held) return unknown(symbol, currency, 'missing opening position');
    if (principal < fees) return unknown(symbol, currency, 'fees exceed proceeds');
    const poolCost = method === 'average' ? open.reduce((sum, lot) => sum + lot.cost, 0n) : 0n;
    const costBasis = method === 'average' ? rounded(poolCost * quantity, held) : null;
    const ordered = method === 'hifo' ? [...open] : method === 'lifo' ? fromEnd(open) : open;
    if (method === 'hifo') {
      ordered.sort((left, right) => {
        const difference = right.originalCost * left.originalQuantity - left.originalCost * right.originalQuantity;
        return difference > 0n ? 1 : difference < 0n ? -1 : 0;
      });
    }
    let left = quantity;
    let remainingHeld = held;
    let remainingBasis = costBasis;
    let basis = 0n;
    let weightedDays = 0n;
    const matched = [];
    // Which lots a sale takes can itself depend on a merger lot's open cost or date, except first in, first out: while
    // any is held, the whole sale shares the question.
    const pendingSale = anyPending && method !== 'fifo' && open.some(lot => lot.basisPending);
    for (const lot of ordered) {
      if (!left) break;
      const take =
        method === 'average' ? (left * lot.quantity) / remainingHeld : lot.quantity < left ? lot.quantity : left;
      remainingHeld -= lot.quantity;
      if (!take) continue;
      const cost = method === 'average' ? (remainingBasis * take) / left : rounded(lot.cost * take, lot.quantity);
      if (method === 'average') remainingBasis -= cost;
      const days = Math.floor((Date.parse(event.date.slice(0, 10)) - Date.parse(lot.date.slice(0, 10))) / DAY);
      weightedDays += BigInt(days) * take;
      matched.push({
        id: lot.id,
        date: lot.date,
        quantity: quantityText(take),
        costBasis: money(cost),
        holdingPeriodDays: days,
        ...(lot.basisPending || pendingSale ? { basisPending: true } : {}),
      });
      basis += cost;
      lot.quantity -= take;
      if (method !== 'average') lot.cost -= cost;
      left -= take;
    }
    if (method === 'average') {
      let remainingCost = poolCost - basis;
      let remainingQuantity = held - quantity;
      for (const lot of open.filter(lot => lot.quantity > 0n)) {
        lot.cost = (remainingCost * lot.quantity) / remainingQuantity;
        remainingCost -= lot.cost;
        remainingQuantity -= lot.quantity;
      }
      unspread = false;
    }
    if (method === 'fifo') {
      const kept = open.findIndex(lot => lot.quantity);
      open.splice(0, kept < 0 ? open.length : kept);
    } else if (method === 'lifo') {
      while (open.length && !open.at(-1).quantity) open.pop();
    } else {
      const kept = open.filter(lot => lot.quantity);
      open.length = 0;
      for (const lot of kept) open.push(lot);
    }
    units = held - quantity;
    // Which lots are left is then part of the same question, until none are.
    if (pendingSale) for (const lot of open) lot.basisPending = true;
    disposals.push({
      date: event.date,
      quantity: quantityText(quantity),
      costBasis: money(basis),
      proceeds: money(principal - fees),
      realisedGain: money(principal - fees - basis),
      ...(event.optionEvent ? { optionEvent: event.optionEvent } : {}),
      ...(matched.some(lot => lot.basisPending) ? { basisPending: true } : {}),
      holdingPeriodDays: Number(weightedDays / quantity),
      lots: matched,
    });
  }
  spread();
  const quantity = open.reduce((sum, lot) => sum + lot.quantity, 0n);
  const cost = open.reduce((sum, lot) => sum + lot.cost, 0n);
  const shortQuantity = shorts.reduce((sum, lot) => sum + lot.quantity, 0n);
  const shortProceeds = shorts.reduce((sum, lot) => sum + lot.proceeds, 0n);
  return {
    symbol,
    currency,
    status: 'complete',
    reason: null,
    // Shares sold short count below zero, and what they brought in as a negative cost: a lot's gain is then its value
    // less its cost, as for any other.
    quantity: quantityText(quantity - shortQuantity),
    cost: money(cost - shortProceeds),
    // Part of the cost came through a merger that also paid cash: how it splits depends on the country.
    ...(open.some(lot => lot.basisPending) ? { basisPending: true } : {}),
    openLots: [
      ...open.map(lot => ({
        id: lot.id,
        date: lot.date,
        quantity: quantityText(lot.quantity),
        unitCost: method === 'average' ? unitCost(cost, quantity) : unitCost(lot.cost, lot.quantity),
        cost: money(lot.cost),
        ...(lot.basisPending ? { basisPending: true } : {}),
      })),
      ...shorts.map(lot => ({
        id: lot.id,
        date: lot.date,
        quantity: quantityText(-lot.quantity),
        unitCost: unitCost(lot.proceeds, lot.quantity),
        cost: money(-lot.proceeds),
        short: true,
      })),
    ],
    disposals,
    corporateActions,
  };
}

/**
 * @param {{ method?: string, currency?: string, evidence?: object[] }} [options] `evidence`: every saved activity, when
 *   `activities` ends at an earlier date, since cash for a fraction may arrive after it
 */
export function buildLots(activities, { method = 'fifo', currency, evidence = activities } = {}) {
  if (!LOT_METHODS.includes(method)) throw Error('Choose a valid cost-basis method.');
  if (!Object.hasOwn(currencies, currency)) throw Error('Choose a supported lot currency.');
  const groups = new Map();
  const unscopedAction = activities.some(
    event =>
      !event.symbol &&
      (event.split || event.corporateAction || ['Adjustment', 'Split', 'CorporateAction'].includes(event.kind)),
  );
  for (const event of activities) {
    if (!event.symbol || !relevant(event)) continue;
    const group = groups.get(event.symbol) ?? [];
    group.push(event);
    groups.set(event.symbol, group);
  }
  // A listing that receives lots from another (a merger, a new symbol) is worked out after the one it receives from.
  const from = new Map(
    [...groups].map(([symbol, events]) => [
      symbol,
      new Set(
        events
          .filter(event => actionType(event) === 'exchangeIn' && event.corporateAction.fromSymbol !== symbol)
          .map(event => event.corporateAction.fromSymbol),
      ),
    ]),
  );
  const order = [];
  const placed = new Set();
  const place = (symbol, path = new Set()) => {
    if (placed.has(symbol) || path.has(symbol) || !groups.has(symbol)) return;
    path.add(symbol);
    for (const earlier of from.get(symbol)) place(earlier, path);
    placed.add(symbol);
    order.push(symbol);
  };
  for (const symbol of [...groups.keys()].sort()) place(symbol);
  // On one day, lots arriving from another listing come first, so a listing can hand on what it was just given (A to B
  // to C); a listing that only changes its ISIN hands its lots on before it takes them back.
  const leg = event => {
    const type = actionType(event);
    if (type === 'exchangeIn') return event.corporateAction.fromSymbol === event.symbol ? 3 : 0;
    return type === 'exchange' ? 2 : 1;
  };
  const refused = roundedExchanges(evidence);
  const incoming = new Map();
  const results = new Map();
  for (const symbol of order) {
    results.set(
      symbol,
      unscopedAction
        ? unknown(symbol, currency, 'corporate action')
        : calculate(
            [...groups.get(symbol)].sort(
              (left, right) =>
                String(left.date).localeCompare(String(right.date)) ||
                leg(left) - leg(right) ||
                // Same day with no time: the buy first, as a sale can only come out of what is held.
                (left.kind === 'TradeClose') - (right.kind === 'TradeClose'),
            ),
            symbol,
            currency,
            method,
            refused,
            incoming,
          ),
    );
  }
  // Lots that left a listing and arrived nowhere: that listing is unknown, never complete with its lots gone.
  for (const { from } of incoming.values()) {
    if (results.get(from)?.status === 'complete') {
      results.set(from, unknown(from, currency, 'exchanged lots were not received'));
    }
  }
  return [...results].sort(([left], [right]) => left.localeCompare(right)).map(([, result]) => result);
}
