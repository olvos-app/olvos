// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Rebuild only known imported lots, using saved native-currency closes. Never substitutes for account wealth or returns.
import { currencies, dateValid, minor, toAmount } from '../../shared/core/domain.mjs';
import { addDays, DAY, localDate } from '../../shared/core/period.mjs';
import { rawClose, splitCoverage, splitRatio } from '../../shared/investments/splits.mjs';
import { typedCloses } from '../connectors/manual/index.mjs';
import { fail } from '../lib/errors.mjs';
import { completeCashPeriod } from '../storage/coverage.mjs';
const day = value => String(value).slice(0, 10);
const QUANTITY = /^\d{1,12}(\.\d{1,12})?$/;
const SIGNED_QUANTITY = /^-?\d{1,12}(\.\d{1,12})?$/;
/** A transfer moves shares in or out (signed quantity) without cash; its cost stays unknown to the lot ledger. */
const isTransfer = e =>
  e.kind === 'Transfer' && e.symbol && typeof e.quantity === 'string' && SIGNED_QUANTITY.test(e.quantity);
const signed = e =>
  isTransfer(e) ? minor(e.quantity, 12) : minor(e.quantity, 12) * (e.kind === 'TradeClose' ? -1n : 1n);
const isSplit = event =>
  event.corporateAction?.type === 'split' || (!event.corporateAction && (event.split || event.kind === 'Split'));
/**
 * Quantities before the first saved event, rolled back from verified current positions through saved trades and
 * splits. Null when the roll-back fails; a negative opening means saved activity contradicts the position.
 */
function openingsFrom(events, anchor) {
  const after = new Map(Object.entries(anchor.quantities).map(([symbol, quantity]) => [symbol, minor(quantity, 12)]));
  const failed = new Map();
  for (const e of [...events].reverse()) {
    if (day(e.date) > anchor.date || failed.has(e.symbol)) continue;
    const quantity = after.get(e.symbol) || 0n;
    if (isSplit(e)) {
      const action = e.corporateAction;
      if (action) {
        const ratio = splitRatio(action.numerator, action.denominator);
        if (!ratio || ratio.numerator <= 0n || (quantity * ratio.denominator) % ratio.numerator) {
          failed.set(e.symbol, ratio ? 'split exceeds quantity precision' : 'unknown split ratio');
          continue;
        }
        after.set(e.symbol, (quantity * ratio.denominator) / ratio.numerator);
      } else if (typeof e.quantity === 'string' && /^-?\d{1,12}(?:\.\d{1,12})?$/.test(e.quantity)) {
        after.set(e.symbol, quantity - minor(e.quantity, 12));
      } else {
        failed.set(e.symbol, 'unknown split ratio');
      }
    } else if (['TradeOpen', 'TradeClose'].includes(e.kind) || isTransfer(e)) {
      if (!isTransfer(e) && !QUANTITY.test(e.quantity || '')) failed.set(e.symbol, 'unknown quantity');
      else after.set(e.symbol, quantity - signed(e));
    }
  }
  return { openings: after, failed };
}
function untrusted(events, { currency, splitHistory, anchor, from }) {
  const found = new Map();
  const held = new Map();
  const ratios = new Map();
  const matched = new Set();
  const splitAdjusted = new Set();
  const shifted = [];
  const flag = (symbol, reason) => found.has(symbol) || found.set(symbol, reason);
  if (anchor) {
    for (const symbol of anchor.unsupported ?? []) flag(symbol, 'unsupported position');
    const { openings, failed } = openingsFrom(events, anchor);
    for (const [symbol, reason] of failed) flag(symbol, reason);
    for (const [symbol, quantity] of openings) {
      if (quantity < 0n) flag(symbol, 'anchor contradiction');
      else if (quantity > 0n) held.set(symbol, quantity);
    }
  }
  const checkDay = date => {
    for (const [symbol, q] of held) if (q < 0n) flag(symbol, 'missing opening position');
    return date;
  };
  let today = null;
  for (const e of events) {
    const date = e.date.slice(0, 10);
    if (date !== today) today = checkDay(date);
    if (e.currency !== currency) flag(e.symbol, 'different currency');
    if (isSplit(e)) {
      const quantity = held.get(e.symbol) || 0n;
      if (quantity <= 0n) {
        flag(e.symbol, 'missing opening position');
        continue;
      }
      const action = e.corporateAction;
      let ratio = action ? splitRatio(action.numerator, action.denominator) : null;
      if (!action && typeof e.quantity === 'string' && /^-?\d{1,12}(?:\.\d{1,12})?$/.test(e.quantity)) {
        ratio = { numerator: quantity + minor(e.quantity, 12), denominator: quantity };
      }
      if (!ratio || ratio.numerator <= 0n) {
        flag(e.symbol, 'unknown split ratio');
        continue;
      }
      if (action?.cashInLieu) {
        flag(e.symbol, 'corporate action');
        continue;
      }
      if ((quantity * ratio.numerator) % ratio.denominator) {
        flag(e.symbol, 'split exceeds quantity precision');
        continue;
      }
      ratios.set(e, ratio);
      held.set(e.symbol, (quantity * ratio.numerator) / ratio.denominator);
      const history = splitHistory[e.symbol];
      if (!splitCoverage(history, date)) {
        flag(e.symbol, 'missing split coverage');
        continue;
      }
      const nearby = history.splits.filter(split => Math.abs(Date.parse(split.date) - Date.parse(date)) <= 3 * DAY);
      const match = nearby.filter(split => {
        const provider = splitRatio(split.numerator, split.denominator);
        return provider && provider.numerator * ratio.denominator === ratio.numerator * provider.denominator;
      });
      if (match.length !== 1 || matched.has(match[0])) {
        flag(e.symbol, nearby.length ? 'split mismatch' : 'source split missing from provider');
        continue;
      }
      matched.add(match[0]);
      splitAdjusted.add(e.symbol);
      if (match[0].date !== date) {
        shifted.push({ symbol: e.symbol, from: [date, match[0].date].sort()[0], to: [date, match[0].date].sort()[1] });
      }
    } else if (
      e.split ||
      e.corporateAction ||
      ['Adjustment', 'Split', 'CorporateAction', 'Dividend'].includes(e.kind)
    ) {
      flag(e.symbol, 'corporate action');
    } else if (isTransfer(e)) {
      held.set(e.symbol, (held.get(e.symbol) || 0n) + signed(e));
    } else if (!QUANTITY.test(e.quantity || '')) {
      flag(e.symbol, 'unknown quantity');
    } else {
      held.set(e.symbol, (held.get(e.symbol) || 0n) + signed(e));
    }
  }
  checkDay(null);
  const openings = anchor ? new Map([...openingsFrom(events, anchor).openings].filter(([, q]) => q > 0n)) : new Map();
  // Rolled back from today, a holding is right from a missing split's day on: only days drawn before it would be wrong.
  const drawnFrom = [from, anchor?.coveredFrom ?? from].sort().at(-1);
  for (const [symbol, history] of Object.entries(splitHistory)) {
    for (const split of history?.splits ?? []) {
      if (matched.has(split)) continue;
      let quantity = split.date > drawnFrom ? (openings.get(symbol) ?? 0n) : 0n;
      let heldOnDay = false;
      for (const event of events.filter(event => event.symbol === symbol && event.date.slice(0, 10) <= split.date)) {
        if (quantity > 0n && event.date.slice(0, 10) === split.date) heldOnDay = true;
        const ratio = ratios.get(event);
        if (ratio) {
          quantity = (quantity * ratio.numerator) / ratio.denominator;
        } else if (
          (['TradeOpen', 'TradeClose'].includes(event.kind) && QUANTITY.test(event.quantity || '')) ||
          isTransfer(event)
        ) {
          quantity += signed(event);
        }
      }
      if (quantity > 0n || heldOnDay) flag(symbol, 'provider split missing from source');
    }
  }
  const withheld = [...found]
    .map(([symbol, reason]) => ({ symbol, reason }))
    .sort((a, b) => a.symbol.localeCompare(b.symbol));
  return {
    withheld,
    ratios,
    splitAdjusted: [...splitAdjusted].filter(symbol => !found.has(symbol)).sort(),
    shifted,
    openings,
  };
}
const MAX_POINTS = 4_000_000;
const WITHHELD = {
  'corporate action': 'an unsupported corporate action or adjustment',
  'missing opening position': 'an unknown opening position or more shares sold than the statements bought',
  'different currency': 'activity in another currency',
  'too many trades': 'more trades than can be matched this way',
  'unknown quantity': 'a quantity that could not be read',
  'unknown split ratio': 'a split without a readable positive ratio',
  'split exceeds quantity precision': 'a split exceeding 12-decimal quantity precision',
  'missing split coverage': 'incomplete provider split coverage through the price fetch as-of date',
  'split mismatch': 'split dates or ratios that do not match the price provider',
  'source split missing from provider': 'a split reported by the source but not by the price provider',
  'provider split missing from source': 'a split reported by the price provider but not by the source while held',
  'anchor contradiction': 'saved activity that contradicts the verified current position (more sold than ever held)',
  'unsupported position':
    'a current position that cannot anchor history (short, copied, other currency or no quantity)',
};
/**
 * `steady`: symbols priced by hand, whose last price holds until the next. `anchor`: verified current positions and
 * the first complete day, so openings before the statements roll back from them; without it, no unreported openings
 * are assumed. `symbol` limits the series to one holding and adds its quantity to each point.
 */
export function rebuildKnownLots(
  activities,
  prices,
  { from, to, currency, steady = new Set(), splitHistory = {}, anchor = null, symbol: only = null, cash = null },
) {
  const unscopedAction = activities.some(
    event =>
      !event.symbol &&
      (event.split || event.corporateAction || ['Adjustment', 'Split', 'CorporateAction'].includes(event.kind)),
  );
  const events = [...activities]
    .filter(
      a =>
        a.symbol &&
        (['TradeOpen', 'TradeClose', 'Adjustment', 'Split', 'CorporateAction'].includes(a.kind) ||
          a.split ||
          a.corporateAction ||
          isTransfer(a) ||
          (a.kind === 'Dividend' && a.quantity != null)),
    )
    .sort((a, b) => a.date.localeCompare(b.date));
  if (!events.length) {
    // `everyRange`: no other period would draw anything either, so the page offers none.
    return {
      status: 'unknown',
      series: [],
      everyRange: true,
      reason: 'No share-quantity activity is saved for reconstruction.',
    };
  }
  const dates = [];
  for (let time = Date.parse(from); time <= Date.parse(to); time += DAY) {
    dates.push(new Date(time).toISOString().slice(0, 10));
  }
  // So many holdings over so many days is more than one answer can draw. Each counts from its first activity, or from
  // the first covered day where what was held before the statements is known.
  const firstDays = new Map();
  for (const { symbol, date } of events) if (!firstDays.has(symbol)) firstDays.set(symbol, date.slice(0, 10));
  const coveredFrom = anchor ? (anchor.coveredFrom ?? from) : null;
  let points = 0;
  for (const first of firstDays.values()) {
    const start = [coveredFrom && coveredFrom < first ? coveredFrom : first, from].sort().at(-1);
    points += Math.max(0, (Date.parse(to) - Date.parse(start)) / DAY + 1);
  }
  if (points > MAX_POINTS) {
    return { status: 'unknown', series: [], everyRange: false, reason: 'Too many holdings for a period this long.' };
  }
  const audit = untrusted(events, { currency, splitHistory, anchor, from });
  const withheld = unscopedAction
    ? [...new Set(events.map(event => event.symbol))].sort().map(symbol => ({ symbol, reason: 'corporate action' }))
    : audit.withheld;
  if (withheld.length) {
    return {
      status: 'unknown',
      series: dates.map(date => ({ date, value: null })),
      everyRange: true,
      withheld,
      reason: `Withheld: ${withheld.map(w => `${w.symbol} has ${WITHHELD[w.reason]}`).join('; ')}. No value is shown rather than a false jump.`,
    };
  }
  const quantities = new Map(audit.openings);
  const gaps = [];
  const reconstructed = new Set();
  const precision = currencies[currency];
  let at = 0;
  const series = [];
  // Each symbol's prices are gone through once, as the days go by.
  const placeOf = new Map();
  const latest = (symbol, date) => {
    const rows = prices[symbol] ?? [];
    let place = placeOf.get(symbol) ?? -1;
    while (place + 1 < rows.length && rows[place + 1].date <= date) place++;
    placeOf.set(symbol, place);
    return rows[place];
  };
  const uncovered = anchor?.coveredFrom && from < anchor.coveredFrom ? { before: anchor.coveredFrom } : null;
  const cashOn = cash && !only ? cashLine(cash, precision) : null;
  for (const date of dates) {
    while (at < events.length && events[at].date.slice(0, 10) <= date) {
      const e = events[at++];
      const quantity = quantities.get(e.symbol) || 0n;
      const ratio = audit.ratios.get(e);
      quantities.set(e.symbol, ratio ? (quantity * ratio.numerator) / ratio.denominator : quantity + signed(e));
    }
    if (uncovered && date < uncovered.before) {
      // No statement covers this day: the roll-back from the verified positions cannot reach it.
      series.push({ date, value: null, ...(only ? { quantity: null } : {}) });
      continue;
    }
    let sum = 0n,
      known = true;
    for (const [symbol, q] of quantities) {
      if (q === 0n || (only && symbol !== only)) continue;
      const gap = reason => {
        known = false;
        gaps.push({ symbol, date, reason });
      };
      const row = latest(symbol, date);
      if (!row || (!steady.has(symbol) && Date.parse(date) - Date.parse(row.date) > 7 * DAY)) {
        gap(!row ? 'missing price' : 'price older than seven days');
        continue;
      }
      if (audit.shifted.some(split => split.symbol === symbol && split.from <= date && date < split.to)) {
        gap('source and provider split dates differ');
        continue;
      }
      const history = splitHistory[symbol];
      if (!steady.has(symbol) && (!splitCoverage(history, row.date) || date > history.asOf)) {
        gap('missing split coverage');
        continue;
      }
      if (!steady.has(symbol) && history.splits.some(split => row.date < split.date && split.date <= date)) {
        gap('no close since split');
        continue;
      }
      try {
        const raw = steady.has(symbol)
          ? { numerator: minor(row.close, 12), denominator: 10n ** 12n }
          : rawClose(row.close, row.date, history);
        if (!raw) {
          gap('invalid price or split data');
          continue;
        }
        const product = q * raw.numerator * 10n ** BigInt(precision),
          divisor = 10n ** 12n * raw.denominator;
        sum += (product + divisor / 2n) / divisor;
        reconstructed.add(symbol);
      } catch {
        gap('invalid price or split data');
      }
    }
    const held = only ? (quantities.get(only) || 0n) > 0n : quantities.size > 0;
    let value = known && held ? sum : null;
    if (cashOn) {
      // With cash, the account's whole value is drawn, so a day with known cash and nothing held is a real figure.
      const balance = cashOn(date);
      if (balance === null) {
        gaps.push({ symbol: 'cash', date, reason: 'cash not known on this day' });
        value = null;
      } else if (known) {
        value = (value ?? 0n) + balance;
      }
    }
    series.push({
      date,
      value: value === null ? null : toAmount(value, precision),
      ...(only ? { quantity: held ? toAmount(quantities.get(only), 12).replace(/\.?0+$/, '') : null } : {}),
    });
  }
  return {
    status: 'partial',
    series,
    splitAdjusted: audit.splitAdjusted.filter(symbol => reconstructed.has(symbol)),
    gaps,
    ...(anchor ? { anchored: { date: anchor.date, coveredFrom: anchor.coveredFrom ?? null } } : {}),
    ...(uncovered ? { uncovered } : {}),
    ...(cashOn ? { cash: cash.mode } : {}),
    reason: cashOn
      ? cash.mode === 'balance'
        ? 'Derived from the verified current positions rolled back through saved activity, valued with saved prices, plus the cash balance your statements report after each movement. Unreported corporate actions stay out.'
        : cash.mode === 'anchor'
          ? 'Derived from the verified current positions and cash balance rolled back through the provider’s complete activity history, valued with saved prices. Unreported corporate actions stay out.'
          : 'Derived from the verified current positions rolled back through saved activity, valued with saved prices, plus cash as the running sum of every saved movement (so it assumes the statements start where the account did). Unreported corporate actions stay out.'
      : anchor
        ? 'Derived from the verified current positions rolled back through saved activity and valued with saved prices. Excludes cash and unreported corporate actions.'
        : 'Derived from known imported lots only, assuming no unreported opening positions. Excludes cash, earlier holdings and unreported corporate actions.',
  };
}

/**
 * A day's cash from the statement's movements: `balance` mode takes the last reported balance on or before it (eToro);
 * `running-sum` sums every signed movement so far (Revolut).
 */
function cashLine(cash, precision) {
  const rows = [...cash.activities]
    .filter(a => typeof a.amount === 'string' && /^-?\d+(\.\d+)?$/.test(a.amount))
    .sort((a, b) => a.date.localeCompare(b.date));
  // A saved figure finer than the currency is not a cash movement this can add up: the line is unknown, never a throw
  // that would take every other account's history down with it.
  const exact = text => typeof text !== 'string' || !text.includes('.') || text.split('.')[1].length <= precision;
  if (!exact(cash.balance) || rows.some(a => !exact(a.amount) || !exact(a.balance))) return () => null;
  if (cash.mode === 'anchor') {
    // The provider's cash balance on the anchor day, rolled back: a day's cash is that balance minus every movement
    // dated after the day up to the anchor. Days after the anchor are not drawn by the caller.
    const anchorCash = minor(cash.balance, precision);
    const movements = rows.map(a => ({ date: day(a.date), amount: minor(a.amount, precision) }));
    return date => {
      if (date > cash.date) return null;
      let sum = 0n;
      for (const m of movements) if (m.date > date && m.date <= cash.date) sum += m.amount;
      return anchorCash - sum;
    };
  }
  if (!rows.length) return () => null;
  const points = [];
  let running = 0n;
  for (const row of rows) {
    const date = day(row.date);
    if (cash.mode === 'balance') {
      if (typeof row.balance === 'string' && /^-?\d+(\.\d+)?$/.test(row.balance)) {
        running = minor(row.balance, precision);
      } else if (minor(row.amount, precision) !== 0n) {
        return () => null;
      } else {
        continue; // a movement without cash (a share transfer, a crypto-to-crypto trade) needs no balance
      }
    } else {
      running += minor(row.amount, precision);
    }
    if (points.length && points.at(-1).date === date) points.at(-1).balance = running;
    else points.push({ date, balance: running });
  }
  return date => {
    if (date < points[0].date) return cash.mode === 'balance' ? null : 0n;
    let last = points[0].balance;
    for (const point of points) {
      if (point.date > date) break;
      last = point.balance;
    }
    return last;
  };
}

/**
 * What cash movements can prove: `balance` when each reports the balance after it, `running-sum` when the complete
 * period starts with the first movement, else null (positions only).
 */
export function cashEvidence(details, currency, anchor) {
  if (!anchor) return null;
  const all = (details?.activities || []).filter(a => typeof a.amount === 'string');
  const activities = all.filter(a => a.currency === currency);
  if (!activities.length) return null;
  const moves = a => /^-?0+(\.0+)?$/.test(a.amount) === false;
  const balanced = activities.every(a => typeof a.balance === 'string' || !moves(a));
  if (!details.derived && all.some(a => a.currency !== currency && moves(a))) return null; // cash in another currency: unknown
  if (balanced && activities.some(a => typeof a.balance === 'string')) return { mode: 'balance', activities };
  if (details.derived) {
    const first = activities.map(a => day(a.date)).sort()[0];
    if (anchor.coveredFrom && anchor.coveredFrom <= first) return { mode: 'running-sum', activities };
    return null;
  }
  // A synced broker: the cash balance it reported on the anchor day, rolled back through a declared complete window.
  const balance = (details.balances || [])
    .filter(row => row.date <= anchor.date)
    .sort((a, b) => b.date.localeCompare(a.date))
    .flatMap(row =>
      row.accounts
        .filter(a => a.currency === currency && typeof a.cash === 'string')
        .map(a => ({ date: row.date, cash: a.cash })),
    )[0];
  if (!balance || balance.date < addDays(anchor.date, -1)) return null;
  return { mode: 'anchor', activities, balance: balance.cash, date: balance.date };
}

/**
 * The anchor for a reconstruction: verified current positions per symbol and the first day of complete activity.
 * Null when positions aren't current or complete activity has a gap before their date (the roll-back would be wrong).
 */
export function anchorFor(details, currency) {
  if (!details || details.archived || !Array.isArray(details.positions) || !details.fetchedAt) return null;
  const date = day(details.fetchedAt);
  const coverage = completeCashPeriod(details);
  if (!coverage || coverage.to < addDays(date, -1)) return null;
  const totals = new Map();
  const unsupported = new Set();
  for (const position of details.positions) {
    if (!position.symbol) continue;
    const supported =
      position.direction !== 'Short' &&
      !position.copyId &&
      position.currency === currency &&
      QUANTITY.test(position.quantity || '');
    if (!supported) unsupported.add(position.symbol);
    else totals.set(position.symbol, (totals.get(position.symbol) || 0n) + minor(position.quantity, 12));
  }
  return {
    date,
    coveredFrom: coverage.from,
    quantities: Object.fromEntries([...totals].map(([symbol, quantity]) => [symbol, toAmount(quantity, 12)])),
    unsupported: [...unsupported].sort(),
  };
}
export function createDerivedHistory(store) {
  /**
   * The rebuild inputs for one account from its saved details: prices, split history and the anchor. `typedIn`: the
   * account's own records with unit prices typed by hand; in an account kept by hand they price their funds, held from
   * one to the next, in place of any shared history.
   */
  function inputs(a, details, from, to, typedIn = []) {
    const symbols = [...new Set(details.activities.map(x => x.symbol).filter(Boolean))];
    const handKept = a.source?.providerId === 'manual';
    const typedBy = Map.groupBy(handKept ? typedIn : [], x => x.symbol);
    const typed = new Map(
      handKept
        ? symbols.flatMap(symbol => {
            const rows = typedCloses(typedBy.get(symbol), symbol, a.currency, to);
            return rows.length ? [[symbol, rows]] : [];
          })
        : [],
    );
    const prices = Object.fromEntries(
      symbols.map(symbol => {
        if (typed.has(symbol)) return [symbol, typed.get(symbol)];
        const s = store.prices.get(symbol, a.currency);
        return [symbol, s?.listing ? store.prices.range(s.listing, addDays(from, -7), to) : []];
      }),
    );
    const anchor = anchorFor(details, a.currency);
    return {
      prices,
      symbols,
      options: {
        from,
        to,
        currency: a.currency,
        anchor,
        cash: cashEvidence(details, a.currency, anchor),
        steady: new Set(typed.keys()),
        splitHistory: Object.fromEntries(
          symbols.map(symbol => {
            const listing = typed.has(symbol) ? null : store.prices.get(symbol, a.currency)?.listing;
            return [symbol, listing ? store.prices.splitHistory(listing) : null];
          }),
        ),
      },
    };
  }
  /**
   * What every period could show of one fund kept by hand, judged on all its saved prices, not the period asked for.
   * No price ever and no market listing: no period draws anything (`everyRange`). A single price, dated today: every
   * period ends on that one value (`oneDay`). Anything else, or an account not kept by hand, says nothing.
   */
  function priceReach(a, activities, symbol) {
    if (a.source?.providerId !== 'manual') return {};
    const typed = typedCloses(activities, symbol, a.currency, localDate());
    if (!typed.length) return store.prices.get(symbol, a.currency)?.listing ? {} : { everyRange: true };
    return typed.length === 1 && typed[0].date === localDate() ? { oneDay: true } : {};
  }
  return {
    /**
     * Estimated daily totals for a statement account (positions plus cash), for days without a saved balance. Null
     * without statement history or cash evidence (hand-kept holdings aside); gap days are null.
     */
    estimate(a, details, { from, to: end }) {
      if (!Array.isArray(details?.activities)) return null;
      // Days after today have no value yet: a held price would draw a flat line into the future.
      const to = end > localDate() ? localDate() : end;
      if (to < from) return null;
      const composed = { ...details, activities: details.activities.filter(x => !x.unitPrice) };
      if (!composed.activities.length) return null;
      const { prices, options } = inputs(a, composed, from, to, details.activities);
      // Holdings kept by hand hold no cash (their value is what's held): a buy typed in is not money leaving a
      // balance, so summing the entries as cash would cancel the holdings out.
      const handKept = a.source?.providerId === 'manual';
      if (handKept) options.cash = null;
      else if (!options.cash) return null;
      const result = rebuildKnownLots(composed.activities, prices, options);
      if (result.status !== 'partial') return null;
      // Entries typed in are the record itself: valued at saved prices, their days are figures, not a rebuild.
      return {
        points: result.series,
        cash: result.cash ?? null,
        anchored: result.anchored ?? null,
        ...(handKept ? { exact: true } : {}),
      };
    },
    get({ accountId, from, to, symbol = null }) {
      if (symbol !== null && (typeof symbol !== 'string' || !symbol || symbol.length > 64)) {
        throw fail('Choose a holding symbol.');
      }
      if (!dateValid(from) || !dateValid(to) || from > to || Date.parse(to) - Date.parse(from) > 5 * 366 * DAY) {
        throw fail('Choose a period up to five years.');
      }
      const a = store.accounts().accounts.find(a => a.id === accountId);
      if (!a) throw fail('Account not found.', 404);
      if (!a.source?.connectionId) {
        return { status: 'unknown', series: [], everyRange: true, reason: 'This account has no statement source.' };
      }
      const connection = store.sources.get(a.source.connectionId);
      const saved = store.sources.details(a.source?.connectionId);
      if (!saved?.derived || !connection?.archiveId) {
        return {
          status: 'unknown',
          series: [],
          everyRange: true,
          reason: 'This source has no statement-derived lot history.',
        };
      }
      const composed = store.history.compose(connection.archiveId, saved);
      // Unit prices entered by hand are prices, not trades or corporate actions.
      const details = { ...composed, activities: composed.activities.filter(x => !x.unitPrice) };
      const { prices, symbols, options } = inputs(a, details, from, to, composed.activities);
      return {
        // The Known imported positions view stays positions-only; cash joins in the account series (analytics).
        ...rebuildKnownLots(details.activities, prices, { ...options, cash: null, symbol }),
        ...(symbol ? priceReach(a, composed.activities, symbol) : {}),
        currency: a.currency,
        listings: symbols.map(symbol => ({
          symbol,
          listing: options.steady.has(symbol) ? null : store.prices.get(symbol, a.currency)?.listing || null,
        })),
      };
    },
  };
}
