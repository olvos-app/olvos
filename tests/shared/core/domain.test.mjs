// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The core money rules: exact decimals, transfers and debts, missing rates, and what a workspace may hold.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { reportMinor } from '../../../shared/core/currency.mjs';
import { euroMinor, metrics, minor, owned, validateWorkspace } from '../../../shared/core/domain.mjs';

const fixture = () => ({
  version: 1,
  demo: false,
  accounts: [
    {
      id: 'a',
      name: 'Cash',
      institution: 'Manual',
      kind: 'Cash',
      currency: 'EUR',
      amount: '100.00',
      fx: '1',
      asOf: '2026-10-01',
      fxDate: '2026-10-01',
    },
  ],
  transactions: [],
});
test('exact decimal arithmetic and currency precision', () => {
  assert.equal(minor('0.10') + minor('0.20'), 30n);
  assert.throws(() => minor('1.1', 0));
  assert.equal(euroMinor('100', { currency: 'JPY', fx: '0.0061' }), 61n);
  assert.throws(() => minor('NaN'));
});
test('transfer and contributions do not inflate cashflow', () => {
  const w = fixture();
  w.transactions = ['Income', 'Expense', 'Transfer', 'Contribution'].map((kind, i) => ({
    id: String(i),
    accountId: 'a',
    kind,
    amount: kind === 'Income' ? '1000.00' : '100.00',
    description: kind,
    category: kind,
    date: '2026-10-01',
  }));
  const m = metrics(validateWorkspace(w), '2026-10');
  assert.equal(m.saved, 900);
  assert.equal(m.spending, 100);
  assert.equal(m.contributions, 100);
  assert.equal(m.savingsRate, 90);
  assert.equal(metrics(w, '2026-09').savingsRate, null);
});
test('liabilities subtract and USD values convert once', () => {
  const w = fixture();
  w.accounts.push(
    { ...w.accounts[0], id: 'b', kind: 'Debt', amount: '25.00' },
    { ...w.accounts[0], id: 'c', currency: 'USD', fx: '0.92', kind: 'Investments' },
  );
  assert.equal(metrics(w, '2026-10').netWorth, 167);
});
test('reject invalid backup relationships, rates and duplicate IDs', () => {
  const w = fixture();
  w.accounts.push({ ...w.accounts[0] });
  assert.throws(() => validateWorkspace(w));
  const x = fixture();
  x.accounts[0].fx = '0';
  assert.throws(() => validateWorkspace(x));
});
test("a source's last read is a dated timestamp or absent", () => {
  const w = fixture();
  w.accounts[0].source = {
    providerId: 'bank',
    connectionId: 'c1',
    externalAccountId: 'x1',
    asOf: '2026-03-01T00:00:00.000Z',
  };
  assert.doesNotThrow(() => validateWorkspace(w));
  w.accounts[0].source.syncedAt = '2026-10-30T08:00:00.000Z';
  assert.doesNotThrow(() => validateWorkspace(w));
  for (const bad of [5, '2026', 'Nov 24, 2026']) {
    w.accounts[0].source.syncedAt = bad;
    assert.throws(() => validateWorkspace(w), /Invalid source provenance/);
  }
});
test('an account keeps the type its source gives, from a fixed list', () => {
  const w = fixture();
  w.accounts[0].type = 'credit_card';
  assert.doesNotThrow(() => validateWorkspace(w));
  w.accounts[0].type = 'mortgage-ish';
  assert.throws(() => validateWorkspace(w), /Invalid account type/);
});
test('demo data is structurally valid and distinct from empty workspace', () => {
  assert.equal(validateWorkspace(demoWorkspace()).demo, true);
  assert.equal(metrics(fixture(), '2026-10').netWorth, 100);
});

test('a locked account needs a sensible year', async () => {
  const account = {
    id: 'a',
    name: 'Pension',
    institution: 'Manual',
    kind: 'Investments',
    currency: 'EUR',
    amount: '100.00',
    asOf: '2026-01-01',
    fx: '1',
    fxDate: '2026-01-01',
  };
  const workspace = lockedUntil => ({
    version: 1,
    demo: false,
    accounts: [{ ...account, lockedUntil }],
    transactions: [],
  });
  assert.ok(validateWorkspace(workspace(2055)));
  assert.throws(() => validateWorkspace(workspace(55)), /year/);
  assert.throws(() => validateWorkspace(workspace('2055')), /year/);
  const dated = (lockedUntil, availableOn) => ({
    version: 1,
    demo: false,
    accounts: [{ ...account, ...(lockedUntil ? { lockedUntil } : {}), availableOn }],
    transactions: [],
  });
  assert.ok(validateWorkspace(dated(2027, '2027-03-15')));
  assert.throws(() => validateWorkspace(dated(2028, '2027-03-15')), /date in the year/);
  assert.throws(() => validateWorkspace(dated(null, '2027-03-15')), /date in the year/);
  assert.throws(() => validateWorkspace(dated(2027, '2027-02-30')), /date in the year/);
  const paid = (kind, paidFrom) => ({
    version: 1,
    demo: false,
    accounts: [{ ...account, kind, paidFrom }],
    transactions: [],
  });
  assert.ok(validateWorkspace(paid('Debt', 'bank')));
  assert.throws(() => validateWorkspace(paid('Cash', 'bank')), /repaid from/);
  assert.throws(() => validateWorkspace(paid('Debt', account.id)), /repaid from/);
  assert.throws(() => validateWorkspace(paid('Debt', 5)), /repaid from/);
  const keeping = reserve => ({
    version: 1,
    demo: false,
    accounts: [{ ...account, kind: 'Cash', reserve }],
    transactions: [],
  });
  assert.ok(validateWorkspace(keeping('500.00')));
  assert.throws(() => validateWorkspace(keeping('0')), /above zero/);
  assert.throws(() => validateWorkspace(keeping(500)), /above zero/);
  assert.throws(() => validateWorkspace(keeping('-5.00')), /above zero/);
  assert.throws(() => validateWorkspace(keeping('5.123')), /valid amount/);
});

test('converting at an account’s own rate rounds a loss like a gain', async () => {
  const account = { currency: 'USD', fx: '1' };
  for (const amount of ['1.00', '0.01', '12.34', '0.05']) {
    assert.equal(euroMinor(`-${amount}`, account), -euroMinor(amount, account), amount);
  }
  assert.equal(euroMinor('-1.00', account), -100n);
  assert.equal(reportMinor('-1.00', account, { currency: 'EUR' }), -100n);
  assert.equal(euroMinor('-0.05', { currency: 'USD', fx: '0.5' }), -3n, 'half a cent rounds away from zero');
  assert.equal(euroMinor('-100', { currency: 'JPY', fx: '0.006' }), -60n);
});

test('cash flow leaves out and counts what has no exchange rate; without asking, a missing rate still stops it', () => {
  const account = (id, currency) => ({
    id,
    name: id,
    institution: 'Manual',
    kind: 'Cash',
    currency,
    amount: '100',
    fx: '1',
  });
  const pay = (id, accountId, amount, kind = 'Expense') => ({
    id,
    accountId,
    date: '2026-10-05',
    description: 'Synthetic',
    amount,
    kind,
    category: kind === 'Income' ? 'Salary' : 'Groceries',
  });
  const w = {
    accounts: [account('eur', 'EUR'), account('isk', 'ISK')],
    transactions: [pay('a', 'eur', '20.00'), pay('b', 'eur', '50.00', 'Income'), pay('c', 'isk', '1000')],
  };
  const options = { currency: 'USD', rates: { EUR: '1', USD: '1.10' } };
  const m = metrics(w, '2026-10', { ...options, leaveOut: true });
  assert.deepEqual([m.spending, m.income, m.unconverted, m.unconvertedBalances], [22, 55, 1, 1]);
  assert.deepEqual(m.categories, [{ name: 'Groceries', value: 22 }]);
  assert.throws(() => metrics(w, '2026-10', options), /unavailable/);
  // Only a missing rate is left out: anything else still stops it.
  const broken = { ...w, transactions: [...w.transactions, pay('d', 'eur', 'not a number')] };
  assert.throws(() => metrics(broken, '2026-10', { ...options, leaveOut: true }));
});

test('a transfer or contribution without an exchange rate never makes income and spending unknown', () => {
  const account = (id, currency) => ({
    id,
    name: id,
    institution: 'Manual',
    kind: 'Cash',
    currency,
    amount: '0',
    fx: '1',
  });
  const w = {
    accounts: [account('usd', 'USD'), account('isk', 'ISK')],
    transactions: [
      { id: '1', accountId: 'usd', date: '2026-07-03', description: 'Pay', amount: '2000.00', kind: 'Income' },
      { id: '2', accountId: 'isk', date: '2026-07-04', description: 'Move', amount: '9000', kind: 'Transfer' },
      { id: '3', accountId: 'isk', date: '2026-07-05', description: 'Fund', amount: '5000', kind: 'Contribution' },
    ],
  };
  const m = metrics(w, '2026-07', { currency: 'USD', rates: { EUR: '1', USD: '1.1' }, leaveOut: true });
  assert.deepEqual([m.income, m.unconverted, m.unconvertedContributions], [2000, 0, 1]);
  const spent = { id: '4', accountId: 'isk', date: '2026-07-06', description: 'Shop', amount: '700', kind: 'Expense' };
  const both = metrics({ ...w, transactions: [...w.transactions, spent] }, '2026-07', {
    currency: 'USD',
    rates: { EUR: '1', USD: '1.1' },
    leaveOut: true,
  });
  assert.equal(both.unconverted, 1);
});

test('a third share is a third, not 33.33%', () => {
  const third = { currency: 'EUR', share: 100 / 3 };
  assert.equal(owned(third, '3000.00'), '1000.00');
  assert.equal(owned(third, '-300000.00'), '-100000.00');
  assert.equal(owned({ currency: 'EUR', share: 12.5 }, '0.04'), '0.01');
});
