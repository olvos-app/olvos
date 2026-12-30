// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Every transaction is parsed once per change and shared, never changed by a reader, and never kept from inside a
// transaction that may be rolled back. Synthetic rows only.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

import { createTransactions } from '../../../server/storage/transactions.mjs';
import { withStore as inStore } from '../../lib/store.mjs';

// Rows are kept only where the runtime says whether a transaction is open (Node 22.16 and later).
const keeps = { skip: new DatabaseSync(':memory:').isTransaction !== false && 'this Node keeps no rows' };

const row = (id, date) => ({
  id,
  accountId: 'test-account',
  date,
  amount: '-10.00',
  currency: 'EUR',
  description: `Synthetic ${id}`,
});

async function withStore(run) {
  await inStore(async store => {
    store.transactions.replaceAll([row('t1', '2026-01-02')]);
    await run(store);
  });
}

test('rows are read once until something is written, then read again', keeps, () =>
  withStore(store => {
    const first = store.transactions.all();
    const second = store.transactions.all();
    assert.notEqual(first, second, 'a new array for each caller');
    assert.equal(first[0], second[0], 'the same parsed row');
    store.transactions.insert([row('t2', '2026-01-03')]);
    const third = store.transactions.all();
    assert.deepEqual(
      third.map(t => t.id),
      ['t1', 't2'],
    );
    assert.notEqual(third[0], first[0]);
  }),
);

test('a reader cannot change a shared row', keeps, () =>
  withStore(store => {
    const [first] = store.transactions.all();
    assert.throws(() => {
      first.category = 'Changed';
    }, TypeError);
    assert.equal(store.transactions.all()[0].category, undefined);
  }),
);

test('what was read inside a transaction that is rolled back is never kept', () =>
  withStore(store => {
    store.transactions.all();
    const failure = new Error('Synthetic failure');
    assert.throws(
      () =>
        store.transaction(() => {
          store.transactions.insert([row('t3', '2026-01-04')]);
          assert.equal(store.transactions.all().length, 2);
          throw failure;
        }),
      error => error === failure,
    );
    assert.deepEqual(
      store.transactions.all().map(t => t.id),
      ['t1'],
    );
  }));

test('where the runtime cannot tell whether a transaction is open, nothing is kept', async () => {
  const real = new DatabaseSync(':memory:');
  // An older Node's database: the same, without `isTransaction`.
  const db = new Proxy(real, {
    get: (target, key) =>
      key === 'isTransaction' ? undefined : (Reflect.get(target, key).bind?.(target) ?? Reflect.get(target, key)),
  });
  const transactions = createTransactions(db);
  transactions.replaceAll([row('t1', '2026-01-02')]);
  real.exec('BEGIN');
  transactions.insert([row('t3', '2026-01-04')]);
  assert.equal(transactions.all().length, 2);
  real.exec('ROLLBACK');
  assert.deepEqual(
    transactions.all().map(t => t.id),
    ['t1'],
  );
  assert.notEqual(transactions.all()[0], transactions.all()[0], 'read afresh each time');
});
