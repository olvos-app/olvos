// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Notes and tags on a holding: limits, inheriting from the holding, and open gain by tag.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createHoldingNotes } from '../../../server/investments/holdingnotes.mjs';
import { fullExport } from '../../../server/storage/export.mjs';
import {
  cleanTags,
  emptyNotes,
  heldByTag,
  HOLDING_NOTES_KEY,
  NOTE_MAX,
  TAGS_MAX,
  tagsForTrade,
  tradeNoteKey,
  validateHoldingNotes,
  withNote,
} from '../../../shared/investments/holdingnotes.mjs';
import { withStore } from '../../lib/store.mjs';

test('tags are trimmed, kept once whatever the capitals, and limited', () => {
  assert.deepEqual(cleanTags(' Core, dividend ,core,,  long   term '), ['Core', 'dividend', 'long term']);
  assert.deepEqual(cleanTags(['a', 'A', ' b ']), ['a', 'b']);
  assert.deepEqual(cleanTags(undefined), []);
  assert.throws(() => cleanTags('x'.repeat(31)), /at most 30/);
  assert.throws(() => cleanTags(Array.from({ length: TAGS_MAX + 1 }, (_, i) => `t${i}`)), /at most 10 tags/);
  assert.throws(() => cleanTags([3]), /tag/);
});

test('a note is written, replaced and, left empty, removed', () => {
  let notes = withNote(
    emptyNotes(),
    {
      kind: 'holding',
      key: 'k1',
      note: '  Low fees, hold for decades. ',
      tags: 'core',
      symbol: 'exa',
      name: 'Example Fund',
    },
    '2026-10-01',
  );
  assert.deepEqual(notes.holdings.k1, {
    note: 'Low fees, hold for decades.',
    tags: ['core'],
    symbol: 'EXA',
    name: 'Example Fund',
    updatedOn: '2026-10-01',
  });
  notes = withNote(
    notes,
    { kind: 'trade', key: tradeNoteKey('a1', 't9'), note: 'Needed the cash.', symbol: 'EXB' },
    '2026-10-02',
  );
  assert.equal(notes.trades['a1:t9'].note, 'Needed the cash.');
  assert.deepEqual(notes.trades['a1:t9'].tags, []);
  validateHoldingNotes(notes);
  notes = withNote(notes, { kind: 'holding', key: 'k1', note: ' ', tags: [] }, '2026-10-03');
  assert.deepEqual(notes.holdings, {});
  assert.equal(Object.keys(notes.trades).length, 1, 'the other note stays');
});

test('what cannot be a note is refused with a sentence', () => {
  const save = input => withNote(emptyNotes(), input, '2026-10-01');
  assert.throws(() => save({ kind: 'other', key: 'k', note: 'x' }), /holding or a closed position/);
  assert.throws(() => save({ kind: 'holding', key: '', note: 'x' }), /holding or a closed position/);
  assert.throws(() => save({ kind: 'holding', key: 'k', note: 5 }), /text/);
  assert.throws(() => save({ kind: 'holding', key: 'k', note: 'x'.repeat(NOTE_MAX + 1) }), /at most 2000/);
  for (const bad of [
    null,
    [],
    {},
    { holdings: {}, trades: {}, more: 1 },
    { holdings: { k: { note: 'x' } }, trades: {} },
  ]) {
    assert.throws(() => validateHoldingNotes(bad), /Invalid holding notes/);
  }
  assert.throws(
    () => validateHoldingNotes({ holdings: { k: { note: 'x', tags: [''], updatedOn: '2026-10-01' } }, trades: {} }),
    /Invalid holding notes/,
  );
});

// Holding keys as shared/investments/instruments.mjs writes them.
const byIsin = JSON.stringify(['isin', 'Stock', 'XX0000000001']);
const byListing = JSON.stringify(['listing', 'Stock', 'XNAS', 'EXA', 'USD']);
const inOneSource = JSON.stringify(['source', 'a9', 'Stock', '', 'pos-1']);

test('a closed position counts under its own tags and those of the holding it was a position in', () => {
  let notes = withNote(
    emptyNotes(),
    { kind: 'holding', key: byIsin, tags: ['core', 'Dividend'], symbol: 'EXA' },
    '2026-10-01',
  );
  notes = withNote(
    notes,
    { kind: 'trade', key: tradeNoteKey('a1', 't1'), tags: ['dividend', 'rebalance'] },
    '2026-10-01',
  );
  assert.deepEqual(tagsForTrade(notes, { accountId: 'a1', externalId: 't1', holdingKey: byIsin }), [
    'dividend',
    'rebalance',
    'core',
  ]);
  assert.deepEqual(tagsForTrade(notes, { accountId: 'a1', externalId: 't2', holdingKey: 'other', symbol: 'exa' }), [
    'core',
    'Dividend',
  ]);
  assert.deepEqual(tagsForTrade(notes, { accountId: 'a2', externalId: 't1', symbol: 'EXZ' }), []);
  assert.deepEqual(tagsForTrade(notes, { accountId: 'a1', externalId: undefined, symbol: '' }), []);
  assert.deepEqual(tagsForTrade(null, { accountId: 'a1', externalId: 't1', symbol: 'EXA' }), []);
});

test('tags are not inherited across a derivative or when the symbol is ambiguous', () => {
  let notes = withNote(emptyNotes(), { kind: 'holding', key: byIsin, tags: ['core'], symbol: 'EXA' }, '2026-10-01');
  assert.deepEqual(tagsForTrade(notes, { accountId: 'a1', externalId: 't1', symbol: 'EXA', derivative: true }), []);
  assert.deepEqual(tagsForTrade(notes, { accountId: 'a1', externalId: 't1', holdingKey: byIsin, derivative: true }), [
    'core',
  ]);
  // A holding known only inside one source (a CFD, a leveraged position called a stock, or just unresolved) does not
  // lend its tags by symbol; it still does to its own closed positions.
  const scoped = withNote(
    emptyNotes(),
    { kind: 'holding', key: inOneSource, tags: ['punt'], symbol: 'EXA' },
    '2026-10-01',
  );
  assert.deepEqual(tagsForTrade(scoped, { accountId: 'a1', externalId: 't1', symbol: 'EXA' }), []);
  assert.deepEqual(tagsForTrade(scoped, { accountId: 'a9', externalId: 't1', holdingKey: inOneSource }), ['punt']);
  const elsewhere = JSON.stringify(['isin', 'Stock', 'XX0000000009']);
  assert.deepEqual(
    tagsForTrade(notes, { accountId: 'a1', externalId: 't1', holdingKey: elsewhere, symbol: 'EXA' }),
    [],
  );
  assert.deepEqual(tagsForTrade(notes, { accountId: 'a1', externalId: 't1', holdingKey: inOneSource, symbol: 'EXA' }), [
    'core',
  ]);
  notes = withNote(notes, { kind: 'holding', key: byListing, tags: ['income'], symbol: 'EXA' }, '2026-10-01');
  assert.deepEqual(tagsForTrade(notes, { accountId: 'a1', externalId: 't1', symbol: 'EXA' }), []);
  assert.deepEqual(tagsForTrade(notes, { accountId: 'a1', externalId: 't1', holdingKey: byListing, symbol: 'EXA' }), [
    'income',
  ]);
  validateHoldingNotes(notes);
});

test('a position and its holding may each have the most tags a note can: together they are all counted', () => {
  const ten = prefix => Array.from({ length: TAGS_MAX }, (_, i) => `${prefix}${i}`);
  let notes = withNote(emptyNotes(), { kind: 'holding', key: 'k1', tags: ten('h'), symbol: 'EXA' }, '2026-10-01');
  notes = withNote(
    notes,
    { kind: 'trade', key: tradeNoteKey('a1', 't1'), tags: [...ten('t').slice(1), 'H0'] },
    '2026-10-01',
  );
  const tags = tagsForTrade(notes, { accountId: 'a1', externalId: 't1', holdingKey: 'k1' });
  assert.equal(tags.length, 19, 'ten and ten, one shared whatever the capitals');
  assert.equal(tags.at(-1), 'h9');
});

test('held now by tag: value and open gain, with a holding whose gain is not reported said to be missing', () => {
  let notes = withNote(emptyNotes(), { kind: 'holding', key: 'a', tags: ['Core', 'income'] }, '2026-10-01');
  notes = withNote(notes, { kind: 'holding', key: 'b', tags: ['core'] }, '2026-10-01');
  notes = withNote(notes, { kind: 'holding', key: 'c', tags: ['punt'] }, '2026-10-01');
  notes = withNote(notes, { kind: 'holding', key: 'gone', tags: ['core'] }, '2026-10-01');
  const holdings = [
    { key: 'a', value: 1000, pnl: 100, positions: 1 },
    { key: 'b', value: 500, pnl: null, positions: 2 },
    // Added by hand: no positions from a source, but a value.
    { key: 'c', value: 50, pnl: null, positions: 0 },
    { key: 'gone', value: 0, pnl: 40, positions: 0 },
    { key: 'untagged', value: 9000, pnl: 1, positions: 1 },
  ];
  assert.deepEqual(heldByTag(holdings, notes), [
    { name: 'Core', count: 2, value: 1500, gain: 100, unknown: 1 },
    { name: 'income', count: 1, value: 1000, gain: 100, unknown: 0 },
    { name: 'punt', count: 1, value: 50, gain: 0, unknown: 1 },
  ]);
  assert.deepEqual(heldByTag(holdings, null), []);
});

test('saved per workspace, in the full export and the backup; a broken record reads as none', async () => {
  await withStore(store => {
    const notes = createHoldingNotes(store, { today: () => '2026-11-07' });
    assert.deepEqual(notes.list(), emptyNotes());
    const saved = notes.save({
      kind: 'holding',
      key: 'k1',
      note: 'World index, forever.',
      tags: 'core, index',
      symbol: 'exw',
    });
    assert.deepEqual(saved.holdings.k1.tags, ['core', 'index']);
    assert.equal(notes.list().holdings.k1.updatedOn, '2026-11-07');
    assert.throws(
      () => notes.save({ kind: 'holding', key: 'k2', note: 'x'.repeat(NOTE_MAX + 1) }),
      error => error.status === 400,
    );
    assert.throws(
      () => notes.save(null),
      error => error.status === 400,
    );
    assert.equal(fullExport(store).holdingNotes.holdings.k1.note, 'World index, forever.');
    assert.ok(store.backup.snapshot(true).cache.some(row => row.id === HOLDING_NOTES_KEY));
    store.cache.put(HOLDING_NOTES_KEY, { holdings: 'broken' });
    assert.deepEqual(notes.list(), emptyNotes());
  });
});
