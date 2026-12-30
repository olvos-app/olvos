// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One account's insights from its saved details: value series, explained change, portfolios, holdings, realized P/L
// and paged history. Sums use integer minor units; amounts leave as decimal strings in the account's own currency.
import { convertMinor, fitted } from '../../shared/core/currency.mjs';
import { currencies } from '../../shared/core/domain.mjs';
import { addDays, SERIES_POINTS } from '../../shared/core/period.mjs';
import { assetClassOf } from '../../shared/investments/assets.mjs';
import { quantitySum } from '../../shared/investments/exposure.mjs';
import { instrumentIdentity } from '../../shared/investments/instruments.mjs';
import { fail } from '../lib/errors.mjs';
import { cashMovementCoverage, completeCashPeriod } from '../storage/coverage.mjs';

const INCOME_KINDS = new Set(['Dividend', 'Interest', 'Staking']);
const FLOW_KINDS = new Set(['Deposit', 'Withdrawal', 'Transfer']);

export function precisionOf(currency) {
  return currencies[currency] ?? 2;
}

function toMinor(value, precision) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number * 10 ** precision) : 0;
}

export function toDecimal(minorUnits, precision) {
  return (minorUnits / 10 ** precision).toFixed(precision);
}

export const day = timestamp => String(timestamp).slice(0, 10);
// eToro statements write "-" in Copied From for positions opened directly.
const portfolioName = name => (name && name !== '-' ? name : 'Direct');
export const inRange = (date, from, to) => (!from || date >= from) && (!to || date <= to);

// Daily account values in the account currency, oldest first.
export function valueSeries(balances, currency) {
  const precision = precisionOf(currency);
  const points = [];
  for (const row of balances || []) {
    const rows = row.accounts.filter(a => a.currency === currency && a.total != null);
    if (!rows.length) continue;
    const sum = field => rows.reduce((total, a) => total + toMinor(a[field] ?? 0, precision), 0);
    points.push({ date: row.date, total: sum('total'), invested: sum('invested'), pnl: sum('pnl'), cash: sum('cash') });
  }
  return points.sort((a, b) => a.date.localeCompare(b.date));
}

// Keep the first and last point and evenly sample the rest. A dated series also keeps each month's last day: month
// figures are read from it, and a month closed on a sampled earlier day would show the wrong change.
export function downsample(points, limit = SERIES_POINTS) {
  if (points.length <= limit) return points;
  const step = (points.length - 1) / (limit - 1);
  const keep = new Set(Array.from({ length: limit }, (_, i) => Math.round(i * step)));
  points.forEach((point, i) => {
    const month = typeof point?.date === 'string' ? point.date.slice(0, 7) : null;
    if (month && points[i + 1]?.date?.slice(0, 7) !== month) keep.add(i);
  });
  return [...keep].sort((a, b) => a - b).map(i => points[i]);
}

/** The parts a change is made of, and which one each kind of movement belongs to. */
const PARTS = ['netDeposits', 'realized', 'income', 'fees', 'taxes', 'adjustments'];
const PART_OF = {
  ...Object.fromEntries([...FLOW_KINDS].map(kind => [kind, 'netDeposits'])),
  ...Object.fromEntries([...INCOME_KINDS].map(kind => [kind, 'income'])),
  Fee: 'fees',
  Tax: 'taxes',
  Adjustment: 'adjustments',
};

// Explain an account's value change between two dates:
// change = net deposits + realized P/L + income − fees − taxes + adjustments + unrealized change.
// Foreign movements convert at their day's rate (else today's); unconvertible ones are counted in `unconverted`.
// `estimates` (minor units) stand in when nothing is saved; with `exact` there is no cash, so a buy is money put in.
export function explainChange(
  details,
  {
    from,
    to,
    currency,
    currentValue = null,
    today,
    rates = null,
    ratesOn = null,
    estimates = [],
    exact = false,
    report = null,
    // The day the current value describes: a source's last read, not always today.
    valueDate = null,
  },
) {
  const precision = precisionOf(currency);
  const saved = valueSeries(details.balances, currency);
  const series = saved.length ? saved : estimates;
  // Never after the end: for an account closed before the period, start and end are the same last value.
  const before = series.filter(p => p.date < from && p.date <= to).at(-1);
  // A saved value has a day but no time: money or holdings moved in or out on the first value's own day may be in it
  // or not. With nothing saved before the period, the start is the first value in it on a day without such a move;
  // when every day has one, the start stays unknown. Only these decide what was put in and so what was earned;
  // interest, fees and trades only shift amounts between explained and unexplained, so they leave a day clear.
  const movedOn = new Set((details.activities || []).filter(a => FLOW_KINDS.has(a.kind)).map(a => day(a.date)));
  const inPeriod = series.filter(p => p.date >= from && p.date <= to);
  const startPoint = before || (saved.length ? inPeriod.find(p => !movedOn.has(p.date)) : inPeriod[0]) || null;
  const atOrBeforeEnd = series.filter(p => p.date <= to).at(-1) || null;
  const live = currentValue != null && to >= today;

  const start = startPoint ? startPoint.total : null;
  // Explained from the day after the start's own value: it already holds what happened up to that day, and it can be
  // older than the period (a server that was off, a source that didn't sync), when what moved in between is part of the
  // change too. Counted only from the period's first day, a deposit made in that gap would read as a market gain.
  const since = startPoint ? addDays(startPoint.date, 1) : from;
  const end = live ? toMinor(currentValue, precision) : (atOrBeforeEnd?.total ?? null);

  const sums = {
    netDeposits: 0,
    deposits: 0,
    withdrawals: 0,
    realized: 0,
    income: 0,
    fees: 0,
    taxes: 0,
    adjustments: 0,
  };
  let unconverted = 0;
  // Income and realised results also in the reporting currency, each payment or close converted and rounded once, then
  // added: the dividends card, the closed list and the journal add the same cents, so they agree. Null when one has no
  // rate to it.
  const reported = report ? { income: 0, realized: 0 } : null;
  // The same from the start's own day, which is what adds up to the change when that day is before the period.
  const sinceStart = report ? { income: 0, realized: 0 } : null;
  // Only the period's own days, as those lists show.
  const listed = date => inRange(date, from, to);
  // From the amount in its own currency, as each list beside it converts it.
  const report1 = (field, date, amount, from = currency) => {
    if (!reported) return;
    const value = inAccount(amount, from, report, rates);
    for (const totals of listed(date) ? [reported, sinceStart] : [sinceStart]) {
      totals[field] = value === null || totals[field] === null ? null : totals[field] + value;
    }
  };
  // Money put in, in the reporting currency: each deposit at its own day's rate, since what the rate did after it is
  // part of what the investments made. Null when one has no rate.
  let putInReport = report ? 0 : null;
  const putIn = (activity, date, sign) => {
    if (putInReport === null) return;
    const value = movementInAccount(activity, report, { rates, ratesOn, date });
    putInReport = value === null ? null : putInReport + sign * value;
  };
  const holdingsOnly = exact && !saved.length;
  // Closes in the period whose result the source didn't give: the realised total is unknown, never their zero.
  let realizedUnknown = 0;
  // Parts with an amount no rate converts: unknown as a whole, never the sum of the rest.
  const unknownParts = new Set();
  // Money or holdings moved in or out by an unknown amount: what was put in, and so what was earned, isn't known.
  let unknownFlows = 0;
  // The day the end value describes. What happened after it isn't in it: a deposit made later isn't a loss, so with one
  // there the two can't be compared. A value worked out from the saved record itself (typed holdings) holds all of it.
  const endsOn = live ? (valueDate ?? today) : (atOrBeforeEnd?.date ?? to);
  let after = false;
  for (const trade of details.trades || []) {
    if (trade.closedAt && inRange(day(trade.closedAt), since, to) && trade.pnl == null) {
      realizedUnknown += 1;
      if (reported && listed(day(trade.closedAt))) reported.realized = null;
      if (sinceStart) sinceStart.realized = null;
    } else if (trade.closedAt && inRange(day(trade.closedAt), since, to)) {
      // In the account's currency, at the rate every list of closed trades uses; without one the result is unknown.
      const pnl = inAccount(trade.pnl, trade.currency ?? currency, currency, rates);
      if (pnl === null) {
        unconverted += 1;
        unknownParts.add('realized');
      } else {
        sums.realized += pnl;
      }
      if (day(trade.closedAt) > endsOn) after = true;
      report1('realized', day(trade.closedAt), trade.pnl, trade.currency ?? currency);
    }
  }
  for (const activity of details.activities || []) {
    const date = day(activity.date);
    if (!inRange(date, since, to)) continue;
    const isTrade = activity.kind === 'TradeOpen' || activity.kind === 'TradeClose';
    // A buy or sale only moves value within an account that holds cash: nothing to convert or count.
    if (isTrade && !holdingsOnly) continue;
    if (inKind(activity)) {
      unknownFlows += 1;
      continue;
    }
    const amount = movementInAccount(activity, currency, { rates, ratesOn, date });
    if (amount === null) {
      unconverted += 1;
      const part = isTrade ? 'netDeposits' : PART_OF[activity.kind];
      if (part === 'netDeposits') unknownFlows += 1;
      if (part === 'income' && reported) {
        if (listed(date)) reported.income = null;
        sinceStart.income = null;
      }
      if (part) unknownParts.add(part);
      continue;
    }
    if (date > endsOn) {
      after = true;
      if (isTrade || FLOW_KINDS.has(activity.kind)) unknownFlows += 1;
    }
    if (isTrade) {
      // The start's value already holds what was bought on or before its day.
      if (!startPoint || date <= startPoint.date) continue;
      putIn(activity, date, -1);
      sums.netDeposits -= amount;
      if (amount <= 0) sums.deposits -= amount;
      else sums.withdrawals -= amount;
    } else if (FLOW_KINDS.has(activity.kind)) {
      putIn(activity, date, 1);
      sums.netDeposits += amount;
      if (amount >= 0) sums.deposits += amount;
      else sums.withdrawals += amount;
    } else if (INCOME_KINDS.has(activity.kind)) {
      sums.income += amount;
      report1('income', date, activity.amount, activity.currency ?? currency);
    } else if (activity.kind === 'Fee') {
      sums.fees += amount;
    } else if (activity.kind === 'Tax') {
      sums.taxes += amount;
    } else if (activity.kind === 'Adjustment') {
      sums.adjustments += amount;
    }
  }

  // Movements must be known up to the day the end value describes, not beyond it: a statement read this morning holds
  // yesterday's value and yesterday's movements.
  const last = to > today ? today : to;
  const through = endsOn < last ? endsOn : last;
  const coverage = cashMovementCoverage(details, since, through);
  // Nothing can have moved in a window without days (the first value is today's). A value from before the window says
  // nothing about it.
  const cashMovementsComplete =
    since > last ||
    Boolean(through >= since && coverage.from && coverage.to && coverage.from <= since && coverage.to >= through);
  const change = start != null && end != null ? end - start : null;
  // A part said as unknown isn't taken out of what is left either, so the parts shown always add up.
  const explained = PARTS.reduce((total, part) => total + (unknownParts.has(part) ? 0 : sums[part]), 0);
  // Market movement is what's left after the rest, so it is known only when all the rest is. A deposit that isn't known
  // or has no rate would land in it: what is left is then said as not split, never as a gain.
  const left = change != null && !realizedUnknown ? change - explained : null;
  // Holdings kept by hand have no cash: their typed buys and sales are the whole record of money moved.
  const split = (cashMovementsComplete || holdingsOnly) && unconverted === 0 && unknownFlows === 0 && !after;
  const unrealized = split ? left : null;

  // Whether days before the period count too, so the two sums can differ.
  const earlier = Boolean(startPoint) && since < from;
  const out = value => (value == null ? null : toDecimal(value, precision));
  const part = name => (unknownParts.has(name) ? null : out(sums[name]));
  return {
    currency,
    start: out(start),
    startDate: startPoint?.date ?? null,
    // An unknown start is unknown, not estimated.
    startEstimated: Boolean(startPoint) && (!before || (!saved.length && !exact)),
    end: out(end),
    // A source's own older balance is dated its day, never today.
    endDate: live ? endsOn : (atOrBeforeEnd?.date ?? null),
    change: out(change),
    netDeposits: part('netDeposits'),
    deposits: unknownParts.has('netDeposits') ? null : out(sums.deposits),
    withdrawals: unknownParts.has('netDeposits') ? null : out(sums.withdrawals),
    realized: realizedUnknown ? null : part('realized'),
    realizedUnknown,
    income: part('income'),
    ...(reported && {
      netDepositsIn: {
        currency: report,
        amount: unknownParts.has('netDeposits') ? null : reportOut(putInReport, report),
      },
      incomeIn: {
        currency: report,
        amount: reportOut(reported.income, report),
        ...(earlier && { sinceStart: reportOut(sinceStart.income, report) }),
      },
      realizedIn: {
        currency: report,
        amount: reportOut(reported.realized, report),
        ...(earlier && { sinceStart: reportOut(sinceStart.realized, report) }),
      },
    }),
    fees: part('fees'),
    taxes: part('taxes'),
    adjustments: part('adjustments'),
    unrealized: out(unrealized),
    /** What is left when it can't be told apart: market movement and money moved in or out that isn't known. */
    unsplit: split ? null : out(left),
    coverage,
    cashMovementsComplete,
    /** Known from the start of the window, but only this far into it; null when that isn't what is missing. */
    knownUpTo: !cashMovementsComplete && coverage.from && coverage.from <= since ? coverage.to : null,
    unconverted,
    unknownFlows,
  };
}

const reportOut = (value, code) => (value === null ? null : toDecimal(value, precisionOf(code)));

/** Coins or shares moved in or out without cash: a quantity with no money amount. */
const inKind = a => a.kind === 'Transfer' && Number(a.amount) === 0 && a.quantity != null && Number(a.quantity) !== 0;

/** A cash movement in the account currency, in minor units; null when no exchange rate covers it. */
function movementInAccount(activity, currency, { rates, ratesOn, date }) {
  const from = activity.currency ?? currency;
  if (from === currency) return toMinor(activity.amount, precisionOf(currency));
  // Nothing is nothing in every currency: a split listed with no amount needs no rate.
  if (Number(activity.amount) === 0) return 0;
  const known = { ...(rates ?? {}), ...(ratesOn?.(date) ?? {}) };
  try {
    return Number(convertMinor(fitted(activity.amount, from), from, currency, known));
  } catch {
    return null;
  }
}

// A position's amount in the account currency, in minor units; null when no exchange rate covers it.
export function inAccount(value, from, currency, rates) {
  if (value == null) return null;
  if (from === currency) return toMinor(value, precisionOf(currency));
  try {
    return Number(convertMinor(fitted(value, from), from, currency, rates));
  } catch {
    return null;
  }
}
/**
 * Buys in an account by who paid for them, to date, in the account's currency (decimal strings): units bought that
 * say they were paid by you or by an employer. Buys that say neither are `unsaid`; null when no buy says either.
 * A payer with any buy in a currency with no rate has an unknown (null) total, never a smaller or zero one; `missing`
 * counts those buys per payer.
 */
export function paidIn(details, { currency, rates = null }) {
  const sums = { you: 0, employer: 0, unsaid: 0 };
  const missing = { you: 0, employer: 0, unsaid: 0 };
  let said = false;
  for (const activity of details.activities || []) {
    if (activity.kind !== 'TradeOpen') continue;
    const who = activity.contributor === 'you' || activity.contributor === 'employer' ? activity.contributor : 'unsaid';
    // A payer said counts even when its amount can't be converted, so the card says what was left out.
    if (who !== 'unsaid') said = true;
    const minor = inAccount(String(activity.amount).replace(/^-/, ''), activity.currency ?? currency, currency, rates);
    if (minor === null) {
      missing[who] += 1;
      continue;
    }
    sums[who] += minor;
  }
  if (!said) return null;
  const precision = precisionOf(currency);
  const total = who => (missing[who] > 0 ? null : toDecimal(sums[who], precision));
  return { you: total('you'), employer: total('employer'), unsaid: total('unsaid'), missing };
}

/**
 * Whether a position's amount is already today's value, its cost being unknown (`investedIsValue`; crypto details saved
 * before that mark carry no opening price).
 */
export const costUnknown = position =>
  position.pnl == null &&
  (position.investedIsValue === true || (position.assetClass === 'Crypto' && position.openPrice == null));
/**
 * With no gain, whether a position's amount is what it is worth: only when its source says so, or when it has no price
 * and the account value counts it at cost (`valueUnknown`). Any other missing gain (a broker that sent an amount and no
 * gain) leaves its worth unknown.
 */
const amountIsWorth = position => position.valueUnknown === true || costUnknown(position);

/** Sources owned in part count at the share owned; reconciliation compares full source amounts instead. */
export const shareOf = account => (account.share === undefined ? 1 : account.share / 100);
const addOrNull = (a, b) => (a === null || b === null ? null : a + b);

// Open positions grouped by portfolio (direct holdings or each copied investor).
// Cash not inside positions is reported as its own group, so groups add up to the account value.
export function portfolios(details, { currency, accountValue, rates = null }) {
  const precision = precisionOf(currency);
  const groups = new Map();
  let unconverted = false;
  for (const position of details.positions || []) {
    const invested = inAccount(position.invested, position.currency, currency, rates);
    if (invested === null) {
      unconverted = true;
      continue;
    }
    const pnl = inAccount(position.pnl, position.currency, currency, rates);
    const key = portfolioName(position.copyName);
    const group = groups.get(key) || {
      name: key,
      copied: key !== 'Direct',
      invested: 0,
      pnl: 0,
      worth: 0,
      positions: 0,
    };
    group.invested += invested;
    group.pnl = addOrNull(group.pnl, pnl);
    group.worth = addOrNull(group.worth, pnl !== null ? invested + pnl : amountIsWorth(position) ? invested : null);
    group.positions += 1;
    groups.set(key, group);
  }
  for (const copied of details.copies || []) {
    const group = groups.get(copied.name);
    if (group) {
      group.cash = toMinor(copied.cash ?? 0, precision);
      if (copied.avatar) group.avatar = copied.avatar;
    }
  }
  const rows = [...groups.values()].map(g => ({ ...g, value: g.worth === null ? null : g.worth + (g.cash || 0) }));
  const allocated = rows.reduce((sum, g) => sum + (g.value ?? 0), 0);
  // A position left out for want of a rate, or one whose worth isn't known: the remainder isn't known to be cash.
  const unknown = unconverted || rows.some(g => g.value === null);
  const total = accountValue != null ? toMinor(accountValue, precision) : unknown ? null : allocated;
  if (total !== null && total - allocated > 0) {
    rows.push({
      name: unknown ? 'Not valued' : 'Cash',
      // What the row is, for screens: a holding can carry either name.
      rest: unknown ? 'not-valued' : 'cash',
      copied: false,
      cash: unknown ? 0 : total - allocated,
      invested: 0,
      pnl: unknown ? null : 0,
      positions: 0,
      value: total - allocated,
    });
  }
  return rows
    .sort((a, b) => (a.value === null) - (b.value === null) || (b.value ?? 0) - (a.value ?? 0))
    .map(g => ({
      name: g.name,
      ...(g.rest ? { rest: g.rest } : {}),
      copied: g.copied,
      ...(g.avatar ? { avatar: g.avatar } : {}),
      positions: g.positions,
      value: g.value === null ? null : toDecimal(g.value, precision),
      invested: toDecimal(g.invested, precision),
      pnl: g.pnl === null ? null : toDecimal(g.pnl, precision),
      cash: toDecimal(g.cash || 0, precision),
    }));
}

// Open positions grouped by instrument across all portfolios of one account.
export function holdings(details, { currency, rates = null, scope = details.accountExternalId || 'unknown' }) {
  const precision = precisionOf(currency);
  const groups = new Map();
  for (const position of details.positions || []) {
    // With no rate its cost and worth are unknown, but it is still held: listed, never dropped or taken as nothing.
    const invested = inAccount(position.invested, position.currency, currency, rates);
    const pnl = invested === null ? null : inAccount(position.pnl, position.currency, currency, rates);
    const identity = instrumentIdentity(position, scope);
    const key = identity.key;
    const group = groups.get(key) || {
      key,
      symbol: position.symbol,
      name: position.name,
      assetClass: assetClassOf(position.assetClass, position),
      isin: position.isin ?? null,
      exchange: position.exchange ?? null,
      invested: 0,
      pnl: 0,
      worth: 0,
      positions: 0,
      portfolios: new Set(),
      strategies: new Set(),
      listings: new Map(),
      identityConfidence: identity.confidence,
      metadataKeys: new Set(),
      fundKeys: new Set(),
      scopes: new Map(),
      factsScoped: false,
      provided: position.provided ?? null,
      quantities: [],
      facts: position.userFacts ?? null,
      factsFrom: position.userFacts ? 'you' : null,
      maturity: null,
    };
    if (
      position.userFacts &&
      (group.factsFrom !== 'you' || !group.facts || position.userFacts.asOf > group.facts.asOf)
    ) {
      group.facts = position.userFacts;
      group.factsFrom = 'you';
      group.name = position.name; // the name comes with the facts chosen, not from whichever row came first
    }
    // A provider's facts fill in only where nobody saved any.
    if (!group.facts && position.providerFacts) {
      group.facts = position.providerFacts;
      group.factsFrom = 'provider';
    }
    if (position.factsScoped) group.factsScoped = true;
    if (position.scopedKey) {
      group.scopes.set(position.scopedKey, {
        key: position.scopedKey,
        label: position.symbol || position.name,
        overridden: Boolean(position.factsScoped),
        provided: position.provided ?? null,
      });
    }
    group.metadataKeys.add(position.metadataKey || instrumentIdentity(position, scope).key);
    group.fundKeys.add(position.fundKey || position.metadataKey || instrumentIdentity(position, scope).key);
    group.quantities.push(
      position.direction === 'Short' ||
        position.leverage > 1 ||
        ['CFD', 'Option', 'Future'].includes(position.sourceAssetClass || assetClassOf(position.assetClass, position))
        ? null
        : position.quantity,
    );
    group.listings.set(identity.listingKey, {
      key: identity.listingKey,
      symbol: identity.symbol,
      exchange: identity.exchange,
      currency: identity.quoteCurrency,
    });
    // A bond's maturity (US Treasuries, server/markets/treasuries.mjs): one instrument, one day.
    if (!group.maturity && typeof position.maturity === 'string') group.maturity = position.maturity;
    group.invested = addOrNull(group.invested, costUnknown(position) ? null : invested);
    group.pnl = addOrNull(group.pnl, pnl);
    // Each position's worth on its own, so one with a known gain keeps it beside one valued at cost.
    const worth = invested === null ? null : pnl !== null ? invested + pnl : amountIsWorth(position) ? invested : null;
    group.worth = addOrNull(group.worth, worth);
    // Standing in at what was paid, with no price since: its value is the buy's, so it is named wherever that matters.
    // Only lots that add to the value say what it rests on: one with no value of its own (no rate, no gain) doesn't.
    if (worth !== null) group.valued = (group.valued ?? 0) + 1;
    if (position.valueUnknown === true && worth !== null) {
      group.atCost = true;
      group.costPositions = (group.costPositions ?? 0) + 1;
      const since = typeof position.openedAt === 'string' ? position.openedAt.slice(0, 10) : null;
      if (since && (!group.costSince || since < group.costSince)) group.costSince = since;
    }
    group.positions += 1;
    group.portfolios.add(portfolioName(position.copyName));
    group.strategies.add(position.copyName ? 'copied' : 'direct');
    groups.set(key, group);
  }
  return [...groups.values()]
    .map(g => ({ ...g, value: g.worth }))
    .sort((a, b) => (a.value === null) - (b.value === null) || (b.value ?? 0) - (a.value ?? 0))
    .map(g => ({
      key: g.key,
      symbol: g.symbol,
      name: g.name,
      assetClass: g.assetClass,
      isin: g.isin,
      exchange: g.exchange,
      positions: g.positions,
      portfolios: [...g.portfolios],
      strategies: [...g.strategies],
      listings: [...g.listings.values()],
      identityConfidence: g.identityConfidence,
      metadataKeys: [...g.metadataKeys],
      fundKeys: [...g.fundKeys],
      scopes: [...g.scopes.values()],
      provided: g.provided,
      factsScoped: g.factsScoped,
      quantity: quantitySum(g.quantities),
      facts: g.facts,
      factsFrom: g.factsFrom,
      ...(g.maturity ? { maturity: g.maturity } : {}),
      // `atCost`: some of it stands in at what was paid; `costOnly`: all of it does, so no price exists since the buy.
      ...(g.atCost ? { atCost: true } : {}),
      ...(g.atCost && g.costPositions === g.valued ? { costOnly: true } : {}),
      ...(g.costSince ? { costSince: g.costSince } : {}),
      value: g.value === null ? null : toDecimal(g.value, precision),
      invested: g.invested === null ? null : toDecimal(g.invested, precision),
      pnl: g.pnl === null ? null : toDecimal(g.pnl, precision),
    }));
}

/**
 * Open positions whose value today isn't known in the account's currency: no rate for their currency, a source that
 * says it has no price for them (`valueUnknown`), where the holding would otherwise stand at what was paid, or a gain
 * missing where the amount isn't known to be today's value (see `amountIsWorth`).
 */
export function unvaluedPositions(details, { currency, rates = null }) {
  let count = 0;
  for (const position of details.positions || []) {
    const invested = inAccount(position.invested, position.currency, currency, rates);
    const pnlUnconverted = position.pnl != null && inAccount(position.pnl, position.currency, currency, rates) === null;
    const worthUnknown = position.pnl == null && !amountIsWorth(position);
    if (invested === null || pnlUnconverted || worthUnknown || position.valueUnknown === true) count += 1;
  }
  return count;
}

// Realized P/L per closed-trade portfolio in the period, for "who made you money".
export function realizedByPortfolio(details, { from, to, currency, rates = null }) {
  const precision = precisionOf(currency);
  const groups = new Map();
  for (const trade of details.trades || []) {
    if (!trade.closedAt || !inRange(day(trade.closedAt), from, to)) continue;
    const key = portfolioName(trade.copyName);
    const group = groups.get(key) || { name: key, pnl: 0, trades: 0, wins: 0, unknown: 0 };
    groups.set(key, group);
    const pnl = inAccount(trade.pnl, trade.currency ?? currency, currency, rates);
    if (pnl === null) {
      group.unknown += 1;
      continue;
    }
    group.pnl += pnl;
    group.trades += 1;
    if (pnl > 0) group.wins += 1;
  }
  return [...groups.values()].sort((a, b) => b.pnl - a.pnl).map(g => ({ ...g, pnl: toDecimal(g.pnl, precision) }));
}

export function accountInsights(
  details,
  {
    from,
    to,
    currency,
    accountValue,
    today,
    rates = null,
    ratesOn = null,
    scope,
    estimate = null,
    report = null,
    changeTo = to,
    valueDate = null,
  },
) {
  const saved = valueSeries(details.balances, currency).filter(p => inRange(p.date, from, to));
  const precision = precisionOf(currency);
  // Days without a saved value can carry an estimate (statement accounts: positions plus cash from the statements),
  // marked as such; a saved value always wins, and a day the estimate cannot value stays out.
  const known = new Set(saved.map(p => p.date));
  const estimated = (estimate?.points ?? [])
    .filter(p => p.value !== null && !known.has(p.date) && inRange(p.date, from, to))
    .map(p => ({
      date: p.date,
      total: toMinor(p.value, precision),
      invested: null,
      ...(estimate.exact ? {} : { estimated: true }),
    }));
  const series = [...saved, ...estimated].sort((a, b) => a.date.localeCompare(b.date));
  const paid = paidIn(details, { currency, rates });
  return {
    currency,
    // What changed ends where the account's period does: the day before it was closed, for a closed one.
    change: explainChange(details, {
      from,
      to: changeTo,
      currency,
      currentValue: accountValue,
      today,
      rates,
      ratesOn,
      report,
      valueDate,
      exact: Boolean(estimate?.exact),
      estimates: (estimate?.points ?? [])
        .filter(p => p.value !== null)
        .map(p => ({ date: p.date, total: toMinor(p.value, precision) }))
        .sort((a, b) => a.date.localeCompare(b.date)),
    }),
    ...(estimate && estimated.length && !estimate.exact
      ? { estimate: { cash: estimate.cash, anchored: estimate.anchored, days: estimated.length } }
      : {}),
    series: downsample(series).map(p => ({
      date: p.date,
      total: toDecimal(p.total, precision),
      invested: p.invested === null ? null : toDecimal(p.invested, precision),
      ...(p.estimated ? { estimated: true } : {}),
    })),
    portfolios: portfolios(details, { currency, accountValue, rates }),
    holdings: holdings(details, { currency, rates, scope }),
    unvalued: unvaluedPositions(details, { currency, rates }),
    realizedByPortfolio: realizedByPortfolio(details, { from, to, currency, rates }),
    openPositions: (details.positions || []).length,
    ...(paid ? { paidIn: paid } : {}),
    warnings: details.warnings ?? [],
    fetchedAt: details.fetchedAt ?? null,
  };
}

// One account's values and cash movements in the reporting currency, limited to dates where both are known.
export function accountReturnData(details, { from, to, account, currency, rates, ratesOn = null }) {
  const precision = precisionOf(account.currency);
  const all = valueSeries(details.balances, account.currency).map(p => ({
    date: p.date,
    value: p.total / 10 ** precision,
  }));
  if (all.length < 2) return { reason: 'no-values' };
  const coverage = completeCashPeriod(details);
  if (!coverage) return { reason: 'deposits' };
  const firstValue = all[0].date;
  // Coins or shares moved in or out without cash carry no known value as money: the return is known only from the day
  // after the last of them (that day's value may be from before they came), never their arrival counted as a gain.
  const lastInKind = (details.activities || [])
    .filter(inKind)
    .map(a => day(a.date))
    .filter(date => date <= to)
    .sort()
    .at(-1);
  const start = [from, firstValue, coverage.from, ...(lastInKind ? [addDays(lastInKind, 1)] : [])].sort().at(-1);
  const end = [to, coverage.to, all.at(-1).date].sort()[0];
  const before = all.filter(p => p.date < start).at(-1);
  const inside = all.filter(p => p.date >= start && p.date <= end);
  // The value before the period is its base, unless it is from before holdings moved in kind (or on that day).
  const points = before && start === from && !(lastInKind && before.date <= lastInKind) ? [before, ...inside] : inside;
  if (points.length < 2) return { reason: 'deposits', knownFrom: coverage.from };
  let factor = shareOf(account);
  if (account.currency !== currency) {
    const converted = inAccount('1000000', account.currency, currency, rates);
    if (converted === null) return { reason: 'no-rate' };
    factor *= converted / 10 ** precisionOf(currency) / 1000000;
  }
  // A deposit in another currency is converted at its day's rate (else today's); without one the return is unknown.
  const moved = (details.activities || []).filter(
    a => FLOW_KINDS.has(a.kind) && day(a.date) > points[0].date && day(a.date) <= end,
  );
  const flows = [];
  for (const a of moved) {
    const own = movementInAccount(a, account.currency, { rates, ratesOn, date: day(a.date) });
    if (own === null) return { reason: 'no-rate' };
    flows.push({ date: day(a.date), amount: (own / 10 ** precision) * factor });
  }
  return {
    values: points.map(p => ({ date: p.date, value: p.value * factor })),
    flows,
    knownFrom: coverage.from,
    // Deposits (or what moved in without cash) aren't known back to the start of the period.
    partial: start > [from, firstValue].sort().at(-1),
  };
}

const tradeAmount = (trade, currency, rates) => inAccount(trade.pnl, trade.currency ?? currency, currency, rates);
const positionAmount = (position, currency, rates) => {
  const invested = inAccount(position.invested, position.currency ?? currency, currency, rates);
  const gain = inAccount(position.pnl, position.currency ?? currency, currency, rates);
  if (costUnknown(position)) return invested;
  return invested === null || gain === null ? null : invested + gain; // the table shows this value as unknown too
};

// Paged, filtered history rows for one account, so the browser never loads the full archive.
export function historyPage(
  details,
  {
    kind,
    from,
    to,
    query = '',
    group = 'cash',
    page = 0,
    pageSize = 50,
    sort = 'source',
    currency = null,
    rates = null,
  },
) {
  const text = String(query).toLowerCase();
  let rows;
  if (kind === 'trades') {
    rows = (details.trades || []).filter(t => t.closedAt && inRange(day(t.closedAt), from, to));
  } else if (kind === 'activity') {
    const trading = new Set(['TradeOpen', 'TradeClose']);
    rows = (details.activities || []).filter(
      a => inRange(day(a.date), from, to) && (group === 'all' || (group === 'trading') === trading.has(a.kind)),
    );
  } else if (kind === 'positions') {
    rows = (details.positions || []).map(p => (costUnknown(p) ? { ...p, investedIsValue: true } : p));
  } else {
    throw fail('Unknown history type.');
  }
  if (text) {
    rows = rows.filter(r =>
      `${r.symbol || ''} ${r.name || ''} ${r.copyName || ''} ${r.description || ''} ${r.kind || ''}`
        .toLowerCase()
        .includes(text),
    );
  }
  if (['date-asc', 'date-desc', 'name-asc', 'name-desc'].includes(sort)) {
    const value = r =>
      sort.startsWith('date')
        ? String(r.closedAt || r.openedAt || r.date || '')
        : String(r.name || r.description || r.symbol || '');
    rows = [...rows].sort((a, b) => value(a).localeCompare(value(b)) * (sort.endsWith('desc') ? -1 : 1));
  }
  if (['amount-asc', 'amount-desc'].includes(sort)) {
    // Compared in one currency, across the whole list. A row without a rate or gain can't be ranked, so it goes last.
    const direction = sort.endsWith('desc') ? -1 : 1;
    const amount = new Map(
      rows.map(r => [r, kind === 'trades' ? tradeAmount(r, currency, rates) : positionAmount(r, currency, rates)]),
    );
    rows = [...rows].sort((a, b) => {
      const [x, y] = [amount.get(a), amount.get(b)];
      if (x === null || y === null) return Number(x === null) - Number(y === null);
      return (x - y) * direction;
    });
  }
  const size = Math.min(200, Math.max(10, Number(pageSize) || 50));
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(Math.max(0, Number(page) || 0), pages - 1);
  return { total: rows.length, page: current, pages, rows: rows.slice(current * size, current * size + size) };
}
