// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Recording values for assets you value by hand. Connected accounts report their own, so they're left alone.
import { recordedOn, withoutValuation, withValuation } from '../../shared/accounts/valuations.mjs';
import { currencies, minor } from '../../shared/core/domain.mjs';
import { fail, outdated, refuse } from '../lib/errors.mjs';

const LATEST_ZONE = 14 * 3_600_000;

export function createValuations(store) {
  /** `was`: the value the page read for that date (null when it read none), required; another one there refuses it. */
  function change(accountId, date, was, update) {
    store.transaction(() => {
      const meta = store.accounts();
      const account = meta.accounts.find(a => a.id === accountId);
      if (!account) throw fail('Account not found.', 404);
      if (account.source) throw fail('Connected accounts update themselves.');
      // A page or app that doesn't say what it read for that date can't be told from one that read nothing there.
      if (was === undefined) {
        throw outdated();
      }
      if (recordedOn(account, date) !== was) {
        throw refuse('This was changed elsewhere meanwhile. Nothing was saved.', 'changed');
      }
      try {
        store.saveAccounts({ ...meta, accounts: meta.accounts.map(a => (a.id === accountId ? update(account) : a)) });
      } catch (e) {
        throw fail(e.message);
      }
    });
  }
  return {
    // "Today" is the person's, not the server's: the latest calendar date anywhere is UTC+14.
    save({ accountId, date, amount, was, today = new Date(Date.now() + LATEST_ZONE).toISOString().slice(0, 10) }) {
      const text = String(amount ?? '')
        .trim()
        .replace(',', '.');
      if (date > today) throw fail('Use today or an earlier date.');
      change(accountId, date, was, account => {
        let cents;
        try {
          cents = minor(text, currencies[account.currency]);
        } catch {
          throw Error('Enter a value, e.g. 250000.');
        }
        if (cents < 0n) throw Error('Enter a value of zero or more.');
        return withValuation(account, { date, amount: text });
      });
    },
    remove({ accountId, date, was }) {
      change(accountId, date, was, account => withoutValuation(account, date));
    },
  };
}
