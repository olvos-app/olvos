// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Taking a person out of the household: what they kept goes, and what they shared passes to the admin.
import { withoutPerson } from '../../shared/core/ownership.mjs';
import { THREADS_KEY } from '../assistant/assistant.mjs';
import { asViewer } from './viewer.mjs';

/** Removes a member with everything of theirs, all of it or nothing. */
export function removePerson({ agreement, auth, beneficiaries, store }, input) {
  return store.transaction(() => {
    const removed = auth.people.remove(input);
    beneficiaries.forget(input.id);
    agreement.forget(input.id);
    store.cache.removePerson(input.id);
    // What they owned passes to the admin, so nothing leaves the household's figures.
    const stored = store.allAccounts();
    asViewer(null, () => {
      if (stored.accounts.some(a => a.owners && input.id in a.owners)) {
        store.saveAccounts({ ...stored, accounts: stored.accounts.map(a => withoutPerson(a, input.id)) });
      }
      // The sources they connected become the admin's to manage, and their conversations with the assistant go.
      for (const connection of store.sources.list()) {
        if (connection.person === input.id) {
          const { person: _left, ...rest } = connection;
          store.sources.put(rest);
        }
      }
      const threads = store.cache.get(THREADS_KEY);
      if (threads?.threads?.some(t => t.person === input.id)) {
        store.cache.put(THREADS_KEY, { ...threads, threads: threads.threads.filter(t => t.person !== input.id) });
      }
    });
    return removed;
  });
}
