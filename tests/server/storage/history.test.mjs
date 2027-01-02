// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The archive of what sources reported: a row read again adds to what is saved and never takes from it.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { withStore } from '../../lib/store.mjs';

const sparse = {
  externalId: 'fill-1',
  kind: 'TradeOpen',
  description: 'Buy XYZ',
  date: '2026-10-01T10:00:00Z',
  amount: '-100.00',
  currency: 'EUR',
};
const rich = { ...sparse, symbol: 'XYZ', quantity: '2', price: '50', fees: '1.00' };
const saved = (store, ...reads) => {
  const id = store.history.ensure('synthetic', 'account-1', 'Example');
  const outcomes = reads.map(read => store.history.put(id, 'activity', read));
  return { outcomes, activities: store.history.compose(id).activities };
};

test('an activity read again with less in it keeps its symbol, quantity, price and fees', () =>
  withStore(store => {
    const nulls = { ...sparse, symbol: null, quantity: null, price: null, fees: null };
    const { outcomes, activities } = saved(store, rich, sparse, nulls);
    assert.deepEqual(outcomes, ['new', 'duplicate', 'duplicate']);
    assert.deepEqual(activities, [rich]);
  }));

test('an activity read again with more in it gains it', () =>
  withStore(store => {
    const { outcomes, activities } = saved(store, sparse, rich);
    assert.deepEqual([outcomes, activities], [['new', 'duplicate'], [rich]]);
  }));

test('a corporate action once unknown is replaced whole when it can be read, with nothing of the old reading left', () =>
  withStore(store => {
    const action = { ...sparse, kind: 'Adjustment', amount: '0.00', symbol: 'XYZ' };
    const unknown = { ...action, quantity: '10', price: '7', corporateAction: { type: 'unknown', reason: 'Unread.' } };
    const split = { ...action, corporateAction: { type: 'split', numerator: '2', denominator: '1' } };
    const plain = { ...action, externalId: 'fill-2' };
    const { outcomes, activities } = saved(store, unknown, split, { ...unknown, externalId: 'fill-2' }, plain);
    assert.deepEqual(outcomes, ['new', 'duplicate', 'new', 'duplicate']);
    assert.deepEqual(
      activities.sort((a, b) => a.externalId.localeCompare(b.externalId)),
      [split, plain],
    );
  }));

test('a day’s balance is the last one read that day; a statement’s and a known one are never lost to it', () =>
  withStore(store => {
    const id = store.history.ensure('synthetic', 'account-1', 'Example');
    const balance = (total, date = '2026-10-01') => ({ date, accounts: [{ currency: 'EUR', total }] });
    const read = (fetchedAt, ...balances) => store.history.ingest(id, { fetchedAt, balances });
    const kept = () => store.history.compose(id).balances;
    // One kept before the time it was read was noted.
    store.history.put(id, 'balance', balance('90.00'));
    read('2026-10-01T08:00:00+02:00', balance('100.00'));
    assert.deepEqual(kept(), [balance('100.00')]);
    read('2026-10-01T18:00:00Z', balance('120.00'));
    read('2026-10-01T09:00:00Z', balance('110.00'));
    assert.deepEqual(kept(), [balance('120.00')], 'an older read changes nothing');
    read('2026-10-01T19:00:00Z', balance(null));
    assert.deepEqual(kept(), [balance('120.00')], 'nor one that doesn’t know it');
    const statement = { type: 'statement', batchId: 'b1' };
    assert.equal(store.history.put(id, 'balance', balance('125.00'), statement), 'conflict');
    store.history.put(id, 'balance', balance('50.00', '2026-10-02'), statement);
    read('2026-10-03T08:00:00Z', balance('55.00', '2026-10-02'));
    assert.deepEqual(kept().at(-1), balance('50.00', '2026-10-02'), 'a statement’s own balance stays');
  }));
