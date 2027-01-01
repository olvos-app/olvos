// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A payment added by hand (cash, a receipt): one row on an account no bank or broker feeds, so it can never be a second
// copy of a synced one. It is kept like an imported row, with its own evidence, and sorted by the household's rules;
// the account's balance stays the value last set for it. It can be corrected or deleted, which a source's row can't.
import { randomUUID } from 'node:crypto';

import { counts } from '../../shared/accounts/accountstatus.mjs';
import { CATEGORIES } from '../../shared/cashflow/categories.mjs';
import { currencies, dateValid, minor, toAmount } from '../../shared/core/domain.mjs';
import { addDays, localDate } from '../../shared/core/period.mjs';
import { asServer } from '../access/viewer.mjs';
import { cleanExpectBack } from '../cashflow/paybacks.mjs';
import { fail, refuse } from '../lib/errors.mjs';
import { createChanges } from '../storage/changes.mjs';
import { recordIdentity } from '../storage/history.mjs';

const KINDS = ['Expense', 'Income'];

/** Accounts a payment can be added to by hand: seen, counting today, and fed by no connection. */
export const handAccounts = (accounts, day = localDate()) =>
  accounts.filter(a => !a.source && counts(a, day) && ['Cash', 'Debt', 'Other'].includes(a.kind));

export function createHandEntry(store, categories, { changes = createChanges(store), today = () => localDate() } = {}) {
  /** The row, checked: an account that takes hand entries, a real date no later than tomorrow, an amount above 0. */
  function draft(input, id = randomUUID()) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('The payment could not be read.');
    if (store.accounts().demo) {
      throw fail('Start with your own data first: the sample workspace can’t hold real entries.', 409);
    }
    const account = handAccounts(store.accounts().accounts, today()).find(a => a.id === input.accountId);
    if (!account) throw fail('Choose an account you keep by hand.');
    // Tomorrow is allowed (a receipt from a later time zone); nothing older than ten years, as for a receipt read.
    const day = today();
    const oldest = `${Number(day.slice(0, 4)) - 10}${day.slice(4)}`;
    if (!dateValid(input.date) || input.date > addDays(day, 1) || input.date < oldest) {
      throw fail('Choose the day it was paid.');
    }
    const places = currencies[account.currency];
    let amount;
    try {
      amount = toAmount(minor(String(input.amount ?? '').trim(), places), places);
    } catch {
      throw fail(`Enter the amount in ${account.currency}, with at most ${places} decimals.`);
    }
    if (!(Number(amount) > 0)) throw fail('Enter an amount above 0.');
    // Money into a card or loan is a repayment, never income (the paying account's side is already a transfer).
    const chosen = KINDS.includes(input.kind) ? input.kind : 'Expense';
    const kind = account.kind === 'Debt' && chosen === 'Income' ? 'Transfer' : chosen;
    const description = typeof input.description === 'string' ? input.description.trim() : '';
    if (!description || description.length > 300) throw fail('Say what it was for, in up to 300 characters.');
    const note = typeof input.note === 'string' ? input.note.trim() : '';
    if (note.length > 500) throw fail('Keep the note under 500 characters.');
    const category = CATEGORIES.includes(input.category) ? input.category : 'Uncategorized';
    return {
      id,
      // Its own identity: two equal payments on one day are both real, so neither is taken for the other.
      externalId: `hand:${id}`,
      sourceEvidence: {
        externalId: `hand:${id}`,
        date: input.date,
        dateBasis: 'reported',
        amount: chosen === 'Expense' ? `-${amount}` : amount,
        currency: account.currency,
        origin: 'hand',
      },
      accountId: account.id,
      date: input.date,
      description,
      amount,
      kind,
      category,
      // Chosen in the form: the rules leave it alone, now and on a later correction.
      ...(category === 'Uncategorized' ? {} : { categoryManual: true }),
      ...(note ? { note } : {}),
    };
  }
  /** A payment someone typed here, as saved; anything a source or a file brought is refused. */
  function typed(id) {
    const row = store.transactions.get(String(id ?? ''));
    if (!row) throw fail('Transaction not found.', 404);
    if (row.sourceEvidence?.origin !== 'hand') throw fail('Only a payment added by hand can be changed or deleted.');
    return row;
  }
  /** Matched with another payment (a transfer, money paid back), whoever's account that one is in. A match set aside
   *  while its purchase is a transfer counts too: it comes back with the purchase. */
  function mustBeFree(row) {
    const matched =
      row.linkedTo ||
      row.refundOf ||
      row.refundWas ||
      asServer(() => store.transactions.all().some(t => (t.refundOf ?? t.refundWas) === row.id));
    if (matched) throw refuse('This payment is matched with another one. Undo the match first.', 'changed');
  }
  /** Takes the row and its evidence out, and puts the corrected one in, when there is one. */
  const replace = (row, next = null) =>
    changes.around({ kind: 'edit' }, () =>
      store.transaction(() => {
        const was = store.history.ensure('hand', row.accountId, 'Added by hand');
        store.history.removeRecord(was, 'ledger', recordIdentity('ledger', row.sourceEvidence));
        store.transactions.remove([row.id]);
        if (!next) return;
        const archive = store.history.ensure('hand', next.accountId, 'Added by hand');
        store.history.put(archive, 'ledger', next.sourceEvidence, { type: 'statement' });
        store.transactions.insert([next]);
      }),
    );
  return {
    /** The accounts that take a payment by hand, for the form. */
    accounts: () =>
      handAccounts(store.accounts().accounts, today()).map(a => ({
        id: a.id,
        name: a.name,
        kind: a.kind,
        currency: a.currency,
      })),
    /** Adds it, sorted by the rules unless a category was chosen; how many rows the same day and amount already have. */
    add(input) {
      const row = draft(input);
      const alike = store.transactions
        .all()
        .filter(t => t.accountId === row.accountId && t.date === row.date && t.amount === row.amount).length;
      changes.around({ kind: 'edit' }, () =>
        store.transaction(() => {
          const archive = store.history.ensure('hand', row.accountId, 'Added by hand');
          store.history.put(archive, 'ledger', row.sourceEvidence, { type: 'statement' });
          store.transactions.insert([row], { fresh: true });
        }),
      );
      if (row.category === 'Uncategorized') categories.apply();
      return { id: row.id, alike };
    },
    /**
     * Corrects its account, day, direction, amount or words. Its category, tags and note stay, unless money out became
     * money in (or a repayment), which the rules then sort anew.
     */
    change(input) {
      const row = typed(input?.id);
      const typedNow = draft({ ...input, note: row.note, category: undefined }, row.id);
      const moved = ['accountId', 'date', 'amount'].some(field => typedNow[field] !== row[field]);
      const sameKind = typedNow.kind === (row.originalKind ?? row.kind);
      if (moved || !sameKind) mustBeFree(row);
      if (row.splits && (typedNow.amount !== row.amount || !sameKind)) {
        throw refuse('This payment is split. Remove the split first, then change the amount.', 'changed');
      }
      const { accountId, date, amount, description, sourceEvidence } = typedNow;
      const { expectBack, ...rest } = row;
      const next = sameKind
        ? { ...rest, accountId, date, amount, description, sourceEvidence }
        : { ...typedNow, ...(row.tags ? { tags: row.tags } : {}), ...(row.addedAt ? { addedAt: row.addedAt } : {}) };
      if (expectBack && sameKind) {
        const { currency } = store.accounts().accounts.find(a => a.id === accountId);
        next.expectBack = cleanExpectBack(expectBack, next, currency);
      }
      replace(row, next);
      categories.apply();
      return { saved: true };
    },
    remove(input) {
      const row = typed(input?.id);
      mustBeFree(row);
      replace(row);
      return { removed: true };
    },
  };
}
