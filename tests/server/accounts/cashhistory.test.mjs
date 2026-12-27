// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A bank account's past daily balances, worked back from a synced one only where its movements are complete.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cashAccountSeries } from '../../../server/accounts/cashhistory.mjs';
import { createAnalytics } from '../../../server/investments/analytics.mjs';
import { ledgerDigest } from '../../../server/storage/evidence.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { withStore } from '../../lib/store.mjs';

const row = (date, amount, i) => ({ externalId: `m${i}`, date, dateBasis: 'booking', amount, currency: 'EUR' });
const ledger = [row('2026-01-02', '-10.00', 1), row('2026-01-04', '100.00', 2), row('2026-01-06', '-25.50', 3)];
const cover = (from, to, extra = {}) => {
  const observed = ledger.filter(r => r.date >= from && r.date <= to);
  return {
    from,
    to,
    status: 'complete',
    dateBasis: 'booking',
    count: observed.length,
    digest: ledgerDigest(observed),
    observedAt: '2026-01-07T10:00:00Z',
    ...extra,
  };
};
const valuation = (asOf, amount) => ({ asOf, amount, currency: 'EUR' });

test('days before a sync roll back from the verified balance through complete, booked movements', () => {
  const points = cashAccountSeries({
    valuations: [valuation('2026-01-07T09:00:00Z', '164.50')],
    ledger,
    coverage: [cover('2026-01-01', '2026-01-07')],
    currency: 'EUR',
    from: '2026-01-01',
    to: '2026-01-08',
  });
  // End-of-day balances. Jan 7 verified 164.50; Jan 6 the same (its movement is already in); Jan 5 and 4: before
  // the −25.50 of Jan 6 → 190.00; Jan 3 and 2: before the +100 of Jan 4 → 90.00; Jan 1: before the −10 of Jan 2 → 100.
  assert.deepEqual(
    points.map(p => [p.date, p.total, p.derived ?? false]),
    [
      ['2026-01-01', '100.00', true],
      ['2026-01-02', '90.00', true],
      ['2026-01-03', '90.00', true],
      ['2026-01-04', '190.00', true],
      ['2026-01-05', '190.00', true],
      ['2026-01-06', '164.50', true],
      ['2026-01-07', '164.50', false],
    ],
  );
});

test('without proven coverage for the whole stretch nothing is derived; a partial window stops the line', () => {
  const none = cashAccountSeries({
    valuations: [valuation('2026-01-07T09:00:00Z', '164.50')],
    ledger,
    coverage: [],
    currency: 'EUR',
    from: '2026-01-01',
    to: '2026-01-07',
  });
  assert.deepEqual(
    none.map(p => p.date),
    ['2026-01-07'],
  );
  const late = cashAccountSeries({
    valuations: [valuation('2026-01-07T09:00:00Z', '164.50')],
    ledger,
    coverage: [cover('2026-01-04', '2026-01-07')],
    currency: 'EUR',
    from: '2026-01-01',
    to: '2026-01-07',
  });
  assert.deepEqual(
    late.map(p => p.date),
    ['2026-01-03', '2026-01-04', '2026-01-05', '2026-01-06', '2026-01-07'],
    'Jan 3 is the first day whose later movements are all covered',
  );
  const partial = cashAccountSeries({
    valuations: [valuation('2026-01-07T09:00:00Z', '164.50')],
    ledger,
    coverage: [cover('2026-01-01', '2026-01-07', { status: 'partial' })],
    currency: 'EUR',
    from: '2026-01-01',
    to: '2026-01-07',
  });
  assert.deepEqual(
    partial.map(p => p.date),
    ['2026-01-07'],
  );
  const tampered = cashAccountSeries({
    valuations: [valuation('2026-01-07T09:00:00Z', '164.50')],
    ledger: [...ledger, row('2026-01-05', '-1.00', 9)],
    coverage: [cover('2026-01-01', '2026-01-07')],
    currency: 'EUR',
    from: '2026-01-01',
    to: '2026-01-07',
  });
  assert.deepEqual(
    tampered.map(p => p.date),
    ['2026-01-07'],
    'a ledger that no longer matches its digest proves nothing',
  );
});

test('several syncs: each verified day stands, the gaps between them roll back from the next one', () => {
  const points = cashAccountSeries({
    valuations: [
      valuation('2026-01-03T09:00:00Z', '100.00'),
      valuation('2026-01-07T09:00:00Z', '164.50'),
      valuation('2026-01-07T18:00:00Z', '160.00'),
    ],
    ledger,
    coverage: [cover('2026-01-01', '2026-01-07')],
    currency: 'EUR',
    from: '2026-01-02',
    to: '2026-01-09',
  });
  assert.deepEqual(
    points.map(p => [p.date, p.total, p.derived ?? false]),
    [
      ['2026-01-02', '100.00', true],
      ['2026-01-03', '100.00', false],
      ['2026-01-04', '185.50', true],
      ['2026-01-05', '185.50', true],
      ['2026-01-06', '160.00', true],
      ['2026-01-07', '160.00', false],
    ],
    'the later sync of a day wins; nothing after the last sync',
  );
  assert.deepEqual(
    cashAccountSeries({
      valuations: [],
      ledger,
      coverage: [cover('2026-01-01', '2026-01-07')],
      currency: 'EUR',
      from: '2026-01-01',
      to: '2026-01-07',
    }),
    [],
  );
});

test('insights: a synced bank account gets a daily balance series from its ledger, apart from investment insights', async () => {
  await withStore(store => {
    const account = {
      ...demoWorkspace().accounts.find(account => account.id === 'cash'),
      id: 'bank',
      name: 'Bank account',
      currency: 'EUR',
      amount: '164.50',
      source: { providerId: 'bank', connectionId: 'bank-1', externalAccountId: 'acc-1', asOf: '2026-01-07T09:00:00Z' },
    };
    store.save({ version: 1, demo: false, accounts: [account], transactions: [] });
    const archiveId = store.history.ensure('bank', 'acc-1', 'Bank');
    store.history.put(archiveId, 'valuation', {
      id: 'v1',
      connectionId: 'bank-1',
      accountId: 'bank',
      amount: '164.50',
      currency: 'EUR',
      asOf: '2026-01-07T09:00:00Z',
      importedAt: '2026-01-07T09:00:00Z',
    });
    for (const r of ledger) store.history.put(archiveId, 'ledger', r);
    store.history.put(archiveId, 'coverage', {
      ...cover('2026-01-01', '2026-01-07'),
      accountExternalId: 'acc-1',
      pendingCount: 0,
    });
    const analytics = createAnalytics(store, { today: () => '2026-01-08' });
    const insights = analytics.insights({ from: '2026-01-01', to: '2026-01-08' });
    assert.equal(insights.accounts.bank, undefined, 'cash accounts are not investment insights');
    const series = insights.cash.bank.series;
    assert.equal(series.at(-1).date, '2026-01-07');
    assert.equal(series.at(-1).derived, undefined);
    assert.equal(series[0].total, '100.00');
    assert.equal(insights.cash.bank.derived, 6);
    assert.equal(analytics.firstBalanceDate(), '2026-01-01', 'dated FX must reach the coverage start');
  });
});
