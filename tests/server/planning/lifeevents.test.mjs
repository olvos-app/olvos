// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Saving life events: their order, and which ones are refused.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createLifeEvents, validateLifeEvent, validateLifeEvents } from '../../../server/planning/lifeevents.mjs';
import { withStore } from '../../lib/store.mjs';

test('life events are added in year order, edited, removed and checked', async () => {
  await withStore(store => {
    const events = createLifeEvents(store);
    assert.deepEqual(events.get(), { events: [] });
    const child = events.save({
      name: 'A child',
      kind: 'monthly',
      year: 2028,
      years: 18,
      amount: 600,
      currency: 'EUR',
    }).event;
    const home = events.save({
      name: 'A home',
      kind: 'once',
      year: 2027,
      years: 5,
      amount: 60000,
      currency: 'EUR',
    }).event;
    assert.equal(home.years, 1, 'a one-off lasts one year whatever was sent');
    const pause = events.save({
      name: 'Career break',
      kind: 'pause',
      year: 2030,
      years: 2,
      amount: 999,
      currency: 'XXX',
    }).event;
    assert.equal(pause.amount, 0, 'a pause has no amount');
    assert.equal(pause.currency, undefined);
    assert.deepEqual(
      events.get().events.map(e => e.name),
      ['A home', 'A child', 'Career break'],
      'kept in year order',
    );
    events.save({ ...child, years: 20 });
    assert.equal(events.get().events.find(e => e.id === child.id).years, 20, 'edited in place');
    assert.throws(() => events.save({ ...child, id: 'gone' }), /no longer exists/);
    events.remove({ id: home.id });
    assert.equal(events.get().events.length, 2);
    assert.throws(() => events.remove({ id: home.id }), /no longer exists/);
    assert.doesNotThrow(
      () => validateLifeEvents(store.cache.get('planning-life-events-v1')),
      'what is stored passes the backup check',
    );
  });
});

test('malformed life events are refused', () => {
  const ok = { name: 'A child', kind: 'monthly', year: 2028, years: 18, amount: 600, currency: 'EUR' };
  for (const bad of [
    { ...ok, name: ' ' },
    { ...ok, name: 'x'.repeat(81) },
    { ...ok, kind: 'yearly' },
    { ...ok, year: 2028.5 },
    { ...ok, year: 1800 },
    { ...ok, years: 0 },
    { ...ok, years: 61 },
    { ...ok, amount: -1 },
    { ...ok, amount: Infinity },
    { ...ok, currency: 'XXX' },
    null,
    [],
  ]) {
    assert.throws(() => validateLifeEvent(bad), { status: 400 });
  }
  assert.throws(() => validateLifeEvents({ events: [{ ...ok }] }), /Invalid/, 'stored events need ids');
  assert.throws(
    () =>
      validateLifeEvents({
        events: [
          { ...ok, id: 'a' },
          { ...ok, id: 'a' },
        ],
      }),
    /Invalid/,
    'ids are unique',
  );
});
