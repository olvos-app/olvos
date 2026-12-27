// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Notes on the net worth timeline: added, changed, removed, kept in date order, checked, each person's own.
// Synthetic values only.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asViewer } from '../../../server/access/viewer.mjs';
import {
  createTimelineNotes,
  TIMELINE_NOTES_KEY,
  validateTimelineNotes,
} from '../../../server/accounts/timelinenotes.mjs';
import { withStore } from '../../lib/store.mjs';

async function setup(fn) {
  await withStore(async store => {
    await fn(store);
  });
}

test('a note is added, kept in date order, changed and removed', () =>
  setup(store => {
    const notes = createTimelineNotes(store);
    assert.deepEqual(notes.list(), { notes: [] });
    const later = notes.save({ date: '2026-09-01', text: '  Synthetic   flat bought ' });
    const earlier = notes.save({ date: '2026-03-15', text: 'Synthetic job change' });
    assert.deepEqual(
      earlier.notes.map(n => [n.date, n.text]),
      [
        ['2026-03-15', 'Synthetic job change'],
        ['2026-09-01', 'Synthetic flat bought'],
      ],
    );
    const changed = notes.save({ id: later.saved, date: '2026-01-10', text: 'Synthetic flat reserved' });
    assert.equal(changed.notes.length, 2);
    assert.deepEqual(changed.notes[0], { id: later.saved, date: '2026-01-10', text: 'Synthetic flat reserved' });
    assert.deepEqual(
      notes.remove({ id: later.saved }).notes.map(n => n.text),
      ['Synthetic job change'],
    );
    // Changing a note that has gone says so, and adds nothing.
    assert.throws(() => notes.save({ id: later.saved, date: '2026-01-10', text: 'Gone' }), /no longer there/);
    assert.equal(notes.list().notes.length, 1);
  }));

test('a note needs a real date and some words; anything else is refused', () =>
  setup(store => {
    const notes = createTimelineNotes(store);
    for (const date of ['', '2026-02-30', '26-01-01', '2026-1-1', null, 20260101, '1969-12-31', '2101-01-01']) {
      assert.throws(() => notes.save({ date, text: 'x' }), /date/);
    }
    for (const text of ['', '   ', null, 5, 'x'.repeat(201)]) {
      assert.throws(() => notes.save({ date: '2026-01-01', text }), /note/);
    }
    for (const bad of [
      null,
      {},
      [null],
      [{ id: 'a', date: '2026-01-01' }],
      [{ id: 'a', date: 'soon', text: 'x' }],
      [{ id: 'a b', date: '2026-01-01', text: 'x' }],
      [
        { id: 'a', date: '2026-01-01', text: 'x' },
        { id: 'a', date: '2026-01-02', text: 'y' },
      ],
      [{ id: 'a', date: '2026-01-01', text: ' untrimmed ' }],
    ]) {
      assert.throws(() => validateTimelineNotes(bad), /Invalid timeline notes/);
    }
    for (let i = 0; i < 200; i++) notes.save({ date: '2026-01-01', text: `Note ${i}` });
    assert.throws(() => notes.save({ date: '2026-01-01', text: 'One too many' }), /Up to 200/);
    assert.equal(store.cache.get(TIMELINE_NOTES_KEY).length, 200);
  }));

test('in a household each person keeps their own notes', () =>
  setup(store => {
    const notes = createTimelineNotes(store);
    notes.save({ date: '2026-05-01', text: 'The admin’s note' });
    asViewer({ id: 'sam', role: 'member', mode: 'me' }, () => {
      assert.deepEqual(notes.list().notes, []);
      notes.save({ date: '2026-06-01', text: 'Sam’s note' });
      assert.deepEqual(
        notes.list().notes.map(n => n.text),
        ['Sam’s note'],
      );
    });
    assert.deepEqual(
      notes.list().notes.map(n => n.text),
      ['The admin’s note'],
    );
  }));
