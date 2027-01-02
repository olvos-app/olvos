// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Spending insights: recurring payments found from past rhythm, and categories against usual. Only Expense
// transactions count: transfers and money moved to investments never do.
import { counts } from '../../shared/accounts/accountstatus.mjs';
import { placeValid } from '../../shared/cashflow/place.mjs';
import { reportMinor } from '../../shared/core/currency.mjs';
import { currencies, ownedTransactions, reportParts, spendingParts } from '../../shared/core/domain.mjs';
import { addDays, addMonthsClamped, daysBetween, localDate } from '../../shared/core/period.mjs';
import { median } from '../../shared/core/stats.mjs';
import { titleCase } from '../../shared/core/text.mjs';
import { groupByMerchant } from './merchants.mjs';

// How often, in days: the typical gap between payments, and how far one gap may stray from it.
// Month-based ones repeat on the same day of the month (`months`).
export const CADENCES = [
  { id: 'weekly', days: 7, slack: 2, min: 4 },
  { id: 'monthly', days: 30.44, slack: 5, min: 3, months: 1 },
  { id: 'quarterly', days: 91.3, slack: 10, min: 3, months: 3 },
  { id: 'yearly', days: 365.25, slack: 20, min: 2, months: 12 },
];
// A payment within 35% of a bill's latest amount continues it (prices rise, exchange rates move).
export const AMOUNT_TOLERANCE = 0.35;
const MAX_BILLS = 500;

/**
 * Payments of one merchant split into bills (one merchant can bill several things): in date order, each
 * payment joins the bill whose latest amount is closest, if near enough, so a price rise stays one bill.
 */
function bills(items) {
  const groups = [];
  for (const t of [...items].sort((a, b) => a.date.localeCompare(b.date))) {
    const amount = Number(t.amount);
    let near = null;
    let closest = Infinity;
    for (const group of groups) {
      const last = Number(group.at(-1).amount);
      const gap = Math.abs(amount - last) / last;
      if (gap <= AMOUNT_TOLERANCE && gap < closest) [near, closest] = [group, gap];
    }
    if (near) near.push(t);
    // Nobody is billed this many things by one merchant: what comes after is no bill.
    else if (groups.length < MAX_BILLS) groups.push([t]);
  }
  return groups;
}

/** The cadence these dates follow, or null when the gaps are irregular. */
export function cadenceOf(dates) {
  const unique = [...new Set(dates)].sort();
  if (unique.length < 2) return null;
  const gaps = unique.slice(1).map((d, i) => daysBetween(unique[i], d));
  const typical = median(gaps);
  const cadence = CADENCES.find(c => Math.abs(typical - c.days) <= c.slack);
  if (!cadence || unique.length < cadence.min) return null;
  // Most gaps must fit (one skipped or doubled payment is allowed in a long history).
  const fitting = gaps.filter(g => Math.abs(g - cadence.days) <= cadence.slack).length;
  if (fitting < Math.max(cadence.min - 1, Math.ceil(gaps.length * 0.75))) return null;
  return { ...cadence, gap: typical };
}

const steady = amounts => {
  const last = amounts.slice(-3);
  return last.length === 3 && Math.max(...last) - Math.min(...last) <= Math.max(...last) * 0.1;
};

/**
 * Recurring payments among `transactions` (all history), with cadence, monthly cost and whether still active. `unrated`:
 * the running ones left out, as nothing converts them to `currency`.
 */
export function recurringPayments(
  transactions,
  accounts,
  { currency = 'EUR', rates = null, today = localDate() } = {},
) {
  const byId = new Map(accounts.map(a => [a.id, a]));
  const spending = ownedTransactions(transactions, accounts).filter(t => t.kind === 'Expense' && byId.has(t.accountId));
  const scale = 10 ** currencies[currency];
  const found = [];
  const unrated = [];
  for (const group of groupByMerchant(spending)) {
    // Bills are per account: the same merchant on two cards is two payments to cancel.
    const perAccount = Map.groupBy(group.items, t => t.accountId);
    for (const [accountId, items] of perAccount) {
      const account = byId.get(accountId);
      for (const bill of bills(items)) {
        const dated = bill.sort((a, b) => a.date.localeCompare(b.date));
        const cadence = cadenceOf(dated.map(t => t.date));
        if (!cadence) continue;
        const last = dated.at(-1);
        // Stays the same as prices change; older history moves it, which `applyEdits` allows for.
        const id = `${accountId}:${group.match}:${dated[0].date}`;
        // Still running: the next payment is due, or at most a week late (banks book some days later). Never on an
        // account that's closed or hidden: nothing more will be paid from it.
        const active = counts(account, today) && daysBetween(last.date, today) <= cadence.days + 7;
        const amounts = dated.map(t => Number(t.amount));
        const previous = [...amounts].reverse().find(a => a !== amounts.at(-1));
        const next = cadence.months
          ? addMonthsClamped(last.date, cadence.months)
          : addDays(last.date, Math.round(cadence.gap));
        let report;
        try {
          report = Number(reportMinor(last.amount, account, { currency, rates })) / scale;
        } catch {
          if (active) unrated.push({ id, ids: dated.map(t => t.id), cadence: cadence.id, last: last.date, next });
          continue;
        }
        const categories = Map.groupBy(dated, t => t.category);
        found.push({
          id,
          name: titleCase(group.match),
          match: group.match,
          accountId,
          ids: dated.map(t => t.id),
          category: [...categories].sort((a, b) => b[1].length - a[1].length)[0][0],
          cadence: cadence.id,
          count: dated.length,
          first: dated[0].date,
          last: last.date,
          next,
          amount: last.amount,
          currency: account.currency,
          // In the reporting currency: this payment, and what it costs per month on average.
          value: report,
          monthly: (report * 30.44) / cadence.days,
          // Seen at least three times, the last three within a tenth of each other: an amount that can be relied on.
          steady: steady(amounts),
          // A price change between the last two different amounts (more than 1%).
          change:
            previous !== undefined && Math.abs(amounts.at(-1) - previous) > previous * 0.01
              ? {
                  from: previous.toFixed(currencies[account.currency]),
                  to: last.amount,
                  percent: ((amounts.at(-1) - previous) / previous) * 100,
                }
              : null,
          active,
          ...(counts(account, today) ? {} : { closed: true }),
        });
      }
    }
  }
  const active = found.filter(r => r.active);
  return {
    currency,
    items: found.sort((a, b) => Number(b.active) - Number(a.active) || b.monthly - a.monthly),
    monthly: active.reduce((s, r) => s + r.monthly, 0),
    yearly: active.reduce((s, r) => s + r.monthly * 12, 0),
    unrated,
  };
}

/** The periods before [from, to] to compare with: whole calendar months stay whole months. */
export function earlierPeriods(from, to, count = 3) {
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  const lastOfMonth = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0));
  const wholeMonths = start.getUTCDate() === 1 && end.getTime() === lastOfMonth.getTime();
  const iso = d => d.toISOString().slice(0, 10);
  if (wholeMonths) {
    const months = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth() + 1;
    return Array.from({ length: count }, (_, i) => {
      const k = (i + 1) * months;
      return {
        from: iso(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() - k, 1))),
        to: iso(new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - k + 1, 0))),
      };
    });
  }
  const length = daysBetween(from, to) + 1;
  return Array.from({ length: count }, (_, i) => ({
    from: addDays(from, -length * (i + 1)),
    to: addDays(to, -length * (i + 1)),
  }));
}

/**
 * Spending per category between two dates without one-offs, refunds taken off. Null when nothing happened, so an
 * empty period isn't a zero. `of(name)` is null for a category with a payment no exchange rate converts: what is known
 * of it is a part, never its total.
 */
function categorySums(transactions, accounts, { currency, rates, purchaseOf = null }) {
  const byId = new Map(accounts.map(a => [a.id, a]));
  const scale = 10 ** currencies[currency];
  const counted = ownedTransactions(transactions, accounts, purchaseOf);
  return (a, b) => {
    const known = new Map();
    const missing = new Set();
    let unconverted = 0;
    let any = false;
    for (const t of counted) {
      if (t.date < a || t.date > b) continue;
      any = true;
      if (t.reviewed === 'oneoff') continue;
      if ((t.kind !== 'Expense' && !t.refundOf) || !byId.has(t.accountId)) continue;
      let parts;
      try {
        parts = reportParts(t, byId.get(t.accountId), { currency, rates });
      } catch {
        unconverted++;
        for (const part of spendingParts(t)) missing.add(part.category);
        continue;
      }
      for (const part of parts) {
        const value = Number(part.value) / scale;
        known.set(part.category, (known.get(part.category) || 0) + (t.refundOf ? -value : value));
      }
    }
    if (!any) return null;
    const names = new Set([...known.keys(), ...missing]);
    const of = name => (missing.has(name) ? null : (known.get(name) ?? 0));
    return { known, missing, unconverted, names, of };
  };
}

/**
 * Each category's spending in each of the last `count` whole months before `today`'s month, plus this month so far,
 * oldest first: the biggest categories by total, the rest together as "Other". Months with no data at all are null, and
 * so is a category's month with a payment that has no exchange rate.
 */
export function categoryMonths(
  transactions,
  accounts,
  { count = 12, top = 8, currency = 'EUR', rates = null, today = localDate(), purchaseOf = null },
) {
  const sums = categorySums(transactions, accounts, { currency, rates, purchaseOf });
  const [y, m] = today.split('-').map(Number);
  const months = Array.from({ length: count }, (_, i) => {
    const start = new Date(Date.UTC(y, m - 1 - (count - 1 - i), 1));
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
    const iso = d => d.toISOString().slice(0, 10);
    return { month: iso(start).slice(0, 7), from: iso(start), to: iso(end) < today ? iso(end) : today };
  });
  const per = months.map(p => sums(p.from, p.to));
  const totals = new Map();
  for (const month of per) {
    for (const name of month?.names ?? []) totals.set(name, (totals.get(name) ?? 0) + (month.known.get(name) ?? 0));
  }
  const incomplete = name => per.some(month => month?.missing.has(name));
  const ranked = [...totals].filter(([name, total]) => total > 0 || incomplete(name)).sort((a, b) => b[1] - a[1]);
  const named = ranked.slice(0, top).map(([name]) => name);
  const rest = ranked.slice(top).map(([name]) => name);
  const sumOf = names =>
    per.map(month => {
      if (month === null || names.some(name => month.missing.has(name))) return null;
      return names.reduce((s, name) => s + month.of(name), 0);
    });
  const totalOf = names => (names.some(incomplete) ? null : names.reduce((s, name) => s + totals.get(name), 0));
  const categories = named.map(name => ({ name, values: sumOf([name]), total: totalOf([name]) }));
  if (rest.length) categories.push({ name: 'Other', values: sumOf(rest), total: totalOf(rest), other: true });
  return {
    currency,
    months: months.map(p => p.month),
    partial: months.at(-1).to === today, // the current month is only so far
    categories,
    unconverted: per.reduce((sum, month) => sum + (month?.unconverted ?? 0), 0),
  };
}

/**
 * Spending per category in [from, to] against the average of the three periods before, biggest differences first.
 * Empty periods stay out of "usual"; a running period compares "so far" against the same days of each. A payment with
 * no exchange rate leaves its category, and the total it belongs to, unknown (null).
 */
export function categoryChanges(
  transactions,
  accounts,
  { from, to, currency = 'EUR', rates = null, today = localDate(), purchaseOf = null },
) {
  const soFar = today >= from && today < to ? daysBetween(from, today) : null;
  const end = new Date(`${to}T00:00:00Z`);
  const lastOfMonth = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  const singleMonth = from.endsWith('-01') && from.slice(0, 7) === to.slice(0, 7) && to === lastOfMonth;
  const sums = categorySums(transactions, accounts, { currency, rates, purchaseOf });
  const nothing = { known: new Map(), unconverted: 0, names: new Set(), of: () => 0 };
  const current = sums(from, soFar === null ? to : today) ?? nothing;
  const before = earlierPeriods(from, to)
    // A shorter period ends where it ends: 30 days into March is all of February, never its first days again.
    .map(p => ({ ...p, ...(soFar === null ? {} : { to: [p.to, addDays(p.from, soFar)].sort()[0] }) }))
    .map(p => ({ ...p, sums: sums(p.from, p.to) }))
    .filter(p => p.sums);
  const names = new Set([current, ...before.map(p => p.sums)].flatMap(period => [...period.names]));
  const usual = name => {
    const values = before.map(p => p.sums.of(name));
    return values.length && !values.includes(null) ? values.reduce((s, v) => s + v, 0) / values.length : null;
  };
  const categories = [...names]
    .map(name => {
      const now = current.of(name);
      const average = usual(name);
      return { name, current: now, usual: average, change: now === null || average === null ? null : now - average };
    })
    .filter(c => c.current === null || c.current > 0 || c.usual > 0 || (before.length > 0 && c.usual === null))
    .sort((a, b) => Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0));
  const total = current.unconverted ? null : [...current.known.values()].reduce((s, v) => s + v, 0);
  const earlier = before.reduce((s, p) => s + p.sums.unconverted, 0);
  const totalUsual = before.length && !earlier ? categories.reduce((s, c) => s + c.usual, 0) : null;
  return {
    from,
    to: soFar === null ? to : today,
    soFar: soFar !== null,
    unit: singleMonth ? 'month' : 'period', // how to name the earlier periods in sentences
    compared: before.map(({ sums: _sums, ...p }) => p),
    currency,
    total,
    usual: totalUsual,
    unconverted: current.unconverted + earlier,
    categories,
  };
}

/**
 * Where the money went, for the spending map: each country's spending and each point's, in `currency`, over
 * `from`–`to`. Only what a source placed counts there; `total` is all spending, so the map can say how much it shows.
 * Refunds take back from where they were made; one-offs count, as they were spent somewhere too. `unconverted` payments
 * have no exchange rate: the places leave them out, and the total is unknown (null).
 */
export function spendingPlaces(
  transactions,
  accounts,
  { from, to, currency = 'EUR', rates = null, purchaseOf = null },
) {
  const byId = new Map(accounts.map(a => [a.id, a]));
  const scale = 10 ** currencies[currency];
  const countries = new Map();
  const points = new Map();
  let total = 0;
  let placed = 0;
  let unconverted = 0;
  for (const t of ownedTransactions(transactions, accounts, purchaseOf)) {
    if (t.date < from || t.date > to) continue;
    if ((t.kind !== 'Expense' && !t.refundOf) || !byId.has(t.accountId)) continue;
    let value;
    try {
      value = Number(reportMinor(t.amount, byId.get(t.accountId), { currency, rates })) / scale;
    } catch {
      unconverted++;
      continue;
    }
    if (t.refundOf) value = -value;
    total += value;
    // Only a place in the shape sources give: a restored file may hold anything.
    const place = placeValid(t.place) ? t.place : null;
    if (!place) continue;
    placed += value;
    if (place.country) countries.set(place.country, (countries.get(place.country) ?? 0) + value);
    if (place.lat !== undefined && place.lon !== undefined) {
      // Points about a kilometre apart are one place on a map this size.
      const key = `${place.lat.toFixed(2)},${place.lon.toFixed(2)}`;
      const point = points.get(key) ?? {
        lat: Math.round(place.lat * 100) / 100,
        lon: Math.round(place.lon * 100) / 100,
        city: place.city ?? null,
        country: place.country ?? null,
        amount: 0,
        count: 0,
      };
      point.amount += value;
      point.count += t.refundOf ? 0 : 1;
      points.set(key, point);
    }
  }
  const money = value => Math.round(value * scale) / scale;
  return {
    from,
    to,
    currency,
    total: unconverted ? null : money(total),
    unconverted,
    placed: money(placed),
    countries: [...countries]
      .map(([country, amount]) => ({ country, amount: money(amount) }))
      .filter(row => row.amount > 0)
      .sort((left, right) => right.amount - left.amount),
    points: [...points.values()]
      .map(point => ({ ...point, amount: money(point.amount) }))
      .filter(point => point.amount > 0)
      .sort((left, right) => right.amount - left.amount)
      .slice(0, 500),
  };
}
