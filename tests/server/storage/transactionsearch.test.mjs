// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Searching transactions: capitals in any script match, and the search text is taken as typed, never as a pattern.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { withStore } from '../../lib/store.mjs';

const account = {
  id: 'a',
  name: 'Bank',
  institution: 'Manual',
  kind: 'Cash',
  currency: 'EUR',
  amount: '0',
  fx: '1',
  asOf: '2026-01-01',
  fxDate: '2026-01-01',
};
const row = (id, description) => ({
  id,
  accountId: 'a',
  date: '2026-03-01',
  description,
  amount: '10.00',
  kind: 'Expense',
  category: 'Groceries',
});

test('search finds capitals in any script and takes % and _ as typed', async () => {
  await withStore(store => {
    store.save({
      version: 1,
      demo: false,
      accounts: [account],
      transactions: [
        row('1', 'ÉLECTRICITÉ DE FRANCE'),
        row('2', 'ΣΟΥΠΕΡ ΜΑΡΚΕΤ'),
        row('3', 'Shop 1000 off'),
        row('4', 'Coupon 100% back'),
        row('5', 'AxB store'),
        row('6', 'a_b store'),
        row('7', 'ΣΠΑΣΜΑ'),
        row('8', 'ΟΔΟΣ ΔΟΚΙΜΗΣ'),
      ],
    });
    const ids = query => store.transactions.query({ query }).map(t => t.id);
    assert.deepEqual(ids('électricité'), ['1']);
    assert.deepEqual(ids('σουπερ'), ['2']);
    // A Greek word typed in part, in capitals: its last Σ is a middle σ in the full word.
    assert.deepEqual(ids('ΣΠΑΣ'), ['7']);
    assert.deepEqual(ids('οδοσ'), ['8']);
    assert.deepEqual(ids('100%'), ['4']);
    assert.deepEqual(ids('a_b'), ['6']);
    assert.deepEqual(ids('\\'), []);
  });
});
