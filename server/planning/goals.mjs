// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Saved goals: a target amount, optionally by a date, followed through linked accounts or an amount kept by
// hand. "On track" compares progress with a steady path from the amount at the start to the target by the date.
import { randomUUID } from 'node:crypto';

import { counts } from '../../shared/accounts/accountstatus.mjs';
import { TRANSFER_CATEGORIES } from '../../shared/cashflow/categories.mjs';
import { convertMinor, reportMinor } from '../../shared/core/currency.mjs';
import {
  currencies,
  dateValid,
  minor,
  owned,
  ownedTransactions,
  settled,
  toAmount,
} from '../../shared/core/domain.mjs';
import { DAY, daysBetween, localDate } from '../../shared/core/period.mjs';
import { currentViewer } from '../access/viewer.mjs';
import { monthBegunLate } from '../cashflow/forecast.mjs';
import { withoutOneOffs } from '../cashflow/oneoffs.mjs';
import { fail, refuse } from '../lib/errors.mjs';
import { holds, kept } from '../lib/kept.mjs';

const KEY = kept('goals', 'goals', holds('goals'));
const MAX_GOALS = 100;
const TOLERANCE = 0.98; // a small dip below the path is not "behind"
const UNDO_MS = 5 * 60_000;
const QUIET_DAYS = 90; // an account nothing was spent from for this long holds savings
const today = () => localDate();

/** The order goals share an account in: the earliest date first (goals without one last), then the oldest goal. */
function inGoalOrder(list) {
  return list
    .map((goal, index) => ({ goal, index }))
    .sort(
      (a, b) =>
        (a.goal.date ?? '9999-12-31').localeCompare(b.goal.date ?? '9999-12-31') ||
        (a.goal.startedOn ?? '').localeCompare(b.goal.startedOn ?? '') ||
        a.index - b.index,
    )
    .map(({ goal }) => goal);
}

/**
 * What each goal has now, in its currency. A shared account is never counted twice: it fills goals in order, each
 * taking what it needs, the last taking the rest. `ordered`: already in priority order, else by date.
 */
export function goalAmounts(list, accounts, rates = null, { ordered: given = false } = {}) {
  const ordered = given ? list : inGoalOrder(list);
  const usedBy = new Map();
  for (const goal of ordered) {
    for (const id of new Set(goal.accountIds)) usedBy.set(id, [...(usedBy.get(id) ?? []), goal]);
  }
  // Account id → your share of it that no earlier goal has taken, in the account's currency (exact minor units).
  const unclaimed = new Map();
  const result = new Map();
  for (const goal of ordered) {
    if (!goal.accountIds.length) {
      result.set(goal.id, { amount: Number(goal.saved) || 0, complete: true, sharedWith: [] });
      continue;
    }
    const places = currencies[goal.currency];
    const target = minor(goal.target, places);
    const linked = accounts.filter(a => goal.accountIds.includes(a.id));
    let amount = 0n;
    let complete = linked.length === goal.accountIds.length;
    const sharedWith = new Set();
    for (const account of linked) {
      if (!counts(account)) continue; // hidden or closed: nothing in it counts toward the goal
      if (account.balanceUnknown) {
        complete = false; // no balance known yet: left out, as one without an exchange rate is
        continue;
      }
      const accountPlaces = currencies[account.currency];
      const available = unclaimed.get(account.id) ?? minor(owned(account), accountPlaces);
      let worth;
      try {
        worth = reportMinor(toAmount(available, accountPlaces), account, { currency: goal.currency, rates });
      } catch {
        complete = false; // no exchange rate for this account
        continue;
      }
      const goals = usedBy.get(account.id);
      for (const other of goals) if (other.id !== goal.id) sharedWith.add(other.name);
      const later = goals.indexOf(goal) < goals.length - 1;
      const need = target > amount ? target - amount : 0n;
      if (later && worth > need) {
        // Take only what's needed, and leave the rest of the account, in its own currency, for the next goal.
        amount += need;
        unclaimed.set(account.id, available - (available * need) / worth);
      } else {
        amount += worth;
        unclaimed.set(account.id, worth > 0n ? 0n : available);
      }
    }
    result.set(goal.id, { amount: Number(amount) / 10 ** places, complete, sharedWith: [...sharedWith] });
  }
  return result;
}

const amountNow = (goal, accounts, rates) => goalAmounts([goal], accounts, rates).get(goal.id);

/** A goal with its progress: share done, what's left, the steady path, status and the monthly amount needed. */
export function goalStatus(
  goal,
  accounts,
  { rates = null, now = today(), monthlyKept = null, keptAtMost = monthlyKept, has = null } = {},
) {
  const target = Number(goal.target);
  // `has`: this goal's amount when it shares accounts with other goals (see goalAmounts).
  const { amount, complete, sharedWith } = has ?? amountNow(goal, accounts, rates);
  const left = Math.max(0, target - amount);
  const remaining = goal.date ? daysBetween(now, goal.date) : null;
  let expected = null;
  let status = 'open';
  if (amount >= target) {
    status = 'reached';
  } else if (!complete) {
    // Part of what it holds isn't known: neither on track nor behind can be told, nor what is still needed.
    status = 'unknown';
  } else if (goal.date) {
    // Without a known start there is no path to be on: what is kept each month decides, below.
    const span = daysBetween(goal.startedOn, goal.date);
    const done = span > 0 ? Math.min(1, Math.max(0, daysBetween(goal.startedOn, now) / span)) : 1;
    expected = goal.startAmount === null ? null : goal.startAmount + (target - goal.startAmount) * done;
    if (remaining < 0) status = 'missed';
    else if (expected === null) status = keptAtMost === null ? 'unknown' : 'on-track';
    else status = amount >= expected * TOLERANCE ? 'on-track' : 'behind';
  }
  // The most it can still need a month: exactly that when all it holds is known.
  const monthlyMost = left > 0 && remaining !== null && remaining > 0 ? left / Math.max(1, remaining / 30.44) : null;
  const monthlyNeeded = complete ? monthlyMost : null;
  // The path alone can't see an impossible deadline: needing more than you keep each month is behind, however new.
  const stretch = monthlyNeeded !== null && keptAtMost !== null && monthlyNeeded > keptAtMost;
  if (stretch && status === 'on-track') status = 'behind';
  // `monthlyKept` leaves room for all a goal above, not fully known, could need: short only then is not known.
  const aheadUnknown = monthlyNeeded !== null && !stretch && monthlyKept !== null && monthlyNeeded > monthlyKept;
  if (aheadUnknown && status === 'on-track') status = 'unknown';
  return {
    ...goal,
    amount,
    complete,
    sharedWith,
    left,
    share: target ? Math.min(1, amount / target) : 0,
    expectedShare: expected === null || !target ? null : Math.min(1, expected / target),
    status,
    monthlyNeeded,
    monthlyMost,
    stretch,
    aheadUnknown,
    monthlyKept: keptAtMost === monthlyKept ? monthlyKept : null,
  };
}

/**
 * What's kept per month on average over the last six months with data, in `currency`; null without data, or when one of
 * those months has an amount with no exchange rate.
 */
export function averageKept(transactions, accounts, { currency, rates = null, now = today() }) {
  const byId = new Map(accounts.map(a => [a.id, a]));
  const scale = 10 ** currencies[currency];
  const months = new Map();
  for (const t of withoutOneOffs(ownedTransactions(transactions, accounts))) {
    if (t.date > now || (t.kind !== 'Income' && t.kind !== 'Expense') || !byId.has(t.accountId)) continue;
    const month = t.date.slice(0, 7);
    let value;
    try {
      value = Number(reportMinor(t.amount, byId.get(t.accountId), { currency, rates })) / scale;
    } catch {
      value = NaN; // the month is unknown, not without this payment
    }
    months.set(month, (months.get(month) ?? 0) + (t.kind === 'Income' ? value : -value));
  }
  // The month under way counts only when it is all there is: early in a month it would pull the average down.
  const running = now.slice(0, 7);
  const sorted = [...months].sort(([a], [b]) => b.localeCompare(a));
  const before = sorted.filter(([month]) => month < running);
  // Nor does the month the records began partway through, unless it is all there is.
  const begun = monthBegunLate(transactions);
  const whole = before.filter(([month]) => month !== begun);
  const finished = whole.length ? whole : before;
  const recent = (finished.length ? finished : sorted).slice(0, 6);
  if (!recent.length || recent.some(([, value]) => Number.isNaN(value))) return null;
  return Math.max(0, recent.reduce((s, [, v]) => s + v, 0) / recent.length);
}

/** What earlier goals need a month, in `currency`; null when one has no exchange rate to it. */
function neededBefore(claims, currency, rates) {
  const scale = 10 ** currencies[currency];
  try {
    return claims.reduce(
      (sum, claim) =>
        sum +
        (claim.currency === currency
          ? claim.amount
          : Number(convertMinor(claim.amount.toFixed(currencies[claim.currency]), claim.currency, currency, rates)) /
            scale),
      0,
    );
  } catch {
    return null;
  }
}

const dateKey = goal => goal.date ?? '9999-12-31';
/** Where a new goal goes: after the last goal due on or before it (undated counts as last), keeping a custom order. */
function insertByDate(list, goal) {
  const at = list.findLastIndex(g => dateKey(g) <= dateKey(goal)) + 1;
  return [...list.slice(0, at), goal, ...list.slice(at)];
}

export function createGoals(store) {
  const saved = () => store.cache.get(KEY) ?? {};
  // The goals in priority order: as the person arranged them, or by date until they do.
  const goals = () => {
    const { goals: list = [], ordered = false } = saved();
    return ordered ? list : inGoalOrder(list);
  };
  const write = list => store.cache.put(KEY, { goals: list, ordered: true });
  // The last removed goal, so a removal can be undone for a few minutes. Kept in memory only: never in a backup.
  let lastRemoved = null;
  return {
    /** Each goal with its progress in priority order: higher goals fill shared accounts and monthly saving first. */
    list({ rates } = {}) {
      const { accounts } = store.accounts();
      const transactions = store.transactions.all();
      const list = goals();
      const amounts = goalAmounts(list, accounts, rates, { ordered: true });
      // Every goal in a currency is measured against the same monthly saving.
      const keptIn = new Map();
      const claims = []; // what the goals above already need a month, each in its own currency
      return {
        goals: list.map(g => {
          if (!keptIn.has(g.currency)) {
            keptIn.set(g.currency, averageKept(transactions, accounts, { currency: g.currency, rates }));
          }
          const kept = keptIn.get(g.currency);
          const ahead = neededBefore(claims, g.currency, rates);
          const sure = neededBefore(
            claims.filter(claim => claim.known),
            g.currency,
            rates,
          );
          const keptAfter = needed => (kept === null || needed === null ? null : Math.max(0, kept - needed));
          const { monthlyMost, ...status } = goalStatus(g, accounts, {
            rates,
            has: amounts.get(g.id),
            monthlyKept: keptAfter(ahead),
            keptAtMost: keptAfter(ahead === null ? null : sure),
          });
          // A goal not fully known still has its claim on the saving, at its most: the ones below never look easier
          // for what couldn't be read.
          if (!g.planned && monthlyMost !== null) {
            claims.push({ currency: g.currency, amount: monthlyMost, known: status.complete });
          }
          return { ...status, neededAhead: ahead === sure ? ahead : null };
        }),
      };
    },
    /** Move a goal one place up or down the priority order. */
    move({ id, direction }) {
      const list = goals();
      const at = list.findIndex(g => g.id === id);
      if (at < 0) throw fail('Goal not found.', 404);
      const to = direction === 'up' ? at - 1 : direction === 'down' ? at + 1 : -1;
      if (to < 0 || to >= list.length) return { moved: false };
      const next = [...list];
      [next[at], next[to]] = [next[to], next[at]];
      write(next);
      return { moved: true };
    },
    /**
     * The account a new goal in `currency` most likely saves in, when exactly one fits: a cash account in that
     * currency with money in it, counted, in no other goal, and nothing spent from it lately (transfers aside). None
     * when several or none fit; the goal then keeps its amount by hand.
     */
    likelyAccounts({ currency } = {}) {
      const { accounts } = store.accounts();
      const taken = new Set(goals().flatMap(g => g.accountIds));
      const since = localDate(new Date(Date.now() - QUIET_DAYS * DAY));
      const spentFrom = new Set(
        store.transactions
          .all()
          .filter(
            t =>
              settled(t) &&
              t.date >= since &&
              t.date <= today() &&
              t.kind === 'Expense' &&
              !TRANSFER_CATEGORIES.has(t.category),
          )
          .map(t => t.accountId),
      );
      const fits = accounts.filter(
        a =>
          a.kind === 'Cash' &&
          a.currency === currency &&
          counts(a) &&
          minor(owned(a), currencies[a.currency]) > 0n &&
          !taken.has(a.id) &&
          !spentFrom.has(a.id),
      );
      return { accountIds: fits.length === 1 ? [fits[0].id] : [] };
    },
    /** Add a goal, or edit it when `id` is given (its start stays, so the path doesn't move). */
    save(input, { rates } = {}) {
      const name = String(input.name ?? '').trim();
      if (!name || name.length > 80) throw fail('Give the goal a name (up to 80 characters).');
      const currency = input.currency;
      if (!Object.hasOwn(currencies, currency)) throw fail('Choose a currency.');
      const amount = (value, message) => {
        const text = String(value ?? '0').trim() || '0';
        let parsed;
        try {
          parsed = minor(text, currencies[currency]);
        } catch {
          throw fail(message);
        }
        if (parsed < 0n) throw fail(message);
        return { text, parsed };
      };
      const target = amount(input.target, 'Enter the amount to reach.');
      if (target.parsed === 0n) throw fail('Enter the amount to reach.');
      const saved = amount(input.saved, 'Enter how much is saved so far.');
      const date = input.date || null;
      if (date && !dateValid(date)) throw fail('Choose a valid date.');
      const { accounts } = store.accounts();
      const accountIds = [...new Set(input.accountIds ?? [])];
      const usable = new Set(accounts.filter(a => a.kind !== 'Debt').map(a => a.id));
      if (accountIds.some(id => !usable.has(id))) throw fail('Choose accounts you own, not debts.');
      const list = goals();
      const existing = input.id ? list.find(g => g.id === input.id) : null;
      if (input.id && !existing) throw fail('Goal not found.', 404);
      if (!existing && list.length >= MAX_GOALS) throw fail('Goal limit reached.');
      // planned: paid from investments, so it comes out of the retirement plan instead of monthly saving.
      const goal = {
        name,
        target: target.text,
        currency,
        date,
        accountIds,
        saved: saved.text,
        planned: input.planned === true,
      };
      // A new goal starts its path from what it would have today, after the goals it shares accounts with.
      const id = randomUUID();
      const placed = existing ? null : insertByDate(list, { ...goal, id, startedOn: today() });
      const has = existing ? null : goalAmounts(placed, accounts, rates, { ordered: true }).get(id);
      // Not all of it known: no start, never a start of zero.
      const start = existing ?? { id, startedOn: today(), startAmount: has.complete ? has.amount : null };
      const next = { ...start, ...goal };
      write(existing ? list.map(g => (g.id === next.id ? next : g)) : placed.map(g => (g.id === id ? next : g)));
      return next;
    },
    remove({ id }) {
      const list = goals();
      const index = list.findIndex(g => g.id === id);
      if (index >= 0) lastRemoved = { goal: list[index], index, at: Date.now(), by: currentViewer()?.id ?? null };
      write(list.filter(g => g.id !== id));
      return { removed: true };
    },
    /**
     * Remove a goal made for the person (a suggestion applied), only while it is as it was made: one changed since in
     * Planning stays. Gone already: nothing to do.
     */
    unmake({ id, as }) {
      const found = goals().find(g => g.id === id);
      if (!found) return { removed: false };
      const sameAccounts = [...found.accountIds].sort().join('\n') === [...(as.accountIds ?? [])].sort().join('\n');
      const same =
        found.name === as.name &&
        found.target === as.target &&
        found.currency === as.currency &&
        (found.date ?? null) === (as.date ?? null) &&
        found.saved === as.saved &&
        !found.planned &&
        sameAccounts;
      if (!same) throw refuse('That goal was changed since. Remove it in Planning.', 'goal-changed');
      return this.remove({ id });
    },
    /** Put back the goal just removed, in its place and with its original start, within five minutes. */
    restore({ id }) {
      // Only the person who removed it puts it back (each person keeps their own goals).
      if (
        !lastRemoved ||
        lastRemoved.goal.id !== id ||
        lastRemoved.by !== (currentViewer()?.id ?? null) ||
        Date.now() - lastRemoved.at > UNDO_MS
      ) {
        throw fail('That removal can no longer be undone.', 409);
      }
      const list = goals();
      if (!list.some(g => g.id === id)) {
        const at = Math.min(lastRemoved.index, list.length);
        write([...list.slice(0, at), lastRemoved.goal, ...list.slice(at)]);
      }
      lastRemoved = null;
      return { restored: true };
    },
  };
}
