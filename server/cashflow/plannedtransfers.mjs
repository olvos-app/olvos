// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Planned transfers, per person: they only shape the cash forecast (nothing moves) and drop out once their day
// passes. Words a person wrote are never sent anywhere.
import { randomUUID } from 'node:crypto';

import { counts, locked } from '../../shared/accounts/accountstatus.mjs';
import { reportMinor } from '../../shared/core/currency.mjs';
import { currencies, minor, ownedIn } from '../../shared/core/domain.mjs';
import { localDate } from '../../shared/core/period.mjs';
import { fail } from '../lib/errors.mjs';
import { kept } from '../lib/kept.mjs';
import { dayOf, lineOf } from '../lib/validate.mjs';

export const PLANNED_TRANSFERS_KEY = kept('planned-transfers-v1', 'plannedTransfers', validatePlannedTransfers);
const MAX_TRANSFERS = 100;
const MAX_NOTE = 120;
const LIMIT = 100000000000000n;

const dateOf = value => dayOf(value, 'Choose the day of the transfer.');
const noteOf = value => lineOf(value, MAX_NOTE, `Write a note of up to ${MAX_NOTE} characters.`, { optional: true });
const idOf = value => typeof value === 'string' && /^[\w:.-]{1,120}$/.test(value);
const amountOf = (value, currency) => {
  let units;
  try {
    units = minor(typeof value === 'string' ? value : '', currencies[currency]);
  } catch {
    throw fail('Enter the amount to move, above zero.');
  }
  if (units <= 0n || units > LIMIT) throw fail('Enter the amount to move, above zero.');
  return value;
};

/** A stored list is well-formed (also checked when a backup is restored). */
export function validatePlannedTransfers(value) {
  const bad = () => fail('Invalid planned transfers.');
  if (!Array.isArray(value) || value.length > MAX_TRANSFERS) throw bad();
  const ids = new Set();
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw bad();
    if (typeof item.id !== 'string' || !/^[\w-]{1,64}$/.test(item.id) || ids.has(item.id)) throw bad();
    ids.add(item.id);
    if (!idOf(item.from) || !idOf(item.to) || item.from === item.to || !Object.hasOwn(currencies, item.currency)) {
      throw bad();
    }
    try {
      if (dateOf(item.date) !== item.date || noteOf(item.note) !== item.note) throw bad();
      amountOf(item.amount, item.currency);
    } catch {
      throw bad();
    }
  }
  return value;
}

/**
 * Whether a transfer still lies ahead on a day: its day hasn't passed, or its account was locked then and it waits
 * for the opening day. A lock known only by its year has no such day.
 */
export function ahead(item, accounts, day) {
  if (item.date >= day) return true;
  const source = accounts.find(a => a.id === item.from);
  if (!source || !counts(source, day) || !locked(source, item.date)) return false;
  return locked(source, day) || source.availableOn === day;
}

/**
 * Planned transfers from `today` on, soonest first, valued in the reporting currency; one that can't be valued is
 * left out of the forecast and says so.
 */
export function upcomingTransfers(list, accounts, { currency, rates = null, today }) {
  const scale = 10 ** currencies[currency];
  const byId = new Map(accounts.map(a => [a.id, a]));
  const side = id => {
    const account = byId.get(id);
    // Hidden or closed since: it is no longer named, like an account that is gone.
    return account && counts(account, today) ? { id: account.id, name: account.name } : null;
  };
  return list
    .filter(item => ahead(item, accounts, today))
    .map(item => {
      // The day it can happen, when the account it leaves opens later than the day it was planned for.
      const source = byId.get(item.from);
      const waits = source && counts(source, today) && source.availableOn > item.date ? source.availableOn : null;
      return { item, waits, day: waits ?? item.date };
    })
    .sort((a, b) => a.day.localeCompare(b.day) || a.item.id.localeCompare(b.item.id))
    .map(({ item, waits }) => {
      const priced = [byId.get(item.from), byId.get(item.to)].find(a => a?.currency === item.currency);
      // The viewer's part on each side: an account owned in part moves only that share, taken before converting.
      const worth = amount => Number(reportMinor(amount, priced, { currency, rates })) / scale;
      const partOf = id => (byId.has(id) ? ownedIn(byId.get(id), item.amount, item.currency) : item.amount);
      let value = null;
      let leaves = null;
      let reaches = null;
      try {
        if (priced) [value, leaves, reaches] = [worth(item.amount), worth(partOf(item.from)), worth(partOf(item.to))];
      } catch {
        // no exchange rate for its currency
      }
      return {
        id: item.id,
        date: item.date,
        ...(waits ? { waits } : {}),
        amount: item.amount,
        currency: item.currency,
        value,
        out: leaves,
        in: reaches,
        from: side(item.from),
        to: side(item.to),
        note: item.note,
      };
    });
}

export function createPlannedTransfers(store) {
  const read = () => store.cache.get(PLANNED_TRANSFERS_KEY) ?? [];
  const write = list => store.cache.put(PLANNED_TRANSFERS_KEY, validatePlannedTransfers(list));
  // The page's own day decides what is already past; a day behind the server's is still fine.
  const pageDay = today => (typeof today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(today) ? today : localDate());
  // Past transfers go by the earlier of the page's day and the server's; no further grace, or yesterday's transfer
  // could pass for one waiting on a locked account.
  const current = today => {
    const server = localDate();
    const day = pageDay(today) < server ? pageDay(today) : server;
    const accounts = store.accounts().accounts;
    return read().filter(t => ahead(t, accounts, day));
  };
  return {
    /** Every stored transfer, as saved. */
    saved: read,
    /** Those still ahead, for a reader that changes nothing. */
    ahead: ({ today } = {}) => current(today),
    /** Drop transfers whose day has passed, as the forecast is read, so none passes for one waiting on a lock. */
    prune({ today } = {}) {
      const kept = current(today);
      if (kept.length < read().length) write(kept);
      return kept;
    },
    /** Plan a transfer between two accounts the person can see. The amount is in the leaving account's currency. */
    save({ from, to, date, amount, note, today } = {}) {
      const accounts = store.accounts().accounts.filter(a => counts(a));
      const leaving = accounts.find(a => a.id === from);
      const reaching = accounts.find(a => a.id === to);
      if (!leaving || !reaching) throw fail('Choose the two accounts of the transfer.');
      if (leaving.id === reaching.id) throw fail('Choose two different accounts.');
      const day = dateOf(date);
      const now = pageDay(today);
      if (day < now) throw fail('Choose today or a later day.');
      // Money can't leave a locked account before it opens, and a plan that waits would outlive its own day.
      if (locked(leaving, day)) {
        throw fail('That account is still locked on that day. Choose the day it opens, or a later one.');
      }
      const text = typeof amount === 'string' ? amount.replace(/\s/g, '').replace(',', '.') : amount;
      const item = {
        id: randomUUID(),
        from: leaving.id,
        to: reaching.id,
        date: day,
        amount: amountOf(text, leaving.currency),
        currency: leaving.currency,
        note: noteOf(note),
      };
      // The ones whose day has passed go as a new one is saved.
      const kept = current(now);
      if (kept.length >= MAX_TRANSFERS) throw fail(`Up to ${MAX_TRANSFERS} planned transfers; remove one first.`);
      write([...kept, item]);
      return { saved: item.id };
    },
    remove({ id } = {}) {
      write(read().filter(t => t.id !== id));
      return { removed: true };
    },
  };
}
