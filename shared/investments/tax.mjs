// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Country-independent tax-year figures from saved lots and signed income evidence.
import { convertMinor } from '../core/currency.mjs';
import { currencies, dateValid, minor, plainAmount } from '../core/domain.mjs';
import { addDays, DAY, localDate } from '../core/period.mjs';
import { dividendTax } from './dividends.mjs';
import { logoIdentity } from './instruments.mjs';
import { limitAmount, limitYear } from './limits.mjs';
import { buildLots, reinvestmentPairs } from './lots.mjs';

const FIELDS = [
  'gains',
  'losses',
  'net',
  'dividends',
  'interest',
  'income',
  'withheld',
  'fees',
  'shortGains',
  'shortLosses',
  'longGains',
  'longLosses',
];
const CAPITAL = ['gains', 'losses', 'net', 'shortGains', 'shortLosses', 'longGains', 'longLosses'];
const INCOME = new Set(['Dividend', 'Interest', 'Tax', 'Fee']);
/** Said wherever a hand-kept account's figures appear: they are what was entered, which nothing can check. */
export const ENTERED =
  'Kept by hand: figures come from the buys, sales and payments entered, which cannot be checked as complete.';
const accumulator = () => ({ values: Object.fromEntries(FIELDS.map(field => [field, 0n])), missing: new Set() });
const finish = (summary, currency) => ({
  ...Object.fromEntries(
    FIELDS.map(field => [field, summary.missing.has(field) ? null : limitAmount(summary.values[field], currency)]),
  ),
  known: Object.fromEntries(FIELDS.map(field => [field, limitAmount(summary.values[field], currency)])),
});
const money = (amount, currency) => {
  if (typeof amount !== 'string' || !Object.hasOwn(currencies, currency)) throw Error('Unknown amount or currency.');
  return minor(amount, currencies[currency]);
};
// account.share (a percentage) as an exact fraction of FULL; no share means the whole account.
const FULL = 100_000_000n;
const shareUnits = account =>
  account.share === undefined ? FULL : BigInt(Math.round(Number(account.share) * 1_000_000));
/** Your part of an exact minor-unit amount, rounded half away from zero. */
const ownPart = (value, units) => {
  const scaled = value * units;
  return scaled >= 0n ? (scaled + FULL / 2n) / FULL : -((-scaled + FULL / 2n) / FULL);
};
const isIncome = activity => INCOME.has(activity.kind) || activity.corporateAction?.type === 'dividendInKind';
const isRelevant = activity =>
  isIncome(activity) || ['TradeOpen', 'TradeClose', 'Adjustment', 'Split', 'CorporateAction'].includes(activity.kind);

/** Whether the days `from` to `to` all fall inside the given known ranges (joined where they touch). */
export function rangesCover(ranges, from, to) {
  let reached = from;
  for (const range of [...ranges].filter(r => r?.from && r?.to).sort((a, b) => a.from.localeCompare(b.from))) {
    if (range.from > reached) break;
    if (range.to >= reached) {
      if (range.to >= to) return true;
      reached = addDays(range.to, 1);
    }
  }
  return false;
}

/** A quantity as a plain decimal of at most 12 places, or null when it has none (exponent notation is spelt out). */
const plainQuantity = value => {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  const text = /e/i.test(String(value)) ? n.toFixed(12).replace(/\.?0+$/, '') : String(value);
  try {
    return minor(text, 12) > 0n ? text : null;
  } catch {
    return null;
  }
};
/** What a closed position held, as its source states it: 'asset', 'cfd', or null when no source says. */
const holdingOf = trade =>
  trade.direction === 'Short' || (trade.leverage != null && Number(trade.leverage) !== 1)
    ? 'cfd'
    : (trade.holding ?? null);

/**
 * One record per closure: the same position read from the API and from a statement (position, close day, units) is
 * merged before anything is counted, so the order the copies come in never changes the result, and a poorer copy never
 * hides a usable one. A CFD stated by any copy stays a CFD; amounts that disagree between copies are named.
 */
function closures(trades) {
  const groups = new Map();
  for (const trade of trades) {
    const day = String(trade.closedAt ?? '').slice(0, 10);
    const units = plainQuantity(trade.quantity);
    const key =
      trade.positionId && dateValid(day) && units ? JSON.stringify([String(trade.positionId), day, units]) : Symbol();
    groups.set(key, [...(groups.get(key) ?? []), trade]);
  }
  return [...groups.values()].map(copies => {
    const holdings = copies.map(holdingOf);
    const holding = holdings.includes('cfd') ? 'cfd' : holdings.includes('asset') ? 'asset' : null;
    // The fullest copy first: a stated holding, then a symbol.
    const [best] = [...copies].sort(
      (a, b) =>
        Number(Boolean(b.holding)) - Number(Boolean(a.holding)) ||
        Number(Boolean(b.symbol)) - Number(Boolean(a.symbol)),
    );
    const merged = { ...best, holding };
    for (const field of ['symbol', 'name', 'openedAt', 'currency', 'invested', 'pnl']) {
      if (merged[field] == null) merged[field] = copies.find(c => c[field] != null)?.[field];
    }
    // Amounts compared by value, so 20 and 20.00 agree.
    const value = (field, v) => {
      if (field === 'currency') return v;
      try {
        return String(minor(String(v), 12));
      } catch {
        return String(v);
      }
    };
    const disagree = ['invested', 'pnl', 'currency'].some(
      field => new Set(copies.filter(c => c[field] != null).map(c => value(field, c[field]))).size > 1,
    );
    return { ...merged, disagree };
  });
}

/**
 * A broker’s own closed positions as holdings, at the cost and gain it reports. Only assets held outright, in the
 * account’s currency, count; the rest are named and left out.
 */
function brokerHoldings(trades, currency, unknown, inPeriod) {
  const holdings = new Map();
  for (const trade of closures(trades)) {
    const symbol = trade.symbol || trade.name || (trade.instrumentId ? `#${trade.instrumentId}` : null);
    const closed = String(trade.closedAt ?? '').slice(0, 10);
    // Positions closed outside the period have nothing to say about it; one with no readable close might be in it.
    if (dateValid(closed) && !inPeriod(closed)) continue;
    const skip = reason => unknown(CAPITAL, reason, { symbol, date: trade.closedAt });
    if (trade.disagree) {
      skip('The API and a statement report different amounts for this closed position, so it is not in the totals.');
      continue;
    }
    if (trade.currency !== currency) {
      skip(`A closed position in ${trade.currency} in an account kept in ${currency} is not in the totals.`);
      continue;
    }
    if (trade.holding === 'cfd') {
      skip(
        'A CFD (leveraged, short, or stated as one) is taxed differently from country to country, so it is not in the totals.',
      );
      continue;
    }
    if (trade.holding !== 'asset') {
      skip(
        'No source says whether this position held the asset itself or a CFD (eToro runs some unleveraged positions as CFDs). Import the account statement that covers it.',
      );
      continue;
    }
    const opened = String(trade.openedAt ?? '').slice(0, 10);
    const quantity = plainQuantity(trade.quantity);
    if (!dateValid(opened) || !dateValid(closed) || !quantity) {
      skip('A closed position has no readable open date, close date or units.');
      continue;
    }
    let proceeds;
    try {
      proceeds = limitAmount(money(trade.invested, currency) + money(trade.pnl, currency), currency);
    } catch {
      skip('A closed position has no reported cost or gain.');
      continue;
    }
    const holding = holdings.get(symbol) ?? { symbol, status: 'complete', corporateActions: [], disposals: [] };
    holding.disposals.push({
      date: trade.closedAt,
      quantity,
      proceeds,
      lots: [
        {
          date: trade.openedAt,
          quantity,
          costBasis: trade.invested,
          holdingPeriodDays: Math.round((Date.parse(closed) - Date.parse(opened)) / DAY),
        },
      ],
    });
    holdings.set(symbol, holding);
  }
  return [...holdings.values()];
}

export function taxReport(
  entries,
  { year, yearStart = '01-01', holdingDays = 365, currency = 'EUR', ratesOn = () => null, now = localDate() } = {},
) {
  const years = [
    ...new Set(
      entries.flatMap(({ activities, brokerTrades }) =>
        [
          ...activities
            .filter(activity => isRelevant(activity) && !activity.pending && !activity.unitPrice)
            .map(activity => activity.date?.slice(0, 10)),
          ...(brokerTrades?.trades ?? []).map(trade => String(trade.closedAt).slice(0, 10)),
        ].flatMap(date =>
          dateValid(date) && date <= now ? [Number(limitYear(yearStart, date).yearFrom.slice(0, 4))] : [],
        ),
      ),
    ),
  ].sort((left, right) => right - left);
  const chosen = year ?? years[0] ?? Number(limitYear(yearStart, now).yearFrom.slice(0, 4));
  const { yearFrom, yearTo } = limitYear(yearStart, `${chosen}-${yearStart}`);
  const through = yearTo < now ? yearTo : now;
  const during = date => date >= yearFrom && date <= through;
  const total = accumulator();
  const disposals = [];
  const income = [];
  const unknowns = [];
  const accounts = entries.map(
    ({ account, activities, holdings, coverage, positions = [], trades = [], brokerTrades = null }) => {
      const native = accumulator();
      const reporting = accumulator();
      // The broker's own pairing of buys and sales, where it reports closed positions instead of its trades.
      const method = brokerTrades ? 'broker' : (account.costBasisMethod ?? 'fifo');
      // A tax report counts only your share of a jointly owned account.
      const units = shareUnits(account);
      const own = value => ownPart(value, units);
      const unknown = (fields, reason, row = {}, nativeMissing = true) => {
        for (const field of fields) {
          if (nativeMissing) native.missing.add(field);
          reporting.missing.add(field);
        }
        unknowns.push({
          accountId: account.id,
          account: account.name,
          symbol: row.symbol ?? null,
          date: row.date?.slice(0, 10) ?? null,
          fields,
          reason,
        });
      };
      const converted = (amount, from, to, date) => {
        money(amount, from);
        return convertMinor(amount, from, to, from === to ? null : ratesOn(date));
      };
      const addGain = (summary, gain, period) => {
        summary.values.net += gain;
        const field = gain >= 0n ? 'gains' : 'losses';
        const absolute = gain < 0n ? -gain : gain;
        summary.values[field] += absolute;
        if (period === 'short' || period === 'long') {
          summary.values[`${period}${gain >= 0n ? 'Gains' : 'Losses'}`] += absolute;
        }
      };
      // A plain cash account has no capital gains to be unknown; only its income can be missing.
      const holdsSecurities =
        ['Investments', 'Crypto'].includes(account.kind) ||
        positions.length > 0 ||
        activities.some(activity => ['TradeOpen', 'TradeClose'].includes(activity.kind));
      const knownFrom = [yearFrom, String(coverage?.activityFrom ?? '').slice(0, 10)].sort()[1];
      const knownTo = [through, String(coverage?.activityTo ?? '').slice(0, 10)].sort()[0];
      // Kept by hand: no source vouches that every buy and sale was entered, so its figures are what was entered, labelled
      // as such wherever they show, rather than unknown.
      const entered = account.source?.providerId === 'manual';
      if (
        !entered &&
        (!coverage?.activityFrom ||
          coverage.activityFrom > yearFrom ||
          !coverage?.activityTo ||
          coverage.activityTo < through)
      ) {
        unknown(
          holdsSecurities && !brokerTrades ? FIELDS : FIELDS.filter(field => !CAPITAL.includes(field)),
          // What the source vouches for within this period, when any (a statement often ends days before today).
          coverage?.activityFrom && coverage?.activityTo && knownFrom <= knownTo
            ? `Activity is known to be complete only from ${knownFrom} to ${knownTo} in this period.`
            : 'Saved activity does not cover the whole reporting period.',
        );
      }
      const events = activities.filter(
        activity =>
          !activity.pending && !activity.unitPrice && (!activity.date || activity.date.slice(0, 10) <= through),
      );
      if (brokerTrades && !rangesCover(brokerTrades.covered, yearFrom, through)) {
        const known = brokerTrades.covered.filter(r => r.to >= yearFrom && r.from <= through);
        unknown(
          CAPITAL,
          known.length
            ? `Closed positions are known to be complete only for ${known.map(r => `${r.from} to ${r.to}`).join(', ')} in this period.`
            : 'Closed positions are not known to be complete for this period. Import account statements that cover it.',
        );
      }
      const ledger = [
        ...(brokerTrades
          ? brokerHoldings(brokerTrades.trades, account.currency, unknown, during)
          : (holdings ??
            buildLots(events, {
              currency: account.currency,
              method,
              evidence: activities.filter(activity => !activity.pending),
            }))),
      ];
      // Open positions are not sales; with the broker's pairing they need no lots of their own.
      for (const symbol of new Set((brokerTrades ? [] : positions).map(position => position.symbol).filter(Boolean))) {
        if (!ledger.some(holding => holding.symbol === symbol)) {
          ledger.push({ symbol, status: 'unknown', reason: 'No saved trade quantities for this holding.' });
        }
      }
      // Every saved record of a symbol, for its picture only: closed trades may be the only ones to state a class.
      const named = Map.groupBy([...activities, ...positions, ...trades], row => row.symbol);
      for (const holding of ledger) {
        if (holding.status !== 'complete') {
          unknown(CAPITAL, holding.reason, holding);
          continue;
        }
        // Cash a merger paid with new shares: whether and how it is taxed depends on the country, so it is named, not
        // counted.
        for (const action of holding.corporateActions ?? []) {
          if (action.type !== 'exchange' || action.cash == null || !during(String(action.date).slice(0, 10))) continue;
          let paid = `${action.cash} ${account.currency}`;
          try {
            const mine = own(money(action.cash, account.currency));
            paid = `${limitAmount(mine, account.currency)} ${account.currency}`;
            // In the report's currency too, when that day's rate is known.
            if (currency !== account.currency) {
              try {
                const value = converted(
                  limitAmount(mine, account.currency),
                  account.currency,
                  currency,
                  String(action.date).slice(0, 10),
                );
                paid += ` (${limitAmount(value, currency)} ${currency})`;
              } catch {
                // no dated rate: the account's currency alone
              }
            }
          } catch {
            // the amount as saved
          }
          unknown(
            CAPITAL,
            `A merger paid ${paid} in cash alongside new shares: whether and how it is taxed depends on your country, so it is not in the totals.`,
            { symbol: holding.symbol, date: action.date },
            true,
          );
        }
        const sold = holding.disposals.filter(row => during(row.date.slice(0, 10)));
        const logo = sold.length ? logoIdentity(holding.symbol, named.get(holding.symbol) ?? [], account.kind) : null;
        for (const disposal of sold) {
          // An option exercised or assigned: some countries move its premium to the shares, others count it alone. Its
          // row is listed but left out of the totals, which say they are incomplete rather than pick one country's rule.
          const optionCounted = !['exercise', 'assignment'].includes(disposal.optionEvent);
          // Shares that came through a merger which also paid cash: how their cost splits between the cash and the
          // shares depends on the country, so their part of the sale is listed but not counted (lot by lot).
          if (disposal.basisPending) {
            unknown(
              CAPITAL,
              'Shares from a merger that also paid cash: how their cost splits between the cash and the new shares depends on your country, so the marked shares in this sale are not in the totals.',
              { symbol: holding.symbol, date: disposal.date },
              true,
            );
          }
          if (!optionCounted) {
            unknown(
              CAPITAL,
              'An option was exercised or assigned: where its premium belongs depends on your country, so it is not in the totals.',
              { symbol: holding.symbol, date: disposal.date },
              true,
            );
          }
          let proceedsLeft = money(disposal.proceeds, account.currency);
          let quantityLeft = minor(disposal.quantity, 12);
          for (const lot of disposal.lots) {
            const quantity = minor(lot.quantity, 12);
            // A short sale's lots each brought in their own amount; a sale's units all went at one price.
            const lotProceeds =
              lot.proceeds != null ? money(lot.proceeds, account.currency) : (proceedsLeft * quantity) / quantityLeft;
            proceedsLeft -= lotProceeds;
            quantityLeft -= quantity;
            const counted = optionCounted && !lot.basisPending;
            const proceeds = own(lotProceeds);
            const basis = own(money(lot.costBasis, account.currency));
            const gain = proceeds - basis;
            // Countries treat a short sale differently, so it is never sorted as short- or long-term: it stays a short
            // sale, in the totals but outside either holding period.
            const period = disposal.short
              ? 'shortSale'
              : holdingDays === null
                ? null
                : lot.holdingPeriodDays < holdingDays
                  ? 'short'
                  : 'long';
            const row = {
              accountId: account.id,
              account: account.name,
              currency: account.currency,
              symbol: holding.symbol,
              ...(logo ? { logo } : {}),
              method,
              date: disposal.date.slice(0, 10),
              acquired: lot.date.slice(0, 10),
              quantity: plainAmount(own(quantity), 12),
              holdingPeriodDays: lot.holdingPeriodDays,
              period,
              costBasis: limitAmount(basis, account.currency),
              proceeds: limitAmount(proceeds, account.currency),
              realisedGain: limitAmount(gain, account.currency),
              reporting: { costBasis: null, proceeds: null, realisedGain: null },
              ...(disposal.short ? { short: true } : {}),
              // How an option closed, for countries that move an exercised option's cost to the shares.
              ...(disposal.optionEvent ? { optionEvent: disposal.optionEvent } : {}),
              ...(lot.basisPending ? { basisPending: true } : {}),
            };
            if (counted) addGain(native, gain, period);
            try {
              // A short sale brings its proceeds in when it is opened and pays its cost when bought back.
              const reportBasis = converted(
                row.costBasis,
                account.currency,
                currency,
                disposal.short ? row.date : row.acquired,
              );
              const reportProceeds = converted(
                row.proceeds,
                account.currency,
                currency,
                disposal.short ? row.acquired : row.date,
              );
              row.reporting = {
                costBasis: limitAmount(reportBasis, currency),
                proceeds: limitAmount(reportProceeds, currency),
                realisedGain: limitAmount(reportProceeds - reportBasis, currency),
              };
              if (counted) addGain(reporting, reportProceeds - reportBasis, period);
            } catch {
              unknown(CAPITAL, 'A dated exchange rate for the acquisition or disposal is unavailable.', row, false);
            }
            disposals.push(row);
          }
        }
      }
      const pairOf = reinvestmentPairs(events);
      // `cost`: 'charge' for a tax or fee activity, saved negative, so a refund (saved positive) lowers the total;
      // 'absolute' for a trade's fee field, saved as a plain amount.
      const addIncome = (activity, kind, amount, cost = null) => {
        const date = activity.date?.slice(0, 10);
        const fields = kind === 'dividends' || kind === 'interest' ? [kind, 'income'] : [kind];
        const row = {
          accountId: account.id,
          account: account.name,
          symbol: activity.symbol ?? null,
          date,
          kind,
          description: activity.description ?? '',
          currency: activity.currency,
          amount: null,
          nativeAmount: null,
          reportingAmount: null,
        };
        try {
          const parsed = money(amount, activity.currency);
          const value = cost === 'charge' ? -parsed : cost === 'absolute' && parsed < 0n ? -parsed : parsed;
          row.amount = limitAmount(own(value), activity.currency);
        } catch {
          unknown(fields, 'The saved amount or currency is unknown.', activity);
          income.push(row);
          return;
        }
        for (const [summary, target, key] of [
          [native, account.currency, 'nativeAmount'],
          [reporting, currency, 'reportingAmount'],
        ]) {
          try {
            const value = converted(row.amount, activity.currency, target, date);
            for (const field of fields) summary.values[field] += value;
            row[key] = limitAmount(value, target);
          } catch {
            for (const field of fields) summary.missing.add(field);
            unknowns.push({
              accountId: account.id,
              account: account.name,
              symbol: row.symbol,
              date,
              fields,
              reason: `A dated exchange rate from ${activity.currency} to ${target} is unavailable.`,
            });
          }
        }
        income.push(row);
      };
      const isDividendTax = dividendTax(events);
      for (const activity of events) {
        const date = activity.date?.slice(0, 10);
        if (!dateValid(date)) {
          if (isRelevant(activity)) unknown(FIELDS, 'An activity has an unknown date.', activity);
          continue;
        }
        if (!during(date)) continue;
        if (isIncome(activity)) {
          if (activity.kind === 'Tax' && !/interest/i.test(activity.description ?? '') && !isDividendTax(activity)) {
            unknown(['withheld'], 'The purpose of a saved tax payment is not identified.', activity);
          } else {
            addIncome(
              activity,
              activity.kind === 'Tax'
                ? 'withheld'
                : activity.kind === 'Fee'
                  ? 'fees'
                  : activity.kind === 'Interest'
                    ? 'interest'
                    : 'dividends',
              activity.amount,
              activity.kind === 'Tax' || activity.kind === 'Fee' ? 'charge' : null,
            );
          }
        }
        const paired = activity.kind === 'Dividend' && activity.quantity && pairOf(activity).buy;
        if (activity.fees !== undefined && activity.kind !== 'Fee' && !paired) {
          addIncome(activity, 'fees', activity.fees, 'absolute');
        }
        const cash = activity.corporateAction?.cashInLieu;
        if (cash?.fees !== undefined) addIncome(activity, 'fees', cash.fees, 'absolute');
      }
      for (const field of FIELDS) {
        total.values[field] += reporting.values[field];
        if (reporting.missing.has(field)) total.missing.add(field);
      }
      return {
        accountId: account.id,
        name: account.name,
        currency: account.currency,
        method,
        share: units === FULL ? null : Number(units) / 1_000_000,
        entered,
        // Something in this year to count: a hand-kept account with nothing in it isn't named beside the totals.
        active: activities.some(
          activity =>
            isRelevant(activity) &&
            !activity.pending &&
            !activity.unitPrice &&
            during(String(activity.date ?? '').slice(0, 10)),
        ),
        summary: finish(native, account.currency),
        reporting: finish(reporting, currency),
      };
    },
  );
  return {
    year: chosen,
    years,
    yearStart,
    holdingDays,
    yearFrom,
    yearTo,
    currency,
    accounts,
    total: finish(total, currency),
    disposals,
    income,
    unknowns,
    // Sales paired by a broker take its reported net profit as the gain: said beside them, as it can't be checked here.
    brokerNet: disposals.some(row => row.method === 'broker'),
    // Accounts kept by hand whose entered figures are in the totals: named beside them.
    entered: accounts.filter(account => account.entered && account.active).map(account => account.name),
  };
}
