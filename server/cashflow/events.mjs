// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Spending events (a trip, a move): a named date range, plus anything tagged with its name whenever paid, compared with
// usual daily spending. Events never change transactions.
import { randomUUID } from 'node:crypto';

import { tagsOf } from '../../shared/cashflow/tags.mjs';
import { currencies, dateValid, ownedTransactions, reportParts } from '../../shared/core/domain.mjs';
import { addDays, daysBetween, localDate } from '../../shared/core/period.mjs';
import { fail } from '../lib/errors.mjs';
import { holds, kept } from '../lib/kept.mjs';

const KEY = kept('events', 'events', holds('events', 'id', 'name'));
const MAX_EVENTS = 100;
const MAX_NAME = 60;
const MAX_DAYS = 366;
const USUAL_DAYS = 90;
const TOP = 5;
const daysInclusive = (from, to) => daysBetween(from, to) + 1;
const tagKey = tag => tag.trim().toLocaleLowerCase();
const sameTag = (a, b) => tagKey(a) === tagKey(b);

/** Spending transactions in the window (and the chosen accounts), in the reporting currency, summed by category. */
function sumSpending(transactions, accounts, { from, to, accountIds, tag, exclude = null, currency, rates }) {
  const byId = new Map(accounts.map(a => [a.id, a]));
  const scale = 10 ** currencies[currency];
  const categories = new Map();
  let total = 0;
  let count = 0;
  let unconverted = 0;
  for (const t of transactions) {
    const account = byId.get(t.accountId);
    if (!account || (t.kind !== 'Expense' && !t.refundOf)) continue;
    const tags = tagsOf(t);
    const inWindow = t.date >= from && t.date <= to && (!accountIds.length || accountIds.includes(t.accountId));
    const tagged = tag !== null && tags.some(item => sameTag(item, tag));
    if (!inWindow && !tagged) continue;
    if (exclude !== null && tags.some(item => sameTag(item, exclude))) continue; // the event's own spending is not usual
    let counted = false;
    let parts;
    try {
      parts = reportParts(t, account, { currency, rates });
    } catch {
      unconverted++;
      continue;
    }
    for (const part of parts) {
      let value = Number(part.value);
      if (t.refundOf) value = -value; // a refund is less spending
      total += value;
      categories.set(part.category, (categories.get(part.category) || 0) + value);
      counted = true;
    }
    if (counted) count++;
  }
  for (const [category, value] of categories) categories.set(category, value / scale);
  return { total: total / scale, count, unconverted, categories };
}

/** What every event is measured on, worked out once for all: the rows that count, by day and by tag, and each account's first spending. */
export function countedSpending(transactions, accounts) {
  const rows = ownedTransactions(transactions, accounts).sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : 0,
  );
  const firstOf = new Map();
  const tagged = new Map();
  for (const t of rows) {
    for (const tag of new Set(tagsOf(t).map(tagKey))) {
      if (!tagged.has(tag)) tagged.set(tag, []);
      tagged.get(tag).push(t);
    }
    if ((t.kind === 'Expense' || t.refundOf) && !firstOf.has(t.accountId)) firstOf.set(t.accountId, t.date);
  }
  return { rows, firstOf, tagged };
}
/** The rows from one day to another, of rows by day. */
function between(rows, from, to) {
  const at = before => {
    let [low, high] = [0, rows.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (before(rows[middle].date)) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  return rows.slice(
    at(date => date < from),
    at(date => date <= to),
  );
}

/**
 * One event's figures against the usual day: the three months before, or the shorter stretch since the first known
 * spending (so a new account isn't read as frugal); null when nothing before is known.
 */
export function eventSpending(
  event,
  transactions,
  accounts,
  { currency = 'EUR', rates = null, today = localDate(), known = countedSpending(transactions, accounts) } = {},
) {
  const accountIds = event.accountIds ?? [];
  const windowStart = addDays(event.start, -USUAL_DAYS);
  const counted = between(known.rows, windowStart, event.end);
  // Tagged with its name counts whenever it was paid.
  const elsewhere = (known.tagged.get(tagKey(event.name)) ?? []).filter(
    t => t.date < windowStart || t.date > event.end,
  );
  const own = sumSpending([...counted, ...elsewhere], accounts, {
    from: event.start,
    to: event.end,
    accountIds,
    tag: event.name,
    currency,
    rates,
  });
  const before = sumSpending(counted, accounts, {
    from: windowStart,
    to: addDays(event.start, -1),
    accountIds,
    tag: null,
    exclude: event.name,
    currency,
    rates,
  });
  const first = (accountIds.length ? accountIds.map(id => known.firstOf.get(id)) : [...known.firstOf.values()])
    .filter(Boolean)
    .sort()[0];
  const firstKnown = first < event.start ? first : null;
  const usualDays = firstKnown
    ? daysInclusive(firstKnown > windowStart ? firstKnown : windowStart, addDays(event.start, -1))
    : 0;
  const status = event.start > today ? 'future' : event.end >= today ? 'running' : 'past';
  // A running event is measured on the days it has had so far, so its pace does not look lower than it is.
  const days = status === 'future' ? 0 : daysInclusive(event.start, status === 'running' ? today : event.end);
  // A payment with no exchange rate leaves the pace it is part of unknown, never lower.
  const usualPerDay = before.count && !before.unconverted && usualDays > 0 ? before.total / usualDays : null;
  const perDay = days && !own.unconverted ? own.total / days : null;
  return {
    status,
    days,
    span: daysInclusive(event.start, event.end),
    spent: own.total,
    count: own.count,
    unconverted: own.unconverted,
    perDay,
    usualPerDay,
    ratio: perDay !== null && usualPerDay !== null && usualPerDay > 0 ? perDay / usualPerDay : null,
    categories: [...own.categories]
      .filter(([, amount]) => amount > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, TOP)
      .map(([category, amount]) => ({ category, amount })),
  };
}

export function createEvents(store, { today = () => localDate() } = {}) {
  const saved = () => store.cache.get(KEY)?.events ?? [];
  return {
    list({ currency = 'EUR', rates = null, transactions = store.transactions.all() } = {}) {
      if (!Object.hasOwn(currencies, currency)) throw fail('Choose a supported currency.');
      const { accounts } = store.accounts();
      const now = today();
      const known = countedSpending(transactions, accounts);
      const events = saved()
        .map(event => ({
          ...event,
          ...eventSpending(event, transactions, accounts, { currency, rates, today: now, known }),
        }))
        .sort((a, b) => (a.start < b.start ? 1 : a.start > b.start ? -1 : a.name.localeCompare(b.name)));
      return { currency, events };
    },
    save(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('Enter an event.');
      const name = typeof input.name === 'string' ? input.name.trim() : '';
      if (!name || name.length > MAX_NAME) throw fail(`Enter a name up to ${MAX_NAME} characters.`);
      if (!dateValid(input.start) || !dateValid(input.end) || input.start > input.end) {
        throw fail('Choose a start date on or before the end date.');
      }
      if (daysInclusive(input.start, input.end) > MAX_DAYS) throw fail('Keep an event within a year.');
      const usable = new Set(store.accounts().accounts.map(account => account.id));
      const accountIds = input.accountIds === undefined ? [] : input.accountIds;
      if (
        !Array.isArray(accountIds) ||
        accountIds.length > 500 ||
        accountIds.some(id => typeof id !== 'string' || !usable.has(id))
      ) {
        throw fail('Choose accounts that exist, or leave the choice empty for all of them.');
      }
      const events = saved();
      if (input.id !== undefined && (typeof input.id !== 'string' || !events.some(event => event.id === input.id))) {
        throw fail('Event not found.');
      }
      if (!input.id && events.length >= MAX_EVENTS) throw fail(`Keep at most ${MAX_EVENTS} events.`);
      if (events.some(event => event.id !== input.id && sameTag(event.name, name))) {
        throw fail('Another event already has this name.');
      }
      const event = {
        id: input.id ?? randomUUID(),
        name,
        start: input.start,
        end: input.end,
        accountIds: [...new Set(accountIds)],
      };
      store.cache.put(KEY, { events: [...events.filter(item => item.id !== event.id), event] });
      return event;
    },
    remove({ id } = {}) {
      if (typeof id !== 'string' || !saved().some(event => event.id === id)) throw fail('Event not found.');
      store.cache.put(KEY, { events: saved().filter(event => event.id !== id) });
      return { removed: true };
    },
  };
}
