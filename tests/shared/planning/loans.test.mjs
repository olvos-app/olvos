// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Synthetic linked-loan calculations, validation and complete backup round trips.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { defineConnector } from '../../../server/connectors/sdk.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { createBackups } from '../../../server/storage/backup.mjs';
import { fullExport } from '../../../server/storage/export.mjs';
import {
  combinedTerms,
  debtTerms,
  linkedEquity,
  loanProjection,
  recordedTerms,
} from '../../../shared/accounts/loans.mjs';
import { minor, validateWorkspace } from '../../../shared/core/domain.mjs';
import { withStore } from '../../lib/store.mjs';

const asset = {
  id: 'home',
  name: 'Sample home',
  institution: 'Manual',
  kind: 'Property',
  currency: 'EUR',
  amount: '2000.00',
  fx: '1',
  asOf: '2026-02-28',
  fxDate: '2026-02-28',
};
const terms = {
  annualRate: 12,
  termMonths: 2,
  startDate: '2026-01-31',
  originalPrincipal: '1000.00',
  linkedAssetId: 'home',
};
const debt = { ...asset, id: 'loan', name: 'Sample loan', kind: 'Debt', amount: '510.00', loan: terms };
const workspace = () => ({
  version: 1,
  demo: false,
  accounts: [structuredClone(asset), structuredClone(debt)],
  transactions: [],
});

test('loan schedule rounds each payment in minor units and compares without changing the balance', () => {
  const input = structuredClone(debt);
  const result = loanProjection(input, '2026-02-28');
  assert.deepEqual(result.payments, [
    { date: '2026-02-28', balance: '502.49', interest: '10.00', principal: '497.51', payment: '507.51' },
    { date: '2026-03-31', balance: '0.00', interest: '5.02', principal: '502.49', payment: '507.51' },
  ]);
  assert.equal(result.expectedBalance, '502.49');
  assert.equal(result.difference, '7.51');
  assert.equal(result.interestLeft, '5.02');
  assert.equal(result.payoffDate, '2026-03-31');
  assert.equal(loanProjection(input, '2026-02-27').expectedBalance, '1000.00');
  assert.equal(loanProjection(input, '2026-04-01').interestLeft, '0.00');
  assert.equal(loanProjection(input, '2026-04-01').difference, '510.00');
  assert.deepEqual(input, debt);
});

test('zero interest, explicit maturity, leap days and other payment frequencies', () => {
  const monthly = { ...debt, loan: { ...terms, annualRate: 0, termMonths: 3, originalPrincipal: '100.00' } };
  assert.deepEqual(
    loanProjection(monthly, '2026-01-31').payments.map(row => row.payment),
    ['33.34', '33.34', '33.32'],
  );
  const maturity = { ...terms, annualRate: 0, endDate: '2026-04-30' };
  delete maturity.termMonths;
  assert.equal(loanProjection({ ...debt, loan: maturity }, '2026-01-31').payments.length, 3);
  assert.equal(
    loanProjection({ ...debt, loan: { ...terms, startDate: '2024-01-31' } }, '2024-02-29').payments[0].date,
    '2024-02-29',
  );
  for (const [frequency, count] of [
    ['weekly', 53],
    ['fortnightly', 27],
    ['monthly', 12],
    ['quarterly', 4],
    ['annually', 1],
  ]) {
    const result = loanProjection(
      { ...debt, loan: { ...terms, annualRate: 0, termMonths: 12, frequency } },
      '2026-01-31',
    );
    assert.equal(result.payments.length, count);
    assert.equal(result.payments.at(-1).balance, '0.00');
    assert.equal(result.payoffDate, '2027-01-31');
    assert.equal(
      result.payments.reduce((sum, row) => sum + minor(row.principal), 0n),
      100000n,
    );
  }
  const yen = loanProjection(
    { ...debt, currency: 'JPY', amount: '10', loan: { ...terms, originalPrincipal: '1000' } },
    '2026-02-28',
  );
  assert.equal(yen.payments.at(-1).balance, '0');
  const weekly = loanProjection({ ...debt, loan: { ...terms, frequency: 'weekly', termMonths: 1 } }, '2026-01-31');
  assert.deepEqual(
    weekly.payments.map(row => row.date),
    ['2026-02-07', '2026-02-14', '2026-02-21', '2026-02-28'],
  );
  const ancient = loanProjection({ ...debt, loan: { ...terms, startDate: '0050-01-31' } }, '0050-02-28');
  assert.equal(ancient.payments.at(-1).date, '0050-03-31');
  const finalYear = loanProjection(
    { ...debt, loan: { ...terms, startDate: '9999-11-30', termMonths: 1, frequency: 'weekly' } },
    '9999-12-30',
  );
  assert.equal(finalYear.payments.at(-1).date, '9999-12-30');
});

test('missing terms stay unknown; a future loan does not imply a current balance', () => {
  assert.equal(loanProjection({ ...debt, loan: undefined }, '2026-02-28'), null);
  assert.equal(loanProjection({ ...debt, loan: {} }, '2026-02-28'), null);
  const future = loanProjection(debt, '2026-01-01');
  assert.equal(future.expectedBalance, null);
  assert.equal(future.difference, null);
});

test('linked equity uses actual balances and ownership, sums loans, and does not guess foreign FX', () => {
  assert.equal(linkedEquity(asset, [debt]), '1490.00');
  assert.equal(linkedEquity({ ...asset, share: 50 }, [{ ...debt, share: 50 }]), '745.00');
  assert.equal(linkedEquity(asset, [debt, { ...debt, id: 'second' }]), '980.00');
  assert.equal(linkedEquity(asset, [{ ...debt, currency: 'USD' }]), null);
  assert.equal(linkedEquity(asset, []), null);
  assert.equal(linkedEquity({ ...asset, amount: '100.00' }, [debt]), '-410.00');
});

test('a longer mortgage conserves principal, rounds interest and reaches zero without negative balances', () => {
  const result = loanProjection(
    { ...debt, loan: { ...terms, annualRate: 4.5, termMonths: 360, originalPrincipal: '150000.00' } },
    '2026-02-28',
  );
  assert.equal(result.payments.length, 360);
  let previous = 15000000n;
  for (const row of result.payments) {
    const principal = minor(row.principal);
    assert.equal(minor(row.balance), previous - principal);
    assert.equal(minor(row.payment), principal + minor(row.interest));
    assert.ok(minor(row.balance) >= 0n && minor(row.balance) < previous);
    previous = minor(row.balance);
  }
  assert.equal(previous, 0n);
  assert.equal(result.payoffDate, '2056-01-31');
});

test('mapping and syncing a source debt retain loan terms and keep the real balance authoritative', async () => {
  await withStore(async store => {
    let reported = '520.00';
    let now = '2026-02-28T12:00:00Z';
    const connector = defineConnector({
      id: 'test-bank',
      version: 1,
      name: 'Test bank',
      category: 'bank',
      description: 'Synthetic',
      provides: ['balances'],
      auth: { type: 'api-keys', fields: [{ name: 'key', label: 'Key' }] },
      read: async () => ({
        version: 1,
        fetchedAt: now,
        warnings: [],
        accounts: [
          {
            externalId: 'mortgage',
            name: 'Sample loan',
            institution: 'Test bank',
            kind: 'Debt',
            currency: 'EUR',
            amount: reported,
            asOf: now,
            holdings: [],
            copies: [],
          },
        ],
      }),
    });
    store.save(workspace());
    const sources = createSources(store, {
      connectors: new Map([[connector.manifest.id, connector]]),
      now: () => new Date(now),
      fetchImpl: async () => {
        throw Error('Unexpected network request');
      },
    });
    const connection = sources.connect({
      providerId: connector.manifest.id,
      label: 'Synthetic loan',
      credentials: { key: 'synthetic-only' },
    });
    const preview = await sources.preview({ connectionId: connection.id });
    await sources.apply({
      connectionId: connection.id,
      previewId: preview.id,
      accountId: 'loan',
      fx: '1',
      fxDate: '2026-02-28',
    });
    assert.deepEqual(store.accounts().accounts[1].loan, terms);
    assert.equal(store.accounts().accounts[1].amount, reported);
    reported = '490.00';
    now = '2026-03-01T12:00:00Z';
    await sources.sync({ connectionId: connection.id });
    const actual = store.accounts().accounts[1];
    assert.deepEqual(actual.loan, terms);
    assert.equal(actual.amount, reported);
    assert.equal(loanProjection(actual, '2026-03-01').difference, '-12.49');
  });
});

test('optional partial terms validate, but invalid loan fields and references do not', () => {
  validateWorkspace(workspace());
  for (const loan of [
    {},
    { annualRate: 0 },
    { linkedAssetId: 'home' },
    { ...terms, frequency: 'weekly' },
    { startDate: '9900-01-01', endDate: '9999-12-31' },
  ]) {
    const next = workspace();
    next.accounts[1].loan = loan;
    validateWorkspace(next);
  }
  for (const loan of [
    null,
    [],
    { annualRate: -1 },
    { annualRate: NaN },
    { annualRate: 101 },
    { annualRate: 0.0000001 },
    { termMonths: 0 },
    { termMonths: 1.5 },
    { termMonths: 1201 },
    { originalPrincipal: 1000 },
    { originalPrincipal: '0.00' },
    { originalPrincipal: '1.001' },
    { frequency: 'daily' },
    { startDate: '2026-02-30' },
    { startDate: '9999-01-01', termMonths: 12 },
    { startDate: '2026-01-01', endDate: '2126-01-02' },
    { ...terms, endDate: '2026-01-01' },
    { ...terms, endDate: '2026-04-01' },
    { linkedAssetId: 'missing' },
    { linkedAssetId: 'loan' },
    { linkedAssetId: 1 },
  ]) {
    const next = workspace();
    next.accounts[1].loan = loan;
    assert.throws(() => validateWorkspace(next));
  }
  const next = workspace();
  next.accounts[0].loan = terms;
  assert.throws(() => validateWorkspace(next));
  assert.throws(() => validateWorkspace({ ...workspace(), accounts: [structuredClone(debt)] }), /Unlink|unlink/);
});

test('loan terms survive full export and encrypted backup restore', async () => {
  await withStore(async store => {
    store.save(workspace());
    assert.deepEqual(fullExport(store).accounts[1].loan, terms);
    const backups = createBackups(store);
    const password = 'synthetic-linked-loans-password';
    const backup = await backups.export({ password });
    store.save({ ...workspace(), accounts: [asset] });
    const review = await backups.inspect({ backup, password });
    await backups.restore({ backup, password, ...review });
    assert.deepEqual(store.accounts().accounts[1].loan, terms);
    assert.equal(store.accounts().accounts[1].amount, '510.00');
  });
});

test('debt terms: saved, typed and missing stay apart, and a balance alone gives neither rate nor payment', () => {
  const balanceOnly = { ...debt, loan: undefined };
  assert.deepEqual(recordedTerms(balanceOnly, '2026-02-28'), { rate: null, payment: null });
  const card = { ...debt, id: 'card', type: 'credit_card', loan: { annualRate: 19.9 } };
  assert.deepEqual(recordedTerms(card, '2026-02-28'), { rate: 19.9, payment: null }, 'a card has no minimum on record');
  // Complete terms give the next scheduled payment as an estimate, at your share.
  assert.deepEqual(recordedTerms(debt, '2026-02-27'), { rate: 12, payment: '507.51' });
  assert.deepEqual(recordedTerms({ ...debt, share: 50 }, '2026-02-27'), { rate: 12, payment: '253.76' });
  assert.deepEqual(recordedTerms(debt, '2026-04-01'), { rate: 12, payment: null }, 'past its last payment');
  const quarterly = { ...debt, loan: { ...terms, annualRate: 0, termMonths: 12, frequency: 'quarterly' } };
  assert.equal(recordedTerms(quarterly, '2026-01-31').payment, '83.33', 'a quarter’s payment, as a month');
  const zero = { ...debt, loan: { ...terms, annualRate: 0 } };
  assert.equal(recordedTerms(zero, '2026-02-27').rate, 0, 'a saved 0% is a rate');

  const unknown = debtTerms({ recorded: recordedTerms(balanceOnly, '2026-02-28') });
  assert.deepEqual(unknown, {
    rate: { value: null, from: null },
    payment: { value: null, from: null },
    complete: false,
  });
  assert.deepEqual(debtTerms({ recorded: { rate: 12, payment: 507.51 } }), {
    rate: { value: 12, from: 'recorded' },
    payment: { value: 507.51, from: 'scheduled' },
    complete: true,
  });
  assert.deepEqual(debtTerms({ recorded: { rate: 0, payment: null } }).rate, { value: 0, from: 'recorded' });
  const mine = debtTerms({ recorded: { rate: 12, payment: 507.51 }, typed: { rate: 3, payment: 0 } });
  assert.deepEqual(
    [mine.rate, mine.payment],
    [
      { value: 3, from: 'typed' },
      { value: 0, from: 'typed' },
    ],
  );
  const sample = debtTerms({ recorded: { rate: null, payment: null }, example: { rate: 5, payment: 500 } });
  assert.deepEqual([sample.rate.from, sample.payment.from, sample.complete], ['example', 'example', true]);
  assert.equal(debtTerms({ recorded: { rate: 4 }, example: { rate: 5, payment: 500 } }).rate.from, 'recorded');

  // Several debts are never one purported loan, even when each has its terms.
  assert.deepEqual(combinedTerms([{ rate: 12, payment: 507.51 }]), { rate: 12, payment: 507.51 });
  assert.deepEqual(
    combinedTerms([
      { rate: 12, payment: 507.51 },
      { rate: 19.9, payment: null },
    ]),
    {
      rate: null,
      payment: null,
    },
  );
  assert.equal(debtTerms({ recorded: combinedTerms([]) }).complete, false);
});
