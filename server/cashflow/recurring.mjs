// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Corrections to detected recurring payments, hand-added ones and the payments that paid them, and what's due next.
// A person's word wins; detection (spending.mjs) and matching run on every read, so a correction can always be taken
// back.
import { randomUUID } from 'node:crypto';

import { normaliseText, SPENDING_CATEGORIES } from '../../shared/cashflow/categories.mjs';
import { convertMinor } from '../../shared/core/currency.mjs';
import { currencies, dateValid, minor, ownedTransactions } from '../../shared/core/domain.mjs';
import { addDays, addMonthsClamped, daysBetween, monthsBetween } from '../../shared/core/period.mjs';
import { titleCase } from '../../shared/core/text.mjs';
import { fail } from '../lib/errors.mjs';
import { isObject, isRecords, kept } from '../lib/kept.mjs';
import { dayOf as chosenDay } from '../lib/validate.mjs';
import { AMOUNT_TOLERANCE, CADENCES, recurringPayments } from './spending.mjs';

const KEY = kept('recurringEdits', 'recurring', v => isObject(v) && isObject(v.edits) && isRecords(v.manual));
const MAX_MANUAL = 200;
const DAYS_AHEAD = 30;
const MAX_REJECTED = 50; // payments a person said did not pay a bill, kept per bill
const CANDIDATES = 5;
const MAX_PAIRS = 5_000; // payments weighed for one bill
// A payment naming only part of a bill (a "rent" of someone else's) must be this near its amount too.
const PART_TOLERANCE = 0.1;
const cadenceById = id => CADENCES.find(c => c.id === id);
/** The same month on another day, clipped to the month's length. */
function onDay(date, day) {
  const last = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0)).getUTCDate();
  return `${date.slice(0, 8)}${String(Math.min(day, last)).padStart(2, '0')}`;
}

/**
 * The due date after `date`. A bill by the month keeps its own `day`, so one on the 31st is back on the 31st after
 * February's 28th instead of staying on the 28th.
 */
const step = (date, cadence, day = null) => {
  if (!cadence.months) return addDays(date, Math.round(cadence.gap ?? cadence.days));
  const next = addMonthsClamped(date, cadence.months);
  return day ? onDay(next, day) : next;
};
const dayOf = date => Number(date.slice(8, 10));
/** Whether a date has come by `end`. One past the year 9999 is written longer, and would never pass it. */
const by = (date, end) => date.length === 10 && date <= end;
/** A bill's first due date, or for one saved long before any real one the first worth going through. */
const firstOf = m => (m.start < '1970-01-01' ? onDay('1970-01-01', dayOf(m.start)) : m.start);

/**
 * The next due date once a person picks another day: the same period on that day, unless that lands so soon after the
 * last payment (under half a period) that it would be the period just paid, due again.
 */
function movedTo(item, day, cadence) {
  const moved = onDay(item.next, day);
  if (!item.last || daysBetween(item.last, moved) * 2 >= cadence.days) return moved;
  return step(moved, cadence, day);
}

const nameWords = text =>
  normaliseText(text)
    .trim()
    .split(' ')
    .filter(w => w.length >= 3 && !/\p{Nd}/u.test(w));
const textOf = t => `${t.counterparty ?? ''} ${t.description ?? ''}`;

/**
 * How far a payment's text names a bill: 2 for every word of its name (or the name written together), 1 for some of
 * them, 0 for none.
 */
export function namesBill(name, text) {
  const words = nameWords(name);
  const said = normaliseText(text).trim();
  if (!words.length || !said) return 0;
  const tokens = new Set(said.split(' '));
  const found = words.filter(w => tokens.has(w)).length;
  if (found === words.length || (words.length > 1 && said.replaceAll(' ', '').includes(words.join('')))) return 2;
  return found ? 1 : 0;
}

/** A hand-added bill's due dates, from its first until `until`. */
function dueDates(m, cadence, until) {
  const dates = [];
  for (let date = firstOf(m); by(date, until); date = step(date, cadence, dayOf(m.start))) dates.push(date);
  return dates;
}

/** The due date nearest `date`, by binary search over the sorted due dates. */
function nearest(dates, date) {
  let low = 0;
  let high = dates.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (dates[middle] < date) low = middle + 1;
    else high = middle;
  }
  const before = dates[Math.max(0, low - 1)];
  return Math.abs(daysBetween(before, date)) <= Math.abs(daysBetween(dates[low], date)) ? before : dates[low];
}

/** What a payment is in a bill's currency, worked out once for all bills in it; null without a rate. */
function conversions(rates) {
  const known = new Map();
  return (t, from, to) => {
    if (!known.has(to)) known.set(to, new Map());
    const amounts = known.get(to);
    if (!amounts.has(t)) {
      try {
        amounts.set(t, convertMinor(t.amount, from, to, rates));
      } catch {
        amounts.set(t, null);
      }
    }
    return amounts.get(t);
  };
}

/**
 * Payments that could have paid one of the bill's due dates: within the amount tolerance (in the bill's currency) and
 * within the cadence's slack of that date, times `widen`.
 */
function pairsFor(m, rows, byId, { converted, today, used, widen = 1 }) {
  const cadence = cadenceById(m.cadence);
  const slack = cadence.slack * widen;
  const dates = dueDates(m, cadence, addDays(today, slack));
  if (!dates.length) return [];
  const amount = minor(m.amount, currencies[m.currency]);
  const rejected = new Set(m.rejected ?? []);
  const from = addDays(m.start, -slack);
  const pairs = [];
  for (const t of rows) {
    if (t.date < from || used.has(t.id) || rejected.has(t.id)) continue;
    // No bill has as many payments near its amount; the newest come first.
    if (pairs.length >= MAX_PAIRS) break;
    const account = byId.get(t.accountId);
    const paid = converted(t, account.currency, m.currency);
    if (paid === null) continue; // no exchange rate for this payment's currency
    const gap = paid > amount ? paid - amount : amount - paid;
    if (gap * 100n > amount * BigInt(Math.round(AMOUNT_TOLERANCE * 100))) continue;
    const date = nearest(dates, t.date);
    const distance = Math.abs(daysBetween(date, t.date));
    if (distance > slack) continue;
    pairs.push({
      bill: m,
      date,
      t,
      named: namesBill(m.name, textOf(t)),
      exact: gap === 0n && account.currency === m.currency,
      distance,
      gap: Number(gap) / Number(amount),
    });
  }
  return pairs;
}

const closest = (a, b) => b.named - a.named || a.distance - b.distance || a.gap - b.gap;
// The rows detection reads: settled, on accounts that count on their day, at your share.
const spending = (transactions, accounts, byId) =>
  ownedTransactions(transactions, accounts).filter(t => t.kind === 'Expense' && byId.has(t.accountId));

/**
 * Which payment paid each due date of the hand-added bills: a person's links first, then the closest payment that
 * names the bill (one naming only part of it must be near its amount). A payment that only has the right amount is
 * never taken on its own: it is offered among the candidates. One payment pays at most one due date of one bill, and
 * a due date takes at most one payment. Returns bill id → due date → { t, linked }.
 */
export function matchBills(manual, transactions, accounts, { rates = null, today }) {
  const byId = new Map(accounts.map(a => [a.id, a]));
  const rows = spending(transactions, accounts, byId);
  const byTx = new Map(rows.map(t => [t.id, t]));
  const used = new Set();
  const paid = new Map(manual.map(m => [m.id, new Map()]));
  for (const m of manual) {
    for (const [date, id] of Object.entries(m.links ?? {})) {
      const t = byTx.get(id);
      if (!t || used.has(id) || paid.get(m.id).has(date)) continue;
      used.add(id);
      paid.get(m.id).set(date, { t, linked: true });
    }
  }
  const converted = conversions(rates);
  const pairs = manual.flatMap(m => pairsFor(m, rows, byId, { converted, today, used }));
  const fits = pairs.filter(p => p.named === 2 || (p.named === 1 && p.gap <= PART_TOLERANCE)).sort(closest);
  for (const p of fits) {
    const dates = paid.get(p.bill.id);
    if (used.has(p.t.id) || dates.has(p.date)) continue;
    used.add(p.t.id);
    dates.set(p.date, { t: p.t, linked: false });
  }
  return paid;
}

/**
 * Payments that may have paid the bill's latest due date, best first, for a person to choose from. The only payment of
 * the exact amount near a due date is likely: it comes first.
 */
export function billCandidates(m, transactions, accounts, { rates = null, today }) {
  const byId = new Map(accounts.map(a => [a.id, a]));
  const matched = matchBills([m], transactions, accounts, { rates, today }).get(m.id);
  // The payments already paying this bill are not offered again.
  const used = new Set([...matched.values()].map(p => p.t.id));
  const cadence = cadenceById(m.cadence);
  const since = addDays(today, -Math.round(cadence.days) - cadence.slack * 2);
  const seen = new Set();
  const pairs = pairsFor(m, spending(transactions, accounts, byId), byId, {
    converted: conversions(rates),
    today,
    used,
    widen: 2,
  }).filter(p => p.date >= since && !matched.has(p.date));
  const exact = Map.groupBy(
    pairs.filter(p => p.exact),
    p => p.date,
  );
  // A likely payment for the current or next due date before one for an older due date.
  const current = dueDates(m, cadence, today).at(-1) ?? m.start;
  const likely = p => p.exact && exact.get(p.date).length === 1;
  const rank = p => (likely(p) ? (p.date >= current ? 2 : 1) : 0);
  return pairs
    .sort((a, b) => rank(b) - rank(a) || closest(a, b))
    .filter(p => !seen.has(p.t.id) && seen.add(p.t.id))
    .slice(0, CANDIDATES)
    .map(p => ({
      id: p.t.id,
      date: p.t.date,
      due: p.date,
      name: titleCase((p.t.counterparty || p.t.description || '').toLowerCase().slice(0, 80)),
      amount: p.t.amount,
      currency: byId.get(p.t.accountId).currency,
      likely: likely(p),
    }));
}

/** Where a hand-added bill stands given the due dates that are paid: the next one, and the latest payment. */
function standing(m, cadence, paid, today) {
  const dates = [...paid.keys()].sort();
  const roll = () => {
    let date = firstOf(m);
    while (by(date, today) && date < today) date = step(date, cadence, dayOf(m.start));
    return date;
  };
  if (!dates.length) return { next: roll(), paid: null };
  const after = step(dates.at(-1), cadence, dayOf(m.start));
  // Known to be paid from here: the next due date may run late for one period, then the bill rolls on as before.
  const late = after < today && after >= addDays(today, -Math.round(cadence.days));
  const next = after >= today || late ? after : roll();
  const latest = paid.get(dates.at(-1));
  return {
    next,
    paid: next === after && after >= today ? { due: dates.at(-1), ...latest } : null,
  };
}

function fromManual(m, { currency, rates, today, paid = new Map(), accounts = [] }) {
  const cadence = cadenceById(m.cadence);
  const { next, paid: latest } = standing(m, cadence, paid, today);
  const payments = [...paid.values()].map(p => p.t);
  const byId = new Map(accounts.map(a => [a.id, a]));
  const scale = 10 ** currencies[currency];
  let value;
  try {
    value = Number(convertMinor(m.amount, m.currency, currency, rates)) / scale;
  } catch {
    return null; // no exchange rate for this currency
  }
  return {
    id: m.id,
    name: m.name,
    category: m.category,
    cadence: m.cadence,
    count: payments.length,
    first: m.start,
    last:
      payments
        .map(t => t.date)
        .sort()
        .at(-1) ?? m.start,
    next,
    ids: payments.map(t => t.id),
    // The payment of the latest due date while it is the current one, with its own amount and currency.
    paid: latest && {
      due: latest.due,
      date: latest.t.date,
      transactionId: latest.t.id,
      linked: latest.linked,
      amount: latest.t.amount,
      currency: byId.get(latest.t.accountId)?.currency ?? m.currency,
    },
    amount: m.amount,
    currency: m.currency,
    value,
    monthly: (value * 30.44) / cadence.days,
    change: null,
    active: true,
    manual: true,
  };
}

/** Each payment due in the next 30 days, including ones just overdue, with their total. */
export function upcomingBills(items, today, days = DAYS_AHEAD) {
  const end = addDays(today, days);
  const bills = [];
  for (const item of items.filter(r => r.active)) {
    const cadence = cadenceById(item.cadence);
    // The day picked for it, else a hand-added bill's own first day.
    const day = item.day ?? (item.manual && item.first ? dayOf(item.first) : null);
    for (let date = item.next; by(date, end); date = step(date, cadence, day)) {
      bills.push({
        id: `${item.id}:${date}`,
        // The payment it is a date of, so a bill due can open that payment's own details.
        recurringId: item.id,
        name: item.name,
        date,
        ...(item.accountId ? { accountId: item.accountId } : {}),
        value: item.value,
        amount: item.amount,
        currency: item.currency,
        late: date < today,
      });
    }
  }
  bills.sort((a, b) => a.date.localeCompare(b.date));
  return { days, total: bills.reduce((s, b) => s + b.value, 0), items: bills };
}

/**
 * The next payment of each bill that comes less often than monthly and falls in the next twelve months, with what to
 * put aside each month from now so it is ready on the day: its amount spread over the months left before the month
 * it is due. One due this month, or already late, needs all of it now.
 */
export function billsToReady(items, today) {
  const month = today.slice(0, 7);
  const end = addMonthsClamped(today, 12);
  const bills = items
    .filter(r => r.active && (r.cadence === 'quarterly' || r.cadence === 'yearly') && r.next <= end)
    .map(r => {
      const months = Math.max(0, monthsBetween(month, r.next.slice(0, 7)));
      return {
        id: r.id,
        name: r.name,
        cadence: r.cadence,
        date: r.next,
        value: r.value,
        amount: r.amount,
        currency: r.currency,
        months,
        perMonth: months ? r.value / months : r.value,
        late: r.next < today,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  return {
    total: bills.reduce((s, b) => s + b.value, 0),
    perMonth: bills.reduce((s, b) => s + b.perMonth, 0),
    items: bills,
  };
}

/**
 * The id a person's corrections to this payment were saved under. The id carries the date of the first payment known
 * then, so older history moves it: the correction made under one of the payment's later dates is still its own.
 */
function correctedId(item, edits, taken, dateOf) {
  if (edits[item.id]) return item.id;
  const dates = new Set((item.ids ?? []).map(id => dateOf.get(id)));
  const prefix = `${item.accountId}:${item.match}:`;
  return (
    Object.keys(edits)
      .filter(id => id.startsWith(prefix) && !taken.has(id) && dates.has(id.slice(prefix.length)))
      .sort()[0] ?? item.id
  );
}

/**
 * Detected payments with a person's corrections applied, plus the ones they added (matched to the payments in
 * `transactions`) and what's coming up. A detection of the same cadence is folded into a hand-added bill, never
 * counted twice, when its latest payment pays that bill (by name or a person's link), or most of its payments since
 * the bill began do.
 */
export function applyEdits(
  detected,
  saved,
  { currency, rates = null, today, manual = true, transactions = [], accounts = [] },
) {
  const edits = saved?.edits ?? {};
  const added = manual ? (saved?.manual ?? []) : [];
  const paid = matchBills(added, transactions, accounts, { rates, today });
  // Only bills that can be shown take a detection in: one without an exchange rate leaves it be.
  const manualItems = new Map();
  const unrated = [];
  for (const m of added) {
    const read = to => fromManual(m, { currency: to, rates, today, paid: paid.get(m.id), accounts });
    const item = read(currency);
    if (item) {
      manualItems.set(m.id, item);
    } else {
      const own = read(m.currency);
      if (own.active) unrated.push(own);
    }
  }
  // A bill found and added by hand is one bill, and one marked as no bill is none.
  const paysUnrated = new Set(unrated.flatMap(({ id }) => [...(paid.get(id)?.values() ?? [])].map(p => p.t.id)));
  const alsoUnrated = (detected.unrated ?? []).filter(
    found => edits[found.id]?.status !== 'wrong' && !found.ids.some(id => paysUnrated.has(id)),
  );
  const billOf = new Map(
    [...paid]
      .filter(([id]) => manualItems.has(id))
      .flatMap(([id, dates]) => [...dates.values()].map(p => [p.t.id, id])),
  );
  const folded = new Map([...manualItems.keys()].map(id => [id, []]));
  const byBill = new Map(added.map(m => [m.id, m]));
  const dateOf = new Map(transactions.map(t => [t.id, t.date]));
  const hidden = [];
  const items = [];
  const taken = new Set(detected.items.map(item => item.id));
  for (const found of detected.items) {
    const item = { ...found, id: correctedId(found, edits, taken, dateOf) };
    const edit = edits[item.id] ?? {};
    if (edit.status === 'wrong') {
      hidden.push({ id: item.id, name: edit.name ?? item.name });
      continue;
    }
    const ids = item.ids ?? [];
    const into = [...new Set(ids.map(id => billOf.get(id)).filter(Boolean))].find(id => {
      const m = byBill.get(id);
      if (m.cadence !== item.cadence) return false;
      // Its latest payment pays the bill, or most of its payments since the bill began do: earlier history is the same
      // bill from before it was added.
      if (billOf.get(ids.at(-1)) === id) return true;
      const since = addDays(m.start, -cadenceById(m.cadence).slack);
      const recent = ids.filter(t => (dateOf.get(t) ?? '') >= since);
      return recent.filter(t => billOf.get(t) === id).length * 2 > recent.length;
    });
    if (into) {
      folded.get(into).push(...ids);
      continue;
    }
    const cadence = cadenceById(item.cadence);
    const confirmed = edit.status === 'confirmed';
    items.push({
      ...item,
      name: edit.name ?? item.name,
      ...(edit.day ? { day: edit.day, next: movedTo(item, edit.day, cadence) } : {}),
      ...(edit.ends ? { ends: edit.ends } : {}),
      confirmed,
      // A confirmed bill is allowed to run late before it counts as stopped.
      // Never on a closed or hidden account, confirmed or not.
      active: item.active || (!item.closed && confirmed && daysBetween(item.last, today) <= cadence.days * 2),
    });
  }
  // A rename is kept with the edits, as for a detected payment; matching still goes by the name it was added with.
  for (const [id, item] of manualItems) {
    items.push({
      ...item,
      name: edits[id]?.name ?? item.name,
      ...(edits[id]?.ends ? { ends: edits[id].ends } : {}),
      ids: [...new Set([...item.ids, ...folded.get(id)])],
    });
  }
  const active = items.filter(r => r.active);
  return {
    currency,
    items: items.sort((a, b) => Number(b.active) - Number(a.active) || b.monthly - a.monthly),
    monthly: active.reduce((s, r) => s + r.monthly, 0),
    yearly: active.reduce((s, r) => s + r.monthly * 12, 0),
    hidden,
    /** Running bills left out of all of this: nothing converts them to the reporting currency. */
    unconverted: unrated.length + alsoUnrated.length,
    /** When each of those is next due, for what only looks some weeks ahead. */
    unratedNext: [
      ...unrated.map(item => item.next),
      ...alsoUnrated.map(found => {
        const day = edits[found.id]?.day;
        return day ? movedTo(found, day, cadenceById(found.cadence)) : found.next;
      }),
    ],
    upcoming: upcomingBills(items, today),
    ready: billsToReady(items, today),
    otherCurrencies: inOtherCurrencies(items, currency),
  };
}

/**
 * Bills paid in a currency other than the reporting one, per currency: what they cost a month in that currency, and
 * in the reporting currency at today's rate. Their cost here moves with the rate, which is said, never predicted.
 */
export function inOtherCurrencies(items, currency) {
  const byCurrency = new Map();
  for (const item of items) {
    if (!item.active || !item.currency || item.currency === currency) continue;
    const cadence = cadenceById(item.cadence);
    const entry = byCurrency.get(item.currency) ?? { currency: item.currency, native: 0, value: 0, count: 0 };
    entry.native += (Number(item.amount) * cadenceById('monthly').days) / cadence.days;
    entry.value += item.monthly;
    entry.count += 1;
    byCurrency.set(item.currency, entry);
  }
  return [...byCurrency.values()]
    .map(({ native, ...entry }) => ({ ...entry, amount: native.toFixed(currencies[entry.currency] ?? 2) }))
    .sort((a, b) => b.value - a.value);
}

export function createRecurring(store) {
  const saved = () => store.cache.get(KEY) ?? { edits: {}, manual: [] };
  const name = value => {
    const text = String(value ?? '').trim();
    if (!text || text.length > 60) throw fail('Give it a name (up to 60 characters).');
    return text;
  };
  return {
    saved,
    /** Recurring payments right now: what detection finds, with a person's corrections applied. */
    current({ transactions, accounts, currency, rates, today, manual = true }) {
      return applyEdits(recurringPayments(transactions, accounts, { currency, rates, today }), saved(), {
        currency,
        rates,
        today,
        manual,
        transactions,
        accounts,
      });
    },
    /** Payments a person may choose from to say which one paid a hand-added bill. */
    candidates({ id, transactions, accounts, rates, today }) {
      const data = saved();
      const bill = data.manual.find(m => m.id === id);
      if (!bill) throw fail('Choose a payment.');
      // Payments matched to the other bills stay theirs.
      const others = data.manual.filter(m => m.id !== id);
      const taken = new Set(
        [...matchBills(others, transactions, accounts, { rates, today }).values()].flatMap(dates =>
          [...dates.values()].map(p => p.t.id),
        ),
      );
      return {
        items: billCandidates(
          bill,
          transactions.filter(t => !taken.has(t.id)),
          accounts,
          { rates, today },
        ),
      };
    },
    /**
     * Say a payment paid a hand-added bill (the due date nearest it), or take that back so matching never picks it
     * for this bill again. A payment pays one bill only, so linking moves it from any other.
     */
    link({ id, transactionId, paid, transactions, accounts, today }) {
      const data = saved();
      const bill = data.manual.find(m => m.id === id);
      if (!bill) throw fail('Choose a payment.');
      const txId = String(transactionId ?? '');
      const byId = new Map(accounts.map(a => [a.id, a]));
      const t = spending(transactions, accounts, byId).find(row => row.id === txId);
      if (!t) throw fail('Choose a payment from your transactions.');
      const without = links => Object.fromEntries(Object.entries(links ?? {}).filter(([, value]) => value !== txId));
      let changed;
      if (paid) {
        const cadence = cadenceById(bill.cadence);
        const dates = dueDates(bill, cadence, addDays(today, cadence.slack * 2));
        const due = dates.length ? nearest(dates, t.date) : null;
        if (!due || Math.abs(daysBetween(due, t.date)) > cadence.slack * 2) {
          throw fail('Choose a payment near a due date.');
        }
        changed = {
          ...bill,
          links: { ...without(bill.links), [due]: txId },
          rejected: (bill.rejected ?? []).filter(value => value !== txId),
        };
      } else {
        changed = {
          ...bill,
          links: without(bill.links),
          rejected: [...(bill.rejected ?? []).filter(value => value !== txId), txId].slice(-MAX_REJECTED),
        };
      }
      const manual = data.manual.map(m =>
        m.id === id ? changed : paid && m.links ? { ...m, links: without(m.links) } : m,
      );
      store.cache.put(KEY, { ...data, manual });
      return { saved: true };
    },
    /** Rename, set a billing day, confirm or reject a detection, or (with an id of a manual one) rename it. */
    edit({ id, name: rename, day, status, ends }) {
      const data = saved();
      const key = String(id ?? '');
      if (!key) throw fail('Choose a payment.');
      if (![undefined, null, 'confirmed', 'wrong'].includes(status)) throw fail('Choose whether this payment is real.');
      if (day !== undefined && day !== null && !(Number.isInteger(day) && day >= 1 && day <= 31)) {
        throw fail('Use a day between 1 and 31.');
      }
      if (ends !== undefined && ends !== null && !dateValid(ends)) throw fail('Choose the day it ends.');
      const next = { ...data.edits[key] };
      if (rename !== undefined) next.name = name(rename);
      if (day !== undefined) next.day = day;
      if (status !== undefined) next.status = status;
      if (ends !== undefined) next.ends = ends;
      const clean = Object.fromEntries(Object.entries(next).filter(([, v]) => v !== null && v !== undefined));
      const { [key]: _old, ...others } = data.edits;
      store.cache.put(KEY, { ...data, edits: Object.keys(clean).length ? { ...others, [key]: clean } : others });
      return { saved: true };
    },
    /** A payment detection can't see, such as a bill paid from an account that isn't connected. */
    add(input) {
      const data = saved();
      if (data.manual.length >= MAX_MANUAL) throw fail('That’s the most payments you can add.');
      const currency = input.currency;
      if (!Object.hasOwn(currencies, currency)) throw fail('Choose a currency.');
      if (!cadenceById(input.cadence)) throw fail('Choose how often it’s paid.');
      const start = chosenDay(input.start, 'Choose the next payment date.');
      const category = SPENDING_CATEGORIES.includes(input.category) ? input.category : null;
      let cents;
      try {
        cents = minor(String(input.amount ?? ''), currencies[currency]);
      } catch {
        throw fail('Enter an amount.');
      }
      if (cents <= 0n) throw fail('Enter an amount above zero.');
      const item = {
        id: `manual:${randomUUID()}`,
        name: name(input.name),
        amount: String(input.amount).trim(),
        currency,
        cadence: input.cadence,
        start,
        category,
      };
      store.cache.put(KEY, { ...data, manual: [...data.manual, item] });
      return item;
    },
    remove({ id }) {
      const data = saved();
      const { [id]: _gone, ...edits } = data.edits;
      store.cache.put(KEY, { ...data, edits, manual: data.manual.filter(m => m.id !== id) });
      return { saved: true };
    },
  };
}
