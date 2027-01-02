// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What each sync, import, edit and undo changed: accounts' values and rows before and after, told apart as the money
// changing or Olvos learning more.
import { randomUUID } from 'node:crypto';

import { owned } from '../../shared/core/domain.mjs';
import { accountsFor } from '../../shared/core/ownership.mjs';
import { addDays, localDate } from '../../shared/core/period.mjs';
import { currentViewer } from '../access/viewer.mjs';
import { fail } from '../lib/errors.mjs';
import { isObject, isRecords, kept, putQuietly } from '../lib/kept.mjs';

export const CHANGES_KEY = kept(
  'changes-v1',
  'changes',
  v => isRecords(v, 'at') && v.every(c => isRecords(c.accounts)),
);
export const SEEN_KEY = kept('changes-seen-v1', 'changes', isObject);
const MAX_CHANGES = 500;
const KEEP_DAYS = 366;
// Rows dated within this many days of the write are new money; older ones fill in history.
const RECENT_DAYS = 7;
const CAUSES = new Set(['sync', 'import', 'edit', 'undo']);

/** An account as a change record keeps it: its own amount (whole, not anyone's share), never its rows. */
const accountState = a => ({
  amount: String(a.amount ?? '0'),
  asOf: a.asOf || null,
  kind: a.kind,
  currency: a.currency,
  name: a.name,
  unknown: Boolean(a.balanceUnknown),
  // Who may see it once it is gone.
  ...(a.owners ? { owners: a.owners } : {}),
  ...(a.share !== undefined ? { share: a.share } : {}),
});

/** The parts of the workspace a change record compares. Unscoped: a write can touch accounts the viewer doesn't see. */
function capture(store) {
  const accounts = new Map(store.allAccounts().accounts.map(a => [a.id, accountState(a)]));
  const rows = new Map();
  for (const row of store.transactions.index()) {
    let list = rows.get(row.accountId);
    if (!list) rows.set(row.accountId, (list = new Map()));
    list.set(row.id, row.date);
  }
  return { accounts, rows };
}

/** Whether two sides hold the same value: a new currency or kind changes what the same digits are worth. */
const sameValue = (a, b) =>
  a.amount === b.amount && a.unknown === b.unknown && a.currency === b.currency && a.kind === b.kind;
const side = ({ amount, asOf, unknown, currency, kind }) => ({ amount, asOf, unknown, currency, kind });

/** Each account that changed between two captures, or none. */
export function difference(before, after, today) {
  const recentFrom = addDays(today, -RECENT_DAYS);
  const ids = new Set([...before.accounts.keys(), ...after.accounts.keys()]);
  const accounts = [];
  for (const id of ids) {
    const was = before.accounts.get(id) ?? null;
    const now = after.accounts.get(id) ?? null;
    const oldRows = before.rows.get(id) ?? new Map();
    const newRows = after.rows.get(id) ?? new Map();
    let recent = 0;
    let history = 0;
    for (const [rowId, date] of newRows) {
      if (oldRows.has(rowId)) continue;
      if (date >= recentFrom) recent++;
      else history++;
    }
    let removed = 0;
    for (const rowId of oldRows.keys()) if (!newRows.has(rowId)) removed++;
    if (was && now && sameValue(was, now) && !recent && !history && !removed) continue;
    const latest = now ?? was;
    accounts.push({
      id,
      name: latest.name,
      kind: latest.kind,
      currency: latest.currency,
      ...(latest.owners ? { owners: latest.owners } : {}),
      ...(latest.share !== undefined ? { share: latest.share } : {}),
      before: was && side(was),
      after: now && side(now),
      rows: { recent, history, removed },
    });
  }
  return accounts;
}

/**
 * How one account's change reads: a new or removed account and a corrected past value are Olvos learning more; a value
 * as of a later date is the money changing. Sources date values by the day, so a sync's new value for the same day is
 * the money changing too; by hand, the same day is a correction, and so is a new currency or kind.
 */
export function kindOf(entry, cause = null) {
  if (!entry.before) return 'added';
  if (!entry.after) return 'removed';
  if (sameValue(entry.before, entry.after)) return 'rows';
  if (entry.before.currency !== entry.after.currency || entry.before.kind !== entry.after.kind) return 'corrected';
  const was = entry.before.asOf ?? '';
  const now = entry.after.asOf ?? '';
  return now > was || (cause?.kind === 'sync' && now === was) ? 'updated' : 'corrected';
}

export function validateChanges(value) {
  if (!Array.isArray(value) || value.length > MAX_CHANGES) throw fail('Invalid change log.');
  for (const change of value) {
    if (
      !change ||
      typeof change.id !== 'string' ||
      typeof change.at !== 'string' ||
      !CAUSES.has(change.cause?.kind) ||
      !Array.isArray(change.accounts)
    ) {
      throw fail('Invalid change log.');
    }
  }
  return value;
}

export function validateSeen(value) {
  if (!value || typeof value !== 'object' || (value.at !== null && typeof value.at !== 'string')) {
    throw fail('Invalid change log.');
  }
  return value;
}

export function createChanges(store, { now = () => new Date(), today = () => localDate(), logger = null } = {}) {
  const saved = () => store.cache.get(CHANGES_KEY) ?? [];

  /**
   * Runs a write and keeps what it changed. `cause` says what ran: `{ kind, source? }`, the source being the
   * connection's id. The write is synchronous, so no other write lands between the two looks and the record is this
   * write's alone. A write that throws, or changes nothing, leaves no record; recording never fails the write.
   */
  function around(cause, write) {
    const before = capture(store);
    const result = write();
    try {
      const accounts = difference(before, capture(store), today());
      if (accounts.length) {
        const from = addDays(today(), -KEEP_DAYS);
        const kept = saved().filter(c => c.at.slice(0, 10) >= from);
        store.cache.put(
          CHANGES_KEY,
          [{ id: randomUUID(), at: now().toISOString(), cause, accounts }, ...kept].slice(0, MAX_CHANGES),
        );
      }
    } catch (error) {
      logger?.warn('change_not_recorded', { error: error?.name ?? 'Error' });
    }
    return result;
  }

  /**
   * The changes the viewer can see, newest first: only accounts they see, each amount at their share today. Sources by
   * id; the page names them. `unseen` counts those after the viewer last looked.
   */
  function list({ limit = 50 } = {}) {
    const visible = new Map(store.accounts().accounts.map(a => [a.id, a]));
    const viewer = currentViewer();
    // A removed account is seen by whoever could see it before it went.
    const seenAs = entry =>
      visible.get(entry.id) ??
      (entry.after
        ? null
        : (accountsFor([{ id: entry.id, owners: entry.owners, share: entry.share }], viewer)[0] ?? null));
    const seen = store.cache.get(SEEN_KEY)?.at ?? null;
    const atShare = (account, entry, state) => {
      if (!state) return null;
      const { currency = entry.currency, kind = entry.kind } = state;
      return {
        asOf: state.asOf,
        amount: state.unknown ? null : owned({ currency, share: account.share }, state.amount),
        currency,
        accountKind: kind,
      };
    };
    const changes = [];
    for (const change of saved()) {
      const accounts = [];
      for (const entry of change.accounts) {
        const account = seenAs(entry);
        if (!account) continue;
        accounts.push({
          id: entry.id,
          name: account.name ?? entry.name,
          currency: entry.currency,
          accountKind: entry.kind,
          kind: kindOf(entry, change.cause),
          before: atShare(account, entry, entry.before),
          after: atShare(account, entry, entry.after),
          rows: entry.rows,
        });
      }
      if (accounts.length) changes.push({ id: change.id, at: change.at, cause: change.cause, accounts });
    }
    return {
      changes: changes.slice(0, Math.max(1, Math.min(limit, MAX_CHANGES))),
      seen,
      unseen: changes.filter(c => seen === null || c.at > seen).length,
    };
  }

  /** The viewer has looked: changes up to the newest one they could see stop counting as new. */
  function markSeen() {
    const newest = list({ limit: 1 }).changes[0]?.at ?? now().toISOString();
    putQuietly(store, SEEN_KEY, { at: newest });
    return list();
  }

  /** A new start (a whole workspace replaced, the sample loaded, everything removed): earlier changes no longer apply. */
  function forget() {
    store.cache.remove(CHANGES_KEY);
  }

  /** Whether an account of this id, here now or not, is in anyone's changes. */
  const knows = id => saved().some(change => change.accounts.some(entry => entry.id === id));
  return { around, list, markSeen, forget, knows };
}
