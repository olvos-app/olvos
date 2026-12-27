// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Overview's "Earned": the change less the money added, and only when every movement of money is known.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { earnedFromStart, earnedOf } from '../../../shared/accounts/combined.mjs';

const base = { change: 233.28, netDeposits: 455.58, cashMovementsComplete: true, unknownFlows: 0 };

test('earned is the change less the money added', () => {
  assert.equal(Math.round(earnedOf(base) * 100) / 100, -222.3);
  assert.equal(earnedOf({ ...base, change: 100, netDeposits: 0 }), 100);
});

test('earned is unknown when a deposit or withdrawal could be missing or unconverted', () => {
  // A balance up by a deposit that wasn't imported would otherwise read as earned.
  assert.equal(earnedOf({ ...base, cashMovementsComplete: false }), null);
  assert.equal(earnedOf({ ...base, unknownFlows: 1 }), null);
});

test('earned is unknown without a change or the money added', () => {
  assert.equal(earnedOf({ ...base, change: null }), null);
  assert.equal(earnedOf({ ...base, netDeposits: null }), null);
  assert.equal(earnedOf(null), null);
});

test('a period gain across accounts is unknown when any account’s change is unknown', async () => {
  const accounts = [
    { id: 'a', currency: 'EUR' },
    { id: 'b', currency: 'EUR' },
  ];
  const change = {
    currency: 'EUR',
    start: '1000.00',
    end: '1100.00',
    change: 100,
    netDeposits: 0,
    startDate: '2026-09-30',
    cashMovementsComplete: true,
    unconverted: 0,
    coverage: { to: '2026-12-20' },
  };
  const convert = amount => Number(amount);
  const from = '2026-10-01';
  // One known, one missing: the known part isn't passed off as the whole.
  assert.equal(
    earnedFromStart(accounts, a => (a.id === 'a' ? change : null), convert, from),
    null,
  );
  assert.equal(
    earnedFromStart(accounts, a => (a.id === 'a' ? change : undefined), convert, from),
    null,
  );
  assert.equal(
    earnedFromStart(accounts, () => null, convert, from),
    null,
  );
  assert.equal(
    earnedFromStart(accounts, () => change, convert, from),
    200,
  );
  // A change starting on or after the period's first day, or no period, says nothing about the period.
  assert.equal(
    earnedFromStart(accounts, () => ({ ...change, startDate: from }), convert, from),
    null,
  );
  assert.equal(
    earnedFromStart(accounts, () => ({ ...change, startDate: null }), convert, from),
    null,
  );
  assert.equal(
    earnedFromStart(accounts, () => change, convert, null),
    null,
  );
  // Missing money movements leave it unknown too.
  assert.equal(
    earnedFromStart(accounts, () => ({ ...change, cashMovementsComplete: false }), convert, from),
    null,
  );
  // A shared account counts at its share.
  assert.equal(
    earnedFromStart([{ id: 'a', currency: 'EUR', share: 50 }], () => change, convert, from),
    50,
  );
});
