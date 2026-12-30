// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Whose the planning figures, synced choices and recent lookups kept in this browser are: one entry names the server
// and the person signed in there. Copies are read and sent only for that person, and removed when someone else is found signed in.
// Storage is passed in (the browser's localStorage), so this can be tested without a browser.
import { SYNCED_PREFERENCES } from '../../shared/app/preferences.mjs';
import { ADMIN_ID } from '../../shared/core/ownership.mjs';

/** The entry naming whose the copies are. Outside the olvos- names, so erasing or restoring leaves it as it is. */
export const KEPT_FOR = 'olvos:kept-for';
const PERSONAL = new Set([
  ...SYNCED_PREFERENCES,
  'olvos-planning',
  'olvos-planning-data',
  'olvos-preferences-unsaved',
  'olvos-preferences-seen',
  // The assets this person looked up on Markets (see nameRecent for lists kept before they were named).
  'olvos-markets-recent',
]);
/** A key holding one person's planning figures, synced choices or recent lookups. */
export const personal = key => PERSONAL.has(key);
/** Whose copies: a person on a server. With sign-in off (`person` null) that is the admin, as when signed in. */
export const whose = (server, person) => `${server}\n${person ?? ADMIN_ID}`;

/**
 * Takes the copies in `storage` for `now`. Anyone else's are removed unread; so are unnamed ones (kept before copies
 * were named), unless sign-in is off (`adopt`), where they were the admin's. True when any were removed.
 */
export function take(storage, now, { adopt = false } = {}) {
  const kept = storage.getItem(KEPT_FOR);
  if (kept === now) return false;
  let removed = false;
  if (kept !== null || !adopt) {
    const keys = [];
    for (let i = 0; i < storage.length; i++) keys.push(storage.key(i));
    for (const key of keys.filter(personal)) {
      storage.removeItem(key);
      removed = true;
    }
    // No longer theirs, even if the next line can't write a new name.
    storage.removeItem(KEPT_FOR);
  }
  storage.setItem(KEPT_FOR, now);
  return removed;
}

/** Marks that the recent lookups here name whose they are; unnamed ones are removed once, unread. */
export const RECENT_NAMED = 'olvos:recent-named';
const RECENT = 'olvos-markets-recent';
/** Removes recent lookups kept before they were named, once. True when the marker was missing. */
export function nameRecent(storage) {
  try {
    if (storage.getItem(RECENT_NAMED) !== null) return false;
    storage.removeItem(RECENT);
    storage.setItem(RECENT_NAMED, '1');
    return true;
  } catch {
    // Storage that can't be read or written holds no list to remove.
    return false;
  }
}

/** Removes every person's copies and the entry naming whose they were: signing out leaves nothing of theirs behind. */
export function forget(storage) {
  try {
    const keys = [];
    for (let i = 0; i < storage.length; i++) keys.push(storage.key(i));
    for (const key of keys.filter(personal)) storage.removeItem(key);
    storage.removeItem(KEPT_FOR);
    storage.removeItem(RECENT_NAMED);
  } catch {
    // Storage that can't be read or written holds nothing to remove.
  }
}

// Whose this page is: unknown until the sign-in state is read.
let here;
// Storage that can't be written can't be named either; once emptied it holds nothing for anyone else.
let unnamed = false;
/** Who this page's copies are for is known. */
export const known = () => here !== undefined;
/** The copies in `storage` are this page's person's. */
export function ours(storage) {
  if (here === undefined) return false;
  try {
    const owner = storage.getItem(KEPT_FOR);
    return owner === here || (owner === null && unnamed);
  } catch {
    return true;
  }
}
/** A stored value, or null when it is a person's copy and not this page's person's (or that isn't known yet). */
export function keptValue(storage, key) {
  if (personal(key) && !ours(storage)) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}
/**
 * The choices of this browser itself, for a backup: the olvos- names that are no one's copies. A person's synced
 * choices and planning figures are not among them: the server's backup holds them already, under each person's name.
 */
export function deviceChoices(storage) {
  const choices = {};
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith('olvos-') && !personal(key)) choices[key] = storage.getItem(key);
    }
  } catch {
    // Storage that can't be read holds no choices to keep.
  }
  return choices;
}
/**
 * Takes this page’s copies for `now`, after `confirm(now)` asks the server who is signed in; otherwise they stay,
 * unread. True when any were removed.
 */
export async function claim(storage, now, { adopt = false, confirm }) {
  here = now;
  unnamed = false;
  let kept;
  try {
    kept = storage.getItem(KEPT_FOR);
    if (kept === now) return false;
  } catch {
    return false;
  }
  if (kept !== null || !adopt) {
    const agreed = await confirm(now).catch(() => false);
    if (!agreed || here !== now) return false;
  }
  try {
    return take(storage, now, { adopt });
  } catch {
    unnamed = true;
    return false;
  }
}
