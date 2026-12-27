// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Values entered over time for a manual asset: one a day, and removing or back-dating one.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createValuations } from '../../../server/accounts/valuations.mjs';
import { fullExport } from '../../../server/storage/export.mjs';
import { valueOn, withoutValuation, withValuation } from '../../../shared/accounts/valuations.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

const home = {
  id: 'h',
  name: 'Flat',
  institution: 'Manual',
  kind: 'Property',
  currency: 'EUR',
  amount: '200000.00',
  asOf: '2025-01-15',
  fx: '1',
  fxDate: '2025-01-15',
};

test('the first update keeps the value it replaces', () => {
  const a = withValuation(home, { date: '2026-01-15', amount: '230000.00' });
  assert.deepEqual(
    a.valuations.map(v => v.amount),
    ['200000.00', '230000.00'],
  );
  assert.deepEqual([a.amount, a.asOf], ['230000.00', '2026-01-15']);
});

test('a past value doesn’t change what it’s worth now', () => {
  const a = withValuation(home, { date: '2024-06-01', amount: '190000.00' });
  assert.deepEqual([a.amount, a.asOf], ['200000.00', '2025-01-15']);
  assert.equal(a.valuations[0].date, '2024-06-01');
});

test('one value per day, and a direct edit isn’t lost', () => {
  const a = withValuation(home, { date: '2026-01-15', amount: '230000.00' });
  assert.equal(withValuation(a, { date: '2026-01-15', amount: '231000.00' }).valuations.length, 2);
  const edited = { ...a, amount: '240000.00', asOf: '2026-02-01' };
  const next = withValuation(edited, { date: '2026-03-01', amount: '250000.00' });
  assert.deepEqual(
    next.valuations.map(v => v.amount),
    ['200000.00', '230000.00', '240000.00', '250000.00'],
  );
});

test('a value holds until the next, with nothing invented between', () => {
  const a = withValuation(withValuation(home, { date: '2025-07-01', amount: '210000.00' }), {
    date: '2026-01-15',
    amount: '230000.00',
  });
  assert.equal(valueOn(a, '2024-01-01'), '200000.00', 'before the first, the earliest stands in');
  assert.equal(valueOn(a, '2025-06-30'), '200000.00');
  assert.equal(valueOn(a, '2025-07-01'), '210000.00');
  assert.equal(valueOn(a, '2025-12-31'), '210000.00');
  assert.equal(valueOn(a, '2026-06-01'), '230000.00');
  assert.equal(valueOn(home, '2020-01-01'), '200000.00', 'no history: the one value it has');
});

test('removing the latest brings back the one before; the last can’t go', () => {
  const a = withValuation(home, { date: '2026-01-15', amount: '230000.00' });
  const back = withoutValuation(a, '2026-01-15');
  assert.deepEqual([back.amount, back.asOf], ['200000.00', '2025-01-15']);
  assert.throws(() => withoutValuation(back, '2025-01-15'), /at least one/);
});

test('saving: manual assets only, valid values, no future dates, and part of the data export', async () => {
  await withStore(store => {
    const linked = {
      ...home,
      id: 'c',
      source: { providerId: 'x', connectionId: 'y', externalAccountId: 'z', asOf: '2026-01-01T00:00:00Z' },
    };
    store.save({ ...emptyWorkspace(), accounts: [home, linked], transactions: [] });
    const valuations = createValuations(store);
    assert.throws(
      () => valuations.save({ accountId: 'h', date: '2026-01-01', amount: 'abc', was: null, today: '2026-02-01' }),
      /Enter a value/,
    );
    assert.throws(
      () => valuations.save({ accountId: 'h', date: '2026-01-01', amount: '-1', was: null, today: '2026-02-01' }),
      /zero or more/,
    );
    assert.throws(
      () => valuations.save({ accountId: 'h', date: '2026-03-01', amount: '1', today: '2026-02-01' }),
      /earlier/,
    );
    assert.throws(
      () => valuations.save({ accountId: 'none', date: '2026-01-01', amount: '1', today: '2026-02-01' }),
      /not found/,
    );
    valuations.save({ accountId: 'h', date: '2026-01-01', amount: '230000,50', was: null, today: '2026-02-01' });
    assert.equal(store.accounts().accounts[0].amount, '230000.50');
    assert.equal(fullExport(store).accounts[0].valuations.length, 2);
    valuations.remove({ accountId: 'h', date: '2026-01-01', was: '230000.50' });
    assert.equal(store.accounts().accounts[0].amount, '200000.00');
    assert.throws(
      () => valuations.save({ accountId: 'c', date: '2026-01-01', amount: '1', today: '2026-02-01' }),
      /update themselves/,
    );
  });
});

test('today in the person’s time zone is accepted while the server is still on yesterday', async () => {
  await withStore(store => {
    store.save({ ...emptyWorkspace(), accounts: [home], transactions: [] });
    const valuations = createValuations(store);
    const tomorrowUtc = new Date(Date.now() + 10 * 3_600_000).toISOString().slice(0, 10);
    valuations.save({ accountId: 'h', date: tomorrowUtc, amount: '250000', was: null });
    assert.equal(store.accounts().accounts[0].asOf, tomorrowUtc);
    assert.throws(() => valuations.save({ accountId: 'h', date: '2999-01-01', amount: '1' }), /earlier/);
  });
});
