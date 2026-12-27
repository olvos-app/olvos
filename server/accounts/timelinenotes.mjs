// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Per-person notes on the net worth timeline saying why the line moved; they never change a total. Words a person
// wrote are never sent anywhere.
import { randomUUID } from 'node:crypto';

import { fail } from '../lib/errors.mjs';
import { kept } from '../lib/kept.mjs';
import { dayOf, lineOf } from '../lib/validate.mjs';

export const TIMELINE_NOTES_KEY = kept('timeline-notes-v1', 'timelineNotes', validateTimelineNotes);
const MAX_NOTES = 200;
const MAX_TEXT = 200;

const dateOf = value => dayOf(value, 'Choose a date for the note.');
const textOf = value => lineOf(value, MAX_TEXT, `Write a note of up to ${MAX_TEXT} characters.`);

/** A stored list is well-formed (also checked when a backup is restored). */
export function validateTimelineNotes(value) {
  if (!Array.isArray(value) || value.length > MAX_NOTES) throw fail('Invalid timeline notes.');
  const ids = new Set();
  for (const note of value) {
    if (!note || typeof note !== 'object' || Array.isArray(note)) throw fail('Invalid timeline notes.');
    if (typeof note.id !== 'string' || !/^[\w-]{1,64}$/.test(note.id) || ids.has(note.id)) {
      throw fail('Invalid timeline notes.');
    }
    ids.add(note.id);
    try {
      if (dateOf(note.date) !== note.date || textOf(note.text) !== note.text) throw fail('Invalid timeline notes.');
    } catch {
      throw fail('Invalid timeline notes.');
    }
  }
  return value;
}

export function createTimelineNotes(store) {
  const read = () => store.cache.get(TIMELINE_NOTES_KEY) ?? [];
  const write = list =>
    store.cache.put(TIMELINE_NOTES_KEY, validateTimelineNotes([...list].sort((a, b) => a.date.localeCompare(b.date))));
  return {
    list() {
      return { notes: read() };
    },
    /** Add a note, or change one (with its id). */
    save({ id, date, text } = {}) {
      const note = { id: typeof id === 'string' ? id : randomUUID(), date: dateOf(date), text: textOf(text) };
      const list = read();
      const known = list.some(n => n.id === note.id);
      if (typeof id === 'string' && !known) {
        throw fail('That note is no longer there.', 404);
      }
      if (!known && list.length >= MAX_NOTES) throw fail(`Up to ${MAX_NOTES} notes; remove one first.`);
      write(known ? list.map(n => (n.id === note.id ? note : n)) : [...list, note]);
      return { notes: read(), saved: note.id };
    },
    remove({ id } = {}) {
      write(read().filter(n => n.id !== id));
      return { notes: read() };
    },
  };
}
