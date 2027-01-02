// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Tens of thousands of payments of one amount on one day: the worst case for everything that looks for a payment's
// other half. Each answers in a moment, as the server does nothing else meanwhile.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cardRepayments, loanRepayments } from '../../../server/cashflow/cards.mjs';
import { findRefunds, findTransfers } from '../../../server/cashflow/matching.mjs';
import { findOneOffs } from '../../../server/cashflow/oneoffs.mjs';
import { createReadCache } from '../../../server/storage/readcache.mjs';

const EACH = 10_000;
const LIMIT_MS = 10_000;
const accounts = [
  { id: 'bank', name: 'Bank', kind: 'Cash', currency: 'EUR', amount: '900.00' },
  { id: 'savings', name: 'Savings', kind: 'Cash', currency: 'EUR', amount: '900.00' },
  { id: 'card', name: 'Card', kind: 'Debt', currency: 'EUR', amount: '300.00' },
  { id: 'loan', name: 'Loan', kind: 'Debt', loan: {}, currency: 'EUR', amount: '5000.00' },
];
const rows = [
  ['Expense', 'bank'],
  ['Income', 'bank'],
  ['Income', 'savings'],
  ['Transfer', 'savings', 'Card repayment'],
  ['Transfer', 'card'],
  ['Transfer', 'loan'],
].flatMap(([kind, accountId, category = 'Uncategorized']) =>
  Array.from({ length: EACH }, (_, i) => ({
    id: `${kind}-${accountId}-${i}`,
    accountId,
    date: '2026-06-05',
    amount: '40.00',
    kind,
    category,
    description: 'Example shop',
  })),
);

test('a long history of equal payments is matched in a moment', () => {
  const start = performance.now();
  assert.equal(findTransfers(rows, accounts).length, EACH);
  assert.equal(findRefunds(rows).length, EACH);
  findOneOffs(rows, accounts);
  const options = { meta: { accounts }, transactions: rows, currency: 'EUR', today: '2026-06-30', until: '2026-09-30' };
  cardRepayments(options);
  // More repayments than a loan has: named, never guessed.
  assert.deepEqual(loanRepayments({ ...options, manual: [] }).unknown, [{ id: 'loan', name: 'Loan' }]);
  assert.ok(performance.now() - start < LIMIT_MS);
});

test('the nearest in date answers, each once, and the first listed among equals', () => {
  const row = (id, kind, accountId, date) => ({ id, kind, accountId, date, amount: '40.00', description: 'Move' });
  const pairs = findTransfers(
    [
      row('out1', 'Expense', 'bank', '2026-06-05'),
      row('out2', 'Expense', 'bank', '2026-06-05'),
      row('far', 'Income', 'savings', '2026-06-08'),
      row('near', 'Income', 'savings', '2026-06-04'),
      row('own', 'Income', 'bank', '2026-06-05'),
    ],
    accounts,
  );
  assert.deepEqual(
    pairs.map(p => [p.out.id, p.in.id]),
    [
      ['out1', 'near'],
      ['out2', 'far'],
    ],
  );
});

test('the read cache holds so many answers at most, whatever they were asked with', async () => {
  const cache = createReadCache({ revision: () => 1 });
  let asked = 0;
  const ask = key => cache.run(key, () => `${++asked}`);
  const long = 'x'.repeat(100_000);
  assert.equal(await ask(`${long}1`), '1');
  assert.equal(await ask(`${long}1`), '1');
  assert.equal(await ask(`${long}2`), '2');
  for (let i = 0; i < 2_000; i++) await ask(`key ${i}`);
  assert.notEqual(await ask(`${long}1`), '1');
});
