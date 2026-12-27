// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reconciliation never balances itself with a derived cash remainder, current FX or missing rows.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createAnalytics } from '../../../server/investments/analytics.mjs';
import { reconcileAccount } from '../../../server/operations/reconciliation.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { emptyWorkspace, syntheticFetch } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';
const account = {
  id: 'a',
  name: 'Synthetic broker',
  kind: 'Investments',
  currency: 'USD',
  amount: '150.00',
  asOf: '2026-10-01',
  source: { connectionId: 'c', externalAccountId: 'external-a', asOf: '2026-10-01T00:00:00Z' },
};
const details = () => ({
  accountExternalId: 'external-a',
  positionsAsOf: '2026-10-01',
  positions: [{ invested: '100.00', pnl: '20.00', currency: 'USD', direction: 'Long', leverage: 1 }],
  balances: [{ date: '2026-10-01', accounts: [{ currency: 'USD', total: '150.00', cash: '30.00' }] }],
});
const holding = (a = account, d = details(), extra = {}) =>
  reconcileAccount(a, { details: d, ...extra }).checks.find(c => c.id === 'holdings');
test('only independently dated and scoped holdings plus reported cash can agree', () => {
  const result = holding();
  assert.equal(result.status, 'matched');
  assert.equal(result.expected, '150.00');
  assert.equal(result.difference, '0.00');
  assert.equal(holding({ ...account, amount: '151.01' }).difference, '1.01');
  assert.equal(holding({ ...account, amount: '149.99' }).difference, '-0.01');
});

test('missing cash, dates, scope, prices, currency or a safe valuation method are unknown', () => {
  const missingCash = details();
  missingCash.balances[0].accounts[0].cash = null;
  assert.equal(holding(account, missingCash).status, 'unknown');
  for (const d of [
    { ...details(), positionsEvidenceComplete: false },
    { ...details(), positionsAsOf: '2026-09-30' },
    { ...details(), accountExternalId: 'other' },
    { ...details(), positions: [] },
  ]) {
    assert.equal(holding(account, d).status, 'unknown');
  }
  for (const patch of [{ pnl: null }, { currency: 'EUR' }, { direction: 'Short' }, { leverage: 5 }]) {
    const d = details();
    Object.assign(d.positions[0], patch);
    assert.equal(holding(account, d).status, 'unknown');
  }
  const shared = holding(account, { ...details(), accountExternalId: undefined }, { sharedConnection: true });
  assert.equal(shared.status, 'unknown');
  assert.equal(shared.positions, null);
});

test('snapshot agreement is exact in account, currency and timestamp and does not verify cash history', () => {
  const valuation = { accountId: 'a', currency: 'USD', asOf: account.source.asOf, amount: '150.00' };
  const before = JSON.stringify({ account, valuation });
  const report = reconcileAccount(account, { valuations: [valuation] });
  assert.equal(report.checks[0].status, 'matched');
  assert.equal(report.checks.find(c => c.id === 'cash').status, 'unknown');
  for (const patch of [{ accountId: 'other' }, { currency: 'EUR' }, { asOf: '2026-10-01T01:00:00Z' }]) {
    assert.equal(reconcileAccount(account, { valuations: [{ ...valuation, ...patch }] }).checks[0].status, 'unknown');
  }
  assert.equal(JSON.stringify({ account, valuation }), before);
});

test('native currency precision and signed cash are preserved without floating arithmetic', () => {
  const d = details();
  d.positions[0].currency = 'JPY';
  d.positions[0].invested = '100';
  d.positions[0].pnl = '20';
  d.balances[0].accounts[0] = { currency: 'JPY', total: '110', cash: '-10' };
  assert.equal(holding({ ...account, currency: 'JPY', amount: '110' }, d).status, 'matched');
  assert.equal(reconcileAccount({ ...account, source: undefined }).checks[0].status, 'unknown');
});

test('running the report leaves workspace, connection state and saved history unchanged', async () => {
  await withStore(async store => {
    store.save(emptyWorkspace());
    const sources = createSources(store, { fetchImpl: syntheticFetch });
    const connection = sources.connect({
      providerId: 'etoro',
      label: 'Synthetic broker',
      credentials: { apiKey: 'synthetic-public', userKey: 'synthetic-private' },
    });
    const preview = await sources.preview({ connectionId: connection.id });
    await sources.apply({
      connectionId: connection.id,
      previewId: preview.id,
      accountId: 'new',
      fx: '1',
      fxDate: '2026-10-31',
    });
    await sources.details({ connectionId: connection.id });
    const before = store.backup.snapshot();
    const report = createAnalytics(store).reconciliation();
    assert.equal(report.accounts[0].checks[0].status, 'matched');
    assert.equal(report.accounts[0].checks.find(check => check.id === 'cash').status, 'unknown');
    assert.deepEqual(store.backup.snapshot(), before);
  });
});
