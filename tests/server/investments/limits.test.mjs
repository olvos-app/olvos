// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Yearly contribution allowances: tax years, which deposits use room, and unknown room without a rate.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createHandler } from '../../../server/http/handler.mjs';
import { createAnalytics } from '../../../server/investments/analytics.mjs';
import { createLimits } from '../../../server/investments/limits.mjs';
import { fullExport } from '../../../server/storage/export.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { contributionLimit } from '../../../shared/investments/limits.mjs';
import { localClient } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const limit = {
  id: 'limit',
  name: 'Allowance',
  amount: '20000.00',
  currency: 'GBP',
  yearStart: '04-06',
  accountIds: ['isa'],
};
const deposit = (date, amount = '100.00', extra = {}) => ({
  accountId: 'isa',
  date,
  amount,
  currency: 'GBP',
  kind: 'Deposit',
  ...extra,
});
const calculate = (activities, options = {}, changes = {}) =>
  contributionLimit({ ...limit, ...changes }, activities, { now: '2026-04-06', ...options });

test('contribution years include 6 April and end on 5 April, including leap years', () => {
  const result = calculate([deposit('2026-04-05'), deposit('2026-04-06'), deposit('2027-04-06')]);
  assert.equal(result.used, '100.00');
  assert.equal(result.remaining, '19900.00');
  assert.equal(result.percent, 0.5);
  assert.equal(result.yearFrom, '2026-04-06');
  assert.equal(result.yearTo, '2027-04-05');
  assert.equal(calculate([], { now: '2026-04-05' }).yearFrom, '2025-04-06');
  assert.equal(calculate([], { now: '2028-02-29' }, { yearStart: '03-01' }).yearTo, '2028-02-29');
  assert.equal(calculate([], {}, { yearStart: undefined }).yearFrom, '2026-01-01');
});

test('only deposits and incoming external deposit transfers use room, never internal transfers or refunds', () => {
  const result = calculate(
    [
      deposit('2026-04-06'),
      deposit('2026-04-06', '25', { kind: 'Transfer' }),
      deposit('2026-04-06', '-25', { kind: 'Transfer' }),
      deposit('2026-04-06', '100', { internal: true }),
      deposit('2026-04-06', '100', { counterpartyAccountId: 'bank' }),
      deposit('2026-04-06', '100', { linkedTo: 'other-transaction' }),
      deposit('2026-04-06', '100', { category: 'Internal transfer' }),
      deposit('2026-04-06', '100', { refundOf: 'purchase' }),
      deposit('2026-04-06', '100', { kind: 'Income' }),
      deposit('2026-04-06', '100', { accountId: 'other' }),
      deposit('2026-04-07'),
    ],
    { accountIds: ['isa', 'bank'] },
  );
  assert.equal(result.used, '125.00');
  assert.equal(result.contributions.length, 2);
});

test('withdrawals do not restore room unless selected, and used never falls below zero', () => {
  const activities = [deposit('2026-04-06'), deposit('2026-04-06', '-40', { kind: 'Withdrawal' })];
  assert.equal(calculate(activities).used, '100.00');
  assert.equal(calculate(activities, {}, { withdrawalsRestore: true }).used, '60.00');
  assert.equal(
    calculate([deposit('2026-04-06', '200', { kind: 'Withdrawal' })], {}, { withdrawalsRestore: true }).used,
    '0.00',
  );
});

test('FX uses integer minor units and missing values leave remaining room unknown', () => {
  assert.equal(
    calculate([deposit('2026-04-06', '10.01', { currency: 'EUR' })], { rates: { EUR: '1', GBP: '0.8' } }).used,
    '8.01',
  );
  const result = calculate([
    deposit('2026-04-06'),
    deposit('2026-04-06', null),
    deposit('2026-04-06', '10', { currency: 'ZZZ' }),
  ]);
  assert.equal(result.used, '100.00');
  assert.equal(result.unknown, 2);
  assert.equal(result.remaining, null);
  assert.equal(result.percent, null);
  assert.equal(result.contributions[1].valued, null);
  assert.equal(calculate([deposit('2026-04-06', '10', { currency: 'EUR' })]).unknown, 1);
  assert.equal(calculate([deposit('2026-04-06', '10', { currency: 'EUR' })]).remaining, null);
});

test('an allowance is shared across accounts and reports overruns without rounding money', () => {
  const result = calculate(
    [deposit('2026-04-06', '20000'), deposit('2026-04-06', '0.01', { accountId: 'second' })],
    {},
    { accountIds: ['isa', 'second'] },
  );
  assert.equal(result.used, '20000.01');
  assert.equal(result.remaining, '-0.01');
  assert.equal(result.contributions.length, 2);
  assert.equal(
    calculate([deposit('2026-04-06', '123', { currency: 'JPY' })], {}, { currency: 'JPY', amount: '1000' }).used,
    '123',
  );
});

test('limits API validates, persists, edits and removes limits; backups and export retain settings', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'olvos-limits-'));
  let store = createStore(directory);
  const fx = { latest: async () => ({ rates: { EUR: '1', GBP: '0.8', USD: '1.1' } }) };
  const call = (path, body) => localClient(createHandler(store, null, undefined, fx))(path, body);
  try {
    const account = store.accounts().accounts.find(account => account.kind !== 'Debt');
    const input = { name: 'Allowance', amount: '1000', currency: 'EUR', accountIds: [account.id] };
    for (const changes of [
      { name: '' },
      { name: 'x'.repeat(81) },
      { amount: 100 },
      { amount: '0' },
      { amount: '-1' },
      { amount: '1.001' },
      { currency: 'ZZZ' },
      { yearStart: '02-29' },
      { yearStart: '04-31' },
      { yearStart: '4-6' },
      { accountIds: [] },
      { accountIds: 'cash' },
      { accountIds: ['missing'] },
      { withdrawalsRestore: 'yes' },
    ]) {
      assert.equal((await call('limits/save', { ...input, ...changes })).status, 400, JSON.stringify(changes));
    }
    assert.equal((await call('limits/save', { ...input, id: 'missing' })).status, 404);
    const debt = store.accounts().accounts.find(account => account.kind === 'Debt');
    assert.ok(debt, 'the sample has a debt');
    assert.equal((await call('limits/save', { ...input, accountIds: [debt.id] })).status, 400);
    const response = await call('limits/save', input);
    assert.equal(response.status, 200);
    const saved = response.json;
    assert.equal(saved.amount, '1000.00');
    assert.equal(saved.yearStart, '01-01');
    assert.equal(saved.withdrawalsRestore, false);
    assert.equal((await call('limits')).json.limits.length, 1);
    assert.deepEqual(fullExport(store).contributionLimits.limits, [saved]);
    const backup = store.backup.snapshot();
    assert.ok(backup.cache.some(row => row.id === 'contributionLimits'));
    store.close();
    store = createStore(directory);
    assert.equal((await call('limits')).json.limits[0].id, saved.id);
    assert.equal((await call('limits/save', { ...saved, name: 'Edited', withdrawalsRestore: true })).status, 200);
    assert.equal((await call('limits')).json.limits[0].name, 'Edited');
    assert.equal((await call('limits/remove', { id: 'missing' })).status, 404);
    assert.equal((await call('limits/remove', { id: saved.id })).status, 200);
    assert.deepEqual((await call('limits')).json.limits, []);
    store.backup.replace(backup);
    assert.equal((await call('limits')).json.limits[0].id, saved.id);
  } finally {
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('saved limits use source history once, exclude confirmed internal transfers and flag missing coverage', async () => {
  await withStore(store => {
    const account = store.accounts().accounts.find(account => account.kind !== 'Debt');
    store.transactions.insert([
      {
        id: 'paired',
        externalId: 'paired-deposit',
        accountId: account.id,
        date: '2026-04-06',
        amount: '30.00',
        currency: 'GBP',
        description: 'Own transfer',
        kind: 'Transfer',
        linkedTo: 'own-bank-payment',
      },
    ]);
    const limits = createLimits(store, {
      history: () => ({
        coverage: { activityFrom: '2026-01-01', activityTo: '2026-04-06' },
        activities: [
          deposit('2026-04-06', '10'),
          deposit('2026-04-06', '20', { internal: true }),
          deposit('2026-04-06', '30', { externalId: 'paired-deposit' }),
        ],
      }),
    });
    limits.save({ ...limit, id: undefined, accountIds: [account.id] });
    assert.equal(limits.list({ now: '2026-04-06' }).limits[0].used, '10.00');
    assert.equal(limits.list({ now: '2026-04-07' }).limits[0].remaining, null);
    assert.deepEqual(limits.list({ now: '2026-04-07' }).limits[0].incompleteAccounts, [account.id]);
  });
});

test('statement coverage must be continuous and include empty periods, not just deposit dates', async () => {
  await withStore(store => {
    const account = store.accounts().accounts.find(account => account.kind !== 'Debt');
    const details = {
      imports: [
        { period: { from: '2026-01-01', to: '2026-01-31' } },
        { period: { from: '2026-03-01', to: '2026-04-06' } },
      ],
      activities: [],
    };
    const limits = createLimits(store, { history: () => details });
    limits.save({ ...limit, id: undefined, yearStart: '01-01', accountIds: [account.id] });
    assert.equal(limits.list({ now: '2026-04-06' }).limits[0].remaining, null);
    details.imports.push({ period: { from: '2026-02-01', to: '2026-02-28' } });
    assert.equal(limits.list({ now: '2026-04-06' }).limits[0].remaining, '20000.00');
  });
});

test('the browser sample portfolio exposes covered deposits through the analytics history reader', async () => {
  await withStore(store => {
    store.save(demoWorkspace(new Date('2026-10-20T12:00:00Z')));
    const analytics = createAnalytics(store, { today: () => '2026-10-20' });
    const limits = createLimits(store, { history: analytics.fundingHistory });
    limits.save({ ...limit, id: undefined, currency: 'USD', accountIds: ['ibkr'] });
    const result = limits.list({ now: '2026-10-20' }).limits[0];
    assert.ok(Number(result.used) > 0);
    assert.ok(result.percent > 0);
    assert.deepEqual(result.incompleteAccounts, []);
    assert.equal(result.unknown, 0);
  });
});
