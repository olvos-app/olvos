// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Changes to the accounts: each says what it changes and what the page read, and is checked and written in one
// transaction. Short-lived undo puts back the whole workspace; a later financial change invalidates it.
import { createHash, randomUUID } from 'node:crypto';

import { changedSince, merged } from '../../shared/accounts/accountchanges.mjs';
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { currencies, minor } from '../../shared/core/domain.mjs';
import { asServer, currentViewer } from '../access/viewer.mjs';
import { fail, refuse } from '../lib/errors.mjs';
import { createChanges } from './changes.mjs';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const changed = () => refuse('This was changed elsewhere meanwhile. Nothing was saved.', 'changed');
const gone = () => refuse('This account was removed elsewhere meanwhile. Nothing was saved.', 'gone');
const switched = () => refuse('The sample was loaded or left elsewhere meanwhile. Nothing was saved.', 'switched');
const adminOnly = () => {
  if (currentViewer()?.role === 'member') throw fail('Only the household’s admin can do this.', 403);
};
const list = value => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some(item => !item || typeof item !== 'object')) throw fail('Invalid change.');
  return value;
};

/** What a page may set on an account (src/types.ts); anything else it sends is left out. */
const GIVEN = new Set([
  ...['id', 'name', 'institution', 'kind', 'type', 'currency', 'amount', 'asOf', 'fx', 'fxDate', 'fxProvider', 'logo'],
  ...['costBasisMethod', 'balanceBasis', 'loan', 'lockedUntil', 'availableOn', 'paidFrom', 'purchasesAsCredits'],
  ...['reserve', 'repaymentDay', 'creditLimit', 'unnamedCategory', 'share', 'owners', 'status', 'archivedOn'],
  ...['valuations', 'balanceUnknown', 'unknownFrom'],
]);

/**
 * What the server alone sets on an account stays as it is stored: which source fills it, and which account it is the
 * overdraft of. Both decide whose history and ownership it follows, so a page never gives them.
 */
function asLinked(given, stored) {
  const { valuations } = given;
  return {
    ...Object.fromEntries(Object.entries(given).filter(([key]) => GIVEN.has(key))),
    // A past value is a day and an amount, and nothing else a page sends with it.
    ...(Array.isArray(valuations) ? { valuations: valuations.map(v => ({ date: v?.date, amount: v?.amount })) } : {}),
    ...(stored?.source === undefined ? {} : { source: stored.source }),
    ...(stored?.overdraftOf === undefined ? {} : { overdraftOf: stored.overdraftOf }),
  };
}

const fits = (amount, currency) => {
  try {
    return minor(amount, currencies[currency]) >= 0n;
  } catch {
    return false;
  }
};
/** Past values a page adds or changes, or puts under another currency, are amounts of the account's currency. */
function checkPastValues(account, stored) {
  const { valuations, currency } = account;
  if (!Array.isArray(valuations)) return;
  const before = stored?.currency === currency ? new Set((stored.valuations ?? []).map(v => v.amount)) : new Set();
  if (valuations.every(v => typeof v?.amount !== 'string' || before.has(v.amount) || fits(v.amount, currency))) return;
  throw fail(
    stored && stored.currency !== currency
      ? `Its past values are in ${stored.currency} and don’t fit ${currency}. Remove them first, or add another account.`
      : 'Enter a valid amount with the correct currency precision.',
  );
}

/** An account kept when the sample goes no longer names one of its accounts as what its loan pays for. */
const withoutLinkTo = (account, ids) => {
  if (!ids.has(account.loan?.linkedAssetId)) return account;
  const { linkedAssetId: _gone, ...loan } = account.loan;
  return { ...account, loan };
};

export function createWorkspaceEdits(store, { now = () => Date.now(), changes = createChanges(store) } = {}) {
  const accountsRevision = () =>
    createHash('sha256').update(JSON.stringify(store.accounts().accounts)).digest('base64url');
  /** Are these accounts' rows as the page read them (`rows`: account id to revision)? */
  const rowsSeen = (rows, ids) =>
    ids.every(id => typeof rows?.[id] === 'string' && rows[id] === store.transactions.revision(id));
  let last = null;
  let timer;
  const clear = () => {
    clearTimeout(timer);
    last = null;
  };

  /**
   * { demo, add: [account], change: [{ was, now }], remove: [was], all? }: `was` is the account as the page read it.
   * `all`: what is removed is every account the page showed, so one it didn't know about refuses it. Removing an account
   * needs `rows`, its rows' revision as the page read it (`/api/workspace/rows`): a row added, changed or removed since
   * refuses it. Everything is checked first; what it returns writes it.
   */
  function check(input) {
    const add = list(input?.add).map(account => asLinked(account));
    const change = list(input?.change);
    const remove = list(input?.remove);
    list(change.flatMap(c => [c.was, c.now]));
    if (change.some(({ was, now }) => was.id !== now.id)) throw fail('Invalid change.');
    const named = [...add, ...remove, ...change.map(c => c.now)].map(a => a.id);
    if (new Set(named).size !== named.length || typeof input.demo !== 'boolean') throw fail('Invalid change.');
    const { demo, accounts: stored } = store.allAccounts();
    const storedIds = new Set(stored.map(a => a.id));
    const seen = new Map(store.accounts().accounts.map(a => [a.id, a]));
    const next = new Map();
    for (const { was, now } of change) {
      const current = seen.get(was.id);
      if (!current) throw gone();
      const account = merged(was, now, current);
      if (!account) throw changed();
      // Its rows are in the currency it had: under another they would be relabelled, not converted.
      if (account.currency !== current.currency && store.transactions.forAccount(was.id).length) {
        throw fail(
          `This account has payments in ${current.currency}, so its currency can’t change. Add another account.`,
        );
      }
      next.set(was.id, asLinked(account, current));
    }
    // One already removed elsewhere needs nothing more.
    const removed = remove.filter(was => seen.has(was.id));
    for (const was of removed) {
      const current = seen.get(was.id);
      if (changedSince(was, current)) throw changed();
      const me = currentViewer();
      if (me?.role === 'member' && current.owners?.[me.id] !== 100) {
        throw fail('Only the household’s admin can delete this account.', 403);
      }
    }
    // Meant for the sample, or for real data, that is no longer here.
    if (demo !== input.demo) throw switched();
    // The sample holds no real entries: a new account waits for Start with my own data (imports and holdings too).
    if (demo && add.length) {
      throw fail('Start with your own data first: the sample workspace can’t hold real entries.', 409);
    }
    if (add.some(a => storedIds.has(a.id))) throw changed();
    const filled = new Set(asServer(() => store.sources.list()).flatMap(c => Object.values(c.accountMappings ?? {})));
    // An id of its own: what is kept about an account since removed would otherwise come to this one.
    if (add.some(a => !/^[\w-]{1,120}$/.test(String(a.id)) || changes.knows(a.id) || filled.has(a.id))) {
      throw fail('Invalid change.');
    }
    for (const account of [...add, ...next.values()]) checkPastValues(account, seen.get(account.id));
    // A loan names an account its owner can see; one they can't is answered as one that isn't there.
    for (const account of [...add, ...next.values()]) {
      const linked = account.loan?.linkedAssetId;
      if (linked === undefined || linked === seen.get(account.id)?.loan?.linkedAssetId) continue;
      if (!seen.has(linked) && !add.some(a => a.id === linked)) throw fail('Choose an account you have for this loan.');
    }
    if (input.all === true && removed.length !== seen.size) throw changed();
    if (
      !rowsSeen(
        input.rows,
        removed.map(a => a.id),
      )
    ) {
      throw changed();
    }
    return () =>
      store.saveAccounts(
        { accounts: [...[...seen.values()].map(a => next.get(a.id) ?? a), ...add] },
        { remove: removed.map(a => a.id) },
      );
  }
  /** Writes a checked change, and keeps what undoes it (the admin's: undo puts back everyone's accounts). */
  function undoable(write) {
    if (currentViewer()?.role === 'member') {
      write();
      return null;
    }
    const before = store.getAll();
    write();
    const token = randomUUID();
    clear();
    last = {
      token,
      before,
      after: hash(store.getAll()),
      expires: now() + 5 * 60000,
      generation: store.generation(),
    };
    timer = setTimeout(clear, 5 * 60000);
    timer.unref();
    return token;
  }

  return {
    clear,
    /** The revision of each account's rows the viewer sees (`ids`, or all of them), for a page to delete with. */
    rows(ids) {
      const seen = store.accounts().accounts.map(a => a.id);
      const asked = ids?.length ? seen.filter(id => ids.includes(id)) : seen;
      return Object.fromEntries(asked.map(id => [id, store.transactions.revision(id)]));
    },
    /** The accounts the viewer sees, as one short revision: what a reset or leaving the sample is checked against. */
    accounts: accountsRevision,
    /** Makes the change and returns the token that undoes it; null for a member (undo puts back everyone's accounts). */
    change(input) {
      return changes.around({ kind: 'edit' }, () => store.transaction(() => undoable(check(input))));
    },
    /**
     * Starting with an empty workspace, in one step: every account the page read (`accounts`, their revision) goes, with
     * its rows, or nothing does. In the sample, it is left too. `rows` as the page read them; any change refuses it.
     */
    reset(input) {
      adminOnly();
      return store.transaction(() => {
        const all = store.allAccounts();
        const { accounts } = store.accounts();
        if (typeof input?.demo !== 'boolean' || typeof input.accounts !== 'string') throw fail('Invalid change.');
        if (input.demo !== all.demo) throw switched();
        if (
          input.accounts !== accountsRevision() ||
          !rowsSeen(
            input.rows,
            accounts.map(a => a.id),
          )
        ) {
          throw changed();
        }
        // Checked once, above: what a member may delete doesn't apply, a reset is the admin's.
        if (!all.demo) {
          changes.forget();
          return undoable(() => store.saveAccounts({ accounts: [] }, { remove: accounts.map(a => a.id) }));
        }
        if (accounts.length < all.accounts.length) {
          throw refuse('Show the whole household first: others have accounts here.', 'hidden');
        }
        store.save({ version: 1, demo: false, accounts: [], transactions: [] });
        changes.forget();
        store.cache.removeSampleWork();
        clear();
        return null;
      });
    },
    undo(token) {
      return changes.around({ kind: 'undo' }, () =>
        store.transaction(() => {
          if (!last || last.token !== token || last.expires < now() || last.generation !== store.generation()) {
            throw fail('This undo expired. Review the current account values.', 409);
          }
          if (hash(store.getAll()) !== last.after) {
            throw Object.assign(
              new Error(
                'Your financial data changed after this edit. Undo would replace newer data, so it was stopped.',
              ),
              {
                status: 409,
              },
            );
          }
          store.save(last.before);
          clear();
          return store.accounts();
        }),
      );
    },
    /**
     * Leaving the sample for one's own data: its accounts go, with their rows; an account someone added stays. Only the
     * sample the page read (`accounts`, their revision, and their `rows`); already left, nothing happens.
     */
    leaveSample(input) {
      adminOnly();
      store.transaction(() => {
        const all = store.allAccounts();
        if (!all.demo) return;
        const { accounts } = store.accounts();
        if (accounts.length < all.accounts.length) {
          throw refuse('Show the whole household first: others have accounts here.', 'hidden');
        }
        if (
          input?.accounts !== accountsRevision() ||
          !rowsSeen(
            input.rows,
            accounts.map(a => a.id),
          )
        ) {
          throw changed();
        }
        const sample = new Set(demoWorkspace().accounts.map(a => a.id));
        const kept = all.accounts.filter(a => !sample.has(a.id)).map(a => withoutLinkTo(a, sample));
        store.endSample(kept, [...sample]);
        store.cache.removeSampleWork();
        clear();
      });
    },
    /** Loading the sample, into an empty workspace only; when it is already here, nothing happens. */
    loadSample() {
      adminOnly();
      store.transaction(() => {
        const all = store.getAll();
        if (all.demo) return;
        if (all.accounts.length || all.transactions.length) {
          throw refuse('There is already data here. Nothing was replaced.', 'notEmpty');
        }
        store.save(demoWorkspace());
        changes.forget();
        clear();
      });
    },
    /** A whole document in place of everything: only as a deliberate replacement, and the admin's. */
    replace(input) {
      if (input?.confirm !== 'REPLACE') throw fail('Send confirm: "REPLACE" to replace everything. Nothing was saved.');
      store.transaction(() => {
        store.replaceAll(input.workspace);
        changes.forget();
        clear();
      });
    },
  };
}
