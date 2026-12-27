// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Health notes are based on saved dates and local connection state, never guessed live values.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { connectors } from '../../../server/connectors/index.mjs';
import { sourceIssues } from '../../../shared/app/sourcehealth.mjs';
const today = '2026-10-31';
const account = { asOf: today, source: {} };
const keys = issues => issues.map(issue => issue.key);
test('connection problems and expired consent remain visible even with a recent balance', () => {
  assert.deepEqual(keys(sourceIssues(account, { status: 'disconnected' }, null, today)), ['disconnected']);
  assert.deepEqual(keys(sourceIssues(account, { status: 'ready', consentExpiresAt: '2026-10-30' }, null, today)), [
    'expired',
  ]);
  const failed = sourceIssues(account, { status: 'ready', lastError: 'do not echo provider internals' }, null, today);
  assert.deepEqual(keys(failed), ['failed']);
  assert.doesNotMatch(JSON.stringify(failed), /internals/);
  // One that is read again by itself needs nobody yet; one that isn't does.
  const retrying = { status: 'error', lastError: 'Synthetic', nextSyncAt: '2026-11-01T12:00:00Z' };
  assert.deepEqual(sourceIssues(account, retrying, null, today), []);
  assert.deepEqual(keys(sourceIssues(account, { ...retrying, nextSyncAt: null }, null, today)), ['failed']);
  assert.deepEqual(keys(sourceIssues(account, { status: 'ready', consentExpiresAt: '2026-11-10' }, null, today)), [
    'expiresSoon',
  ]);
});
test('manual and connected values use explicit age thresholds, and future dates are not called stale', () => {
  assert.deepEqual(sourceIssues(account, null, null, today), []);
  assert.deepEqual(sourceIssues({ asOf: '2026-10-01', source: {} }, null, null, today), [
    { key: 'staleSynced', count: 30 },
  ]);
  assert.deepEqual(sourceIssues({ asOf: '2026-10-01' }, null, null, today), []);
  assert.deepEqual(sourceIssues({ asOf: '2026-01-01' }, null, null, today), [{ key: 'staleManual', count: 303 }]);
  // Holdings added by hand are never synced; what stopped is the app refreshing their prices.
  const byHand = { asOf: '2026-01-01', source: { providerId: 'manual', connectionId: 'm', externalAccountId: 'y' } };
  assert.deepEqual(sourceIssues(byHand, { status: 'ready' }, null, today), [{ key: 'staleRefresh', count: 303 }]);
  assert.deepEqual(sourceIssues({ asOf: '2026-11-01', source: {} }, null, null, today), []);
});
test('a connected account is as fresh as its last read, whatever day the source dates its value', () => {
  const quiet = { asOf: '2026-03-01', source: { providerId: 'bank', syncedAt: '2026-10-30T08:00:00.000Z' } };
  assert.deepEqual(sourceIssues(quiet, { status: 'ready' }, null, today), []);
  // Not read for a while: stale, counted from the last read.
  const unread = { asOf: '2026-03-01', source: { providerId: 'bank', syncedAt: '2026-10-01T08:00:00.000Z' } };
  assert.deepEqual(sourceIssues(unread, { status: 'ready' }, null, today), [{ key: 'staleSynced', count: 30 }]);
});
test('incomplete activity is said for a connected account only, and at-cost valuations describe their limit', () => {
  const issues = sourceIssues({ ...account, source: { atCost: true } }, null, { cashMovementsComplete: false }, today);
  assert.deepEqual(keys(issues), ['atCost', 'cashIncomplete']);
  // An account kept by hand never has its deposits read: no note for something it can never have.
  assert.deepEqual(sourceIssues({ asOf: today }, null, { cashMovementsComplete: false }, today), []);
  assert.deepEqual(
    sourceIssues({ asOf: today, source: { providerId: 'manual' } }, null, { cashMovementsComplete: false }, today),
    [],
  );
});
test('a history that starts after the period is not something to review; one that stops short of its end is', () => {
  const synced = { asOf: today, source: { providerId: 'bank' } };
  const change = (from, to, startDate = '2026-08-02') => ({
    cashMovementsComplete: false,
    startDate,
    endDate: today,
    coverage: { from, to },
  });
  // A bank that gives its last 90 days, known right up to today.
  assert.deepEqual(sourceIssues(synced, null, change('2026-08-02', today), today), []);
  // Known from the start but not lately, or not at all.
  assert.deepEqual(keys(sourceIssues(synced, null, change('2025-01-01', '2026-09-30', '2025-11-01'), today)), [
    'cashIncomplete',
  ]);
  assert.deepEqual(keys(sourceIssues(synced, null, change(null, null), today)), ['cashIncomplete']);
  // Values from before the first known movement: deposits in between would read as growth.
  assert.deepEqual(keys(sourceIssues(synced, null, change('2026-08-26', today, '2025-12-01'), today)), [
    'cashIncomplete',
  ]);
  // A gap in the past is history, not a connection to fix, and says the first day that is known.
  assert.deepEqual(sourceIssues(synced, null, change('2026-08-26', today, '2025-12-01'), today), [
    { key: 'cashIncomplete', history: true, date: '2026-08-26' },
  ]);
  assert.deepEqual(sourceIssues(synced, null, change(null, null), today), [{ key: 'cashIncomplete', history: true }]);
  // Known from before the period but not lately: the missing end is named, not the first known day.
  assert.deepEqual(sourceIssues(synced, null, change('2025-01-01', '2026-09-30', '2025-11-01'), today), [
    { key: 'cashIncomplete', history: true, until: '2026-09-30' },
  ]);
  // Missing at both ends: both days are said.
  assert.deepEqual(sourceIssues(synced, null, change('2026-08-26', '2026-09-30', '2025-12-01'), today), [
    { key: 'cashIncomplete', history: true, date: '2026-08-26', until: '2026-09-30' },
  ]);
  // Only one end known: nothing to name.
  assert.deepEqual(sourceIssues(synced, null, change('2026-08-26', null, '2025-12-01'), today), [
    { key: 'cashIncomplete', history: true },
  ]);
  // A past period ends on its own last day.
  const past = {
    cashMovementsComplete: false,
    startDate: '2026-05-01',
    endDate: '2026-06-30',
    coverage: { from: '2026-05-01', to: '2026-07-15' },
  };
  assert.deepEqual(sourceIssues(synced, null, past, today), []);
});

test('a source that hands over dated snapshots is never stamped as read today', async () => {
  // Their balances keep the day the source gives them, so an old report read again still reads as old.
  assert.deepEqual(
    ['ibkr', 'simplefin', 'etoro', 'enablebanking'].map(id => connectors.get(id).datedBalances),
    [true, true, false, false],
  );
});
