// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reports: any list of money cut by what you choose, where money came from and went, and a year at a glance. Amounts
// follow the rest of the app: transfers aren't income or spending, refunds reduce spending, splits count by part.
import { randomUUID } from 'node:crypto';

import { tagsOf } from '../../shared/cashflow/tags.mjs';
import {
  currencies,
  ownedTransactions,
  pendingTransactions,
  reportParts,
  spendingParts,
} from '../../shared/core/domain.mjs';
import { localDate } from '../../shared/core/period.mjs';
import { titleCase } from '../../shared/core/text.mjs';
import { fail } from '../lib/errors.mjs';
import { isRecords, kept } from '../lib/kept.mjs';
import { groupByMerchant } from './merchants.mjs';

const KEY = kept('savedReports', 'reports', v => isRecords(v, 'id'));
const MAX_SAVED = 50;
const MAX_ROWS = 100;
const FLOW_SIDES = { in: 5, out: 8 };
const TOP = 5;
const REPORT_OPTIONS = {
  show: ['spending', 'income', 'net'],
  by: ['category', 'merchant', 'account', 'tag'],
  over: ['total', 'month', 'quarter', 'year'],
};

/**
 * Every amount that counts, as flat entries: spending and income in the reporting currency, by part. A settled row
 * without an exchange rate is one entry marked `left`, so each report can say how many it left out of its period.
 * `pending`: the pending rows instead, where one without an exchange rate is kept with a null value (unknown).
 */
function entries(transactions, accounts, { currency, rates, ratesOn }, pending = false) {
  const byId = new Map(accounts.map(a => [a.id, a]));
  const scale = 10 ** currencies[currency];
  // Hidden accounts, and archived ones after they were closed, are left out.
  const counted = (pending ? pendingTransactions : ownedTransactions)(transactions, accounts).filter(
    t => byId.has(t.accountId) && (t.kind === 'Income' || t.kind === 'Expense'),
  );
  const merchants = new Map();
  for (const group of groupByMerchant(counted)) {
    for (const t of group.items) merchants.set(t.id, titleCase(group.match));
  }
  const result = [];
  for (const t of counted) {
    const account = byId.get(t.accountId);
    const spending = t.kind === 'Expense' || t.refundOf;
    const parts = spending ? spendingParts(t) : [{ category: t.category, amount: t.amount }];
    let values;
    try {
      const dated = { currency, rates: ratesOn ? { ...rates, ...ratesOn(t.date) } : rates };
      values = reportParts(t, account, dated, parts).map(part => Number(part.value) / scale);
    } catch {
      if (!pending) {
        result.push({
          date: t.date,
          type: spending ? 'spending' : 'income',
          value: null,
          left: true,
          // One payment, so one entry, under every name it would have stood under.
          category: parts.map(part => part.category),
          merchant: merchants.get(t.id) ?? t.description,
          account: account.name,
          tags: tagsOf(t).length ? tagsOf(t) : ['No tag'],
        });
        continue;
      }
      values = parts.map(() => null);
    }
    for (const [i, part] of parts.entries()) {
      const value = values[i];
      result.push({
        date: t.date,
        type: spending ? 'spending' : 'income',
        value: value === null ? null : t.refundOf ? -value : value,
        category: part.category,
        merchant: merchants.get(t.id) ?? t.description,
        account: account.name,
        tags: tagsOf(t).length ? tagsOf(t) : ['No tag'],
        description: t.description,
      });
    }
  }
  return result;
}

/**
 * Pending money in and out over [from, to] (open ends allowed), signed, beside the figures and never in them: a pending
 * refund is less spending. Each is null when a row has no exchange rate.
 */
function pendingSums(transactions, accounts, { from, to, currency, rates, ratesOn }) {
  const sums = { income: 0, spending: 0 };
  for (const e of entries(transactions, accounts, { currency, rates, ratesOn }, true)) {
    if ((from && e.date < from) || (to && e.date > to)) continue;
    sums[e.type] = sums[e.type] === null || e.value === null ? null : sums[e.type] + e.value;
  }
  return sums;
}

/** The entries that count, and how many payments were left out for want of an exchange rate. */
const split = list => ({ known: list.filter(e => !e.left), unconverted: list.filter(e => e.left).length });

const bucket = (date, over) => {
  if (over === 'year') return date.slice(0, 4);
  if (over === 'quarter') return `${date.slice(0, 4)} Q${Math.ceil(Number(date.slice(5, 7)) / 3)}`;
  return over === 'month' ? date.slice(0, 7) : 'Total';
};
const signed = (entry, show) =>
  show === 'net' ? (entry.type === 'income' ? entry.value : -entry.value) : entry.type === show ? entry.value : null;
const namesOf = (entry, by) => (by === 'tag' ? entry.tags : [entry[by]].flat());

/** Rows by `by`, columns by `over`, with totals. A payment with two tags is in both rows, but once in the total. */
export function buildReport(
  transactions,
  accounts,
  { from, to, show = 'spending', by = 'category', over = 'total', currency = 'EUR', rates = null, ratesOn },
) {
  for (const [key, value] of Object.entries({ show, by, over })) {
    if (!REPORT_OPTIONS[key].includes(value)) throw fail('Choose what the report shows.');
  }
  const every = entries(transactions, accounts, { currency, rates, ratesOn }).filter(
    e => (!from || e.date >= from) && (!to || e.date <= to),
  );
  const { known: inPeriod, unconverted } = split(every);
  const columns = new Set();
  const rows = new Map();
  const rowOf = name => {
    if (!rows.has(name)) rows.set(name, { name, total: 0, cells: {} });
    return rows.get(name);
  };
  const columnTotals = new Map();
  let total = 0;
  for (const entry of inPeriod) {
    const value = signed(entry, show);
    if (value === null) continue;
    const column = bucket(entry.date, over);
    columns.add(column);
    total += value;
    columnTotals.set(column, (columnTotals.get(column) ?? 0) + value);
    for (const name of namesOf(entry, by)) {
      const row = rowOf(name);
      row.total += value;
      row.cells[column] = (row.cells[column] ?? 0) + value;
    }
  }
  // Pending money in the period, beside the total and never in it.
  const waiting = pendingSums(transactions, accounts, { from, to, currency, rates, ratesOn });
  const pending =
    show !== 'net'
      ? waiting[show]
      : waiting.income === null || waiting.spending === null
        ? null
        : waiting.income - waiting.spending;
  // Money in less money out isn't known where a payment was left out for want of a rate: not in its row, nor its
  // column. The rows keep the order of what is known.
  const lacking = show === 'net' ? every.filter(e => e.left) : [];
  for (const entry of lacking) for (const name of namesOf(entry, by)) rowOf(name);
  const sorted = [...rows.values()].sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
  for (const entry of lacking) {
    const column = bucket(entry.date, over);
    columns.add(column);
    columnTotals.set(column, null);
    for (const name of namesOf(entry, by)) {
      const row = rowOf(name);
      row.total = null;
      row.cells[column] = null;
    }
  }
  return {
    show,
    by,
    over,
    currency,
    columns: [...columns].sort(),
    rows: sorted.slice(0, MAX_ROWS),
    more: Math.max(0, sorted.length - MAX_ROWS),
    total: lacking.length ? null : total,
    pending,
    unconverted,
    columnTotals: Object.fromEntries(columnTotals),
  };
}

const sides = (map, limit) => {
  const list = [...map]
    .map(([name, value]) => ({ name, value }))
    .filter(x => x.value > 0)
    .sort((a, b) => b.value - a.value);
  const rest = list.slice(limit).reduce((s, x) => s + x.value, 0);
  return [...list.slice(0, limit), ...(rest > 0 ? [{ name: 'Other', value: rest, other: true }] : [])];
};

/**
 * Where money came from and where it went. Both sides add up: what's left is Kept, a shortfall is From savings, and a
 * category that ended below zero (more refunded than spent) stands on the other side.
 */
export function moneyFlow(transactions, accounts, { from, to, currency = 'EUR', rates = null, ratesOn }) {
  const sums = { income: new Map(), spending: new Map() };
  const { known, unconverted } = split(
    entries(transactions, accounts, { currency, rates, ratesOn }).filter(
      e => (!from || e.date >= from) && (!to || e.date <= to),
    ),
  );
  for (const e of known) sums[e.type].set(e.category, (sums[e.type].get(e.category) ?? 0) + e.value);
  const income = [...sums.income.values()].reduce((s, v) => s + v, 0);
  const spending = [...sums.spending.values()].reduce((s, v) => s + v, 0);
  const below = map => [...map.values()].reduce((sum, value) => sum - Math.min(0, value), 0);
  const refunds = below(sums.spending);
  const returned = below(sums.income);
  const left = sides(sums.income, FLOW_SIDES.in);
  const right = sides(sums.spending, FLOW_SIDES.out);
  if (refunds > 0) left.push({ name: 'Refunds', value: refunds });
  if (returned > 0) right.push({ name: 'Income paid back', value: returned });
  // With a payment left out, the difference is neither kept nor from savings: the sides still add up, by a part named so.
  const rest = name => (unconverted ? { name: 'Not known', other: true } : { name, kept: true });
  if (income > spending) right.push({ ...rest('Kept'), value: income - spending });
  if (spending > income) left.push({ ...rest('From savings'), value: spending - income });
  const pending = pendingSums(transactions, accounts, { from, to, currency, rates, ratesOn });
  const total = Math.max(income, spending) + refunds + returned;
  return { currency, income, spending, total, left, right, pending, unconverted };
}

/** Money in and out of `list`; what was kept, and its share, only when nothing was left out for want of a rate. */
const summary = (list, whole = true) => {
  const sum = type => list.filter(e => e.type === type).reduce((s, e) => s + e.value, 0);
  const income = sum('income');
  const spending = sum('spending');
  return {
    income,
    spending,
    kept: whole ? income - spending : null,
    savingsRate: whole && income > 0 ? ((income - spending) / income) * 100 : null,
  };
};
const top = (list, key) => {
  const sums = new Map();
  for (const e of list) sums.set(e[key], (sums.get(e[key]) ?? 0) + e.value);
  return [...sums]
    .map(([name, value]) => ({ name, value }))
    .filter(x => x.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, TOP);
};

/** A year at a glance, against the year before when there is one. A running year is marked, not extrapolated. */
export function yearInReview(
  transactions,
  accounts,
  { year, currency = 'EUR', rates = null, ratesOn, today = localDate() },
) {
  const every = entries(transactions, accounts, { currency, rates, ratesOn });
  // A year whose payments all lack a rate is still a year: it is listed, with how many were left out.
  const years = [...new Set(every.map(e => e.date.slice(0, 4)))].sort().reverse();
  const chosen = years.includes(String(year)) ? String(year) : years[0];
  if (!chosen) return null;
  const { known: all } = split(every);
  const during = y => all.filter(e => e.date.startsWith(y));
  const list = during(chosen);
  const spent = list.filter(e => e.type === 'spending');
  const running = chosen === today.slice(0, 4);
  const lastYear = String(Number(chosen) - 1);
  // A running year is compared with the same days of the last one, or it would always look small.
  const comparable = e => e.date.startsWith(lastYear) && (!running || e.date <= `${lastYear}${today.slice(4)}`);
  const before = all.filter(comparable);
  const unconverted = every.filter(e => e.left && e.date.startsWith(chosen)).length;
  // A payment left out of either year would read as a change between them.
  const compared = before.length > 0 && !unconverted && !every.some(e => e.left && comparable(e));
  const months = new Map();
  for (const e of spent) months.set(e.date.slice(0, 7), (months.get(e.date.slice(0, 7)) ?? 0) + e.value);
  const biggestMonth = [...months].sort((a, b) => b[1] - a[1])[0];
  const biggest = [...spent].sort((a, b) => b.value - a.value)[0];
  return {
    year: chosen,
    years,
    currency,
    running,
    unconverted,
    ...summary(list, !unconverted),
    pending: pendingSums(transactions, accounts, {
      from: `${chosen}-01-01`,
      to: `${chosen}-12-31`,
      currency,
      rates,
      ratesOn,
    }),
    previous: compared ? summary(before) : null,
    months: [...new Set(list.map(e => e.date.slice(0, 7)))].sort().map(month => {
      const part = list.filter(e => e.date.startsWith(month));
      const { income, spending } = summary(part);
      return { month, income, spending };
    }),
    categories: top(spent, 'category'),
    merchants: top(spent, 'merchant'),
    biggestMonth: biggestMonth ? { month: biggestMonth[0], value: biggestMonth[1] } : null,
    biggestPayment: biggest ? { description: biggest.description, date: biggest.date, value: biggest.value } : null,
  };
}

export function createReports(store) {
  const saved = () => store.cache.get(KEY) ?? [];
  return {
    saved,
    save({ name, show, by, over }) {
      const text = String(name ?? '').trim();
      if (!text || text.length > 60) throw fail('Give the report a name (up to 60 characters).');
      for (const [key, value] of Object.entries({ show, by, over })) {
        if (!REPORT_OPTIONS[key].includes(value)) throw fail('Choose what the report shows.');
      }
      const list = saved();
      if (list.length >= MAX_SAVED) throw fail('That’s the most reports you can save.');
      const report = { id: randomUUID(), name: text, show, by, over };
      store.cache.put(KEY, [...list, report]);
      return report;
    },
    remove({ id }) {
      store.cache.put(
        KEY,
        saved().filter(r => r.id !== id),
      );
      return { saved: true };
    },
  };
}
