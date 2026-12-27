// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A person's own groupings of holdings: unassigned and unknown stay visible, and groups in use can't go.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asViewer } from '../../../server/access/viewer.mjs';
import { createAllocation } from '../../../server/investments/allocation.mjs';
import {
  CLASSIFICATIONS_KEY,
  createClassifications,
  validateClassifications,
} from '../../../server/investments/classifications.mjs';
import { createBackups, validateBackup } from '../../../server/storage/backup.mjs';
import { fullExport } from '../../../server/storage/export.mjs';
import { allocationRows, investPlan } from '../../../shared/investments/allocation.mjs';
import { classificationBreakdown, classificationHoldings } from '../../../shared/investments/classifications.mjs';
import { withStore } from '../../lib/store.mjs';

const strategy = { id: 'strategy', name: 'Strategy', groups: [{ id: 'core', name: 'Core', colour: '--chart-1' }] };
const data = () => ({
  version: 1,
  classifications: [structuredClone(strategy)],
  assignments: { apple: { strategy: 'core' } },
});

test('classification breakdown keeps unassigned and unknown values explicit', () => {
  const result = classificationBreakdown(
    [
      { key: 'apple', value: 75 },
      { key: 'cash', value: 25 },
    ],
    strategy,
    data().assignments,
  );
  assert.deepEqual(
    result.rows.map(row => [row.id, row.value, row.share]),
    [
      ['core', 75, 75],
      ['unassigned', 25, 25],
    ],
  );
  const unknown = classificationBreakdown(
    [
      { key: 'apple', value: null },
      { key: 'cash', value: 25 },
    ],
    strategy,
    data().assignments,
  );
  assert.equal(unknown.total, null);
  assert.equal(unknown.rows[0].value, null);
  assert.equal(unknown.rows[1].value, 25);
  assert.ok(unknown.rows.every(row => row.share === null));
  assert.equal(unknown.unknown, 1);
  assert.equal(classificationBreakdown([], strategy, {}).rows[0].share, null);
});

test('classification inputs use ownership and reporting currency, never drop missing FX', () => {
  const accounts = [
    { id: 'joint', amount: '200', currency: 'USD', share: 50 },
    { id: 'unknown', amount: '20', currency: 'XXX' },
  ];
  const holdings = classificationHoldings(
    accounts,
    () => null,
    (amount, currency) => (currency === 'USD' ? Number(amount) * 2 : null),
  );
  assert.equal(holdings[0].value, 200);
  assert.equal(holdings[1].value, null);
  const merged = classificationHoldings(
    accounts.slice(0, 1),
    () => ({ currency: 'USD', holdings: [{ key: 'apple', value: '100' }] }),
    Number,
  );
  assert.equal(merged[0].value, 50);
  assert.equal(merged[1].value, 50);
  const complete = classificationBreakdown(merged, strategy, data().assignments);
  assert.equal(complete.total, 100);
  assert.equal(complete.rows.at(-1).value, 50);
  const partial = classificationHoldings(
    accounts.map(account => ({ ...account, amount: '100' })),
    account => ({ currency: account.currency, holdings: [{ key: 'apple', metadataKeys: [account.id], value: '100' }] }),
    (amount, currency) => (currency === 'USD' ? Number(amount) : null),
  );
  assert.equal(partial.length, 1);
  assert.equal(partial[0].value, null);
  assert.deepEqual(partial[0].metadataKeys, ['joint', 'unknown']);
});

test('identity corrections use original facts keys and conflicting merged assignments stay unassigned', () => {
  const holdings = [{ key: 'corrected', metadataKeys: ['apple'], value: 10 }];
  assert.equal(classificationBreakdown(holdings, strategy, data().assignments).rows[0].value, 10);
  const multiple = {
    ...strategy,
    groups: [...strategy.groups, { id: 'satellite', name: 'Satellite', colour: '--chart-2' }],
  };
  const result = classificationBreakdown(
    [{ key: 'corrected', metadataKeys: ['apple', 'other'], value: 10 }],
    multiple,
    {
      apple: { strategy: 'core' },
      other: { strategy: 'satellite' },
    },
  );
  assert.equal(result.rows.at(-1).value, 10);
});

test('validation bounds names, colours, identities and group references', () => {
  assert.doesNotThrow(() => validateClassifications(data()));
  for (const bad of [
    { ...data(), classifications: Array.from({ length: 21 }, (_, index) => ({ ...strategy, id: `id${index}` })) },
    {
      ...data(),
      classifications: [
        {
          ...strategy,
          groups: Array.from({ length: 31 }, (_, index) => ({
            id: `g${index}`,
            name: `Group ${index}`,
            colour: '--chart-1',
          })),
        },
      ],
    },
    { ...data(), classifications: [{ ...strategy, name: ' ' }] },
    { ...data(), classifications: [{ ...strategy, name: 'x'.repeat(81) }] },
    { ...data(), classifications: [{ ...strategy, groups: [{ ...strategy.groups[0], colour: 'red' }] }] },
    { ...data(), assignments: { apple: { strategy: 'missing' } } },
    { ...data(), assignments: { apple: { missing: 'core' } } },
    { ...data(), assignments: JSON.parse('{"__proto__":{"strategy":"core"}}') },
    { ...data(), classifications: [strategy, { ...strategy, id: 'other', name: 'strategy' }] },
  ]) {
    assert.throws(() => validateClassifications(bad));
  }
});

test('revision-checked assignments, custom targets, full export and encrypted backup round trip', async () => {
  await withStore(async store => {
    const service = createClassifications(store);
    const first = service.save({ ...data(), expectedRevision: service.get().revision });
    assert.throws(() => service.save({ ...data(), expectedRevision: 'stale' }), /changed/);
    const allocation = createAllocation(store);
    allocation.save({ targets: { Stock: 100 } });
    allocation.save({ dimension: 'strategy', targets: { core: 100 } });
    assert.deepEqual(allocation.get().targets, { Stock: 100 });
    assert.deepEqual(allocation.get('strategy').targets, { core: 100 });
    const corrupted = {
      format: 'olvos-complete-backup',
      version: 2,
      createdAt: '2026-11-04T00:00:00.000Z',
      ...store.backup.snapshot(false),
    };
    corrupted.cache.find(row => row.id === 'allocation-classification:strategy').value.targets = { missing: 100 };
    assert.throws(() => validateBackup(corrupted), /group/);
    assert.throws(() => allocation.save({ dimension: 'strategy', targets: { absent: 100 } }), /group/);
    assert.throws(() => allocation.save({ dimension: 'missing', targets: {} }), /classification/);
    assert.throws(
      () => service.save({ version: 1, classifications: [], assignments: {}, expectedRevision: first.revision }),
      /targets/,
    );
    const breakdown = classificationBreakdown(
      [
        { key: 'apple', value: 75 },
        { key: 'cash', value: 25 },
      ],
      strategy,
      first.assignments,
    );
    const values = Object.fromEntries(breakdown.rows.map(row => [row.id, row.value]));
    assert.equal(allocationRows(values, { core: 100 }).find(row => row.key === 'core').trade, 25);
    assert.deepEqual(investPlan(values, { core: 100 }, 20), { core: 20 });
    assert.deepEqual(fullExport(store).classifications, data());
    assert.deepEqual(fullExport(store).classificationTargets.strategy.targets, { core: 100 });
    const backups = createBackups(store);
    const input = { password: 'synthetic-backup-password', includeCredentials: false };
    const backup = await backups.export(input);
    store.cache.put(CLASSIFICATIONS_KEY, { version: 1, classifications: [], assignments: {} });
    const review = await backups.inspect({ ...input, backup });
    await backups.restore({ ...input, backup, ...review });
    assert.deepEqual(service.get().assignments, data().assignments);
    assert.deepEqual(allocation.get('strategy').targets, { core: 100 });
    store.cache.put(CLASSIFICATIONS_KEY, { ...data(), assignments: { apple: { strategy: 'absent' } } });
    const unreadable = await backups.inspect({ ...input, backup: await backups.export(input) });
    assert.deepEqual(
      unreadable.summary.unread.map(u => u.kind).sort(),
      ['classifications', 'targets'],
      'groups that can’t be read, and the targets set for them, are left out',
    );
    store.cache.put(CLASSIFICATIONS_KEY, data());
    allocation.save({ dimension: 'strategy', targets: {} });
    service.save({ version: 1, classifications: [], assignments: {}, expectedRevision: service.get().revision });
    assert.equal(store.cache.get('allocation-classification:strategy'), null);
    await backups.export(input);
  });
});

test("a member's own targets on a classification are backed up, and keep their groups from being removed", async () => {
  await withStore(async store => {
    const member = { id: 'member-1', role: 'member', mode: 'me' };
    const service = createClassifications(store);
    const saved = service.save({ ...data(), expectedRevision: service.get().revision });
    const allocation = createAllocation(store);
    asViewer(member, () => allocation.save({ dimension: 'strategy', targets: { core: 100 } }));
    const backups = createBackups(store);
    const input = { password: 'synthetic-backup-password', includeCredentials: false };
    const backup = await backups.export(input);
    assert.throws(
      () => service.save({ version: 1, classifications: [], assignments: {}, expectedRevision: saved.revision }),
      /Someone else in the household/,
    );
    await backups.restore({ ...input, backup, ...(await backups.inspect({ ...input, backup })) });
    asViewer(member, () => assert.deepEqual(allocation.get('strategy').targets, { core: 100 }));

    // Targets left over from a classification removed earlier never stop a backup.
    store.cache.put(CLASSIFICATIONS_KEY, { version: 1, classifications: [], assignments: {} });
    await backups.export(input);

    store.cache.put(CLASSIFICATIONS_KEY, data());
    asViewer(member, () => allocation.save({ dimension: 'strategy', targets: {} }));
    service.save({ version: 1, classifications: [], assignments: {}, expectedRevision: service.get().revision });
    assert.deepEqual(store.cache.copies('allocation-classification:strategy'), []);
  });
});

test('an unknown balance is unknown in custom groups, never the zero kept in its place', () => {
  const known = { id: 'known', amount: '100', currency: 'EUR' };
  const unread = { id: 'unread', amount: '0', currency: 'EUR', balanceUnknown: true };
  const broken = insightsFor =>
    classificationBreakdown(classificationHoldings([known, unread], insightsFor, Number), strategy, data().assignments);
  const whole = broken(() => null);
  assert.deepEqual([whole.total, whole.knownTotal, whole.unknown], [null, 100, 1]);
  // With its holdings known, they count; what else it holds doesn't become nothing.
  const itemised = broken(a =>
    a.id === 'unread' ? { currency: 'EUR', holdings: [{ key: 'apple', value: '40' }] } : null,
  );
  assert.deepEqual([itemised.total, itemised.knownTotal, itemised.unknown], [null, 140, 1]);
  assert.ok(itemised.rows.every(row => row.share === null));
});
