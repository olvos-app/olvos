// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Notes and tags on holdings and closed positions (shared/investments/holdingnotes.mjs), saved with the workspace. Each person
// keeps their own (store.mjs, PERSONAL). Words a person wrote: never sent anywhere, never read by a price lookup.
import { localDate } from '../../shared/core/period.mjs';
import { emptyNotes, HOLDING_NOTES_KEY, withNote } from '../../shared/investments/holdingnotes.mjs';

export function createHoldingNotes(store, { today = () => localDate() } = {}) {
  const current = () => store.cache.get(HOLDING_NOTES_KEY) ?? emptyNotes();
  return {
    list: current,
    /** Writes one note (or clears it when left empty) and answers with all of them. */
    save(input) {
      const next = withNote(current(), input ?? {}, today());
      store.cache.put(HOLDING_NOTES_KEY, next);
      return next;
    },
  };
}
