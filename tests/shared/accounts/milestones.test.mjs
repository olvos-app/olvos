// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Round net worth amounts reached, how long each took, and when the next may come.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { milestones, milestoneStep } from '../../../shared/accounts/milestones.mjs';

test('the step is a round 1, 2, 2.5 or 5 that gives at most ten milestones', () => {
  assert.equal(milestoneStep(87_000), 10_000);
  assert.equal(milestoneStep(180_000), 20_000);
  assert.equal(milestoneStep(240_000), 25_000);
  assert.equal(milestoneStep(450_000), 50_000);
  assert.equal(milestoneStep(1_200_000), 200_000);
  assert.equal(milestoneStep(0), null);
});

test('milestones: first month each amount was reached, how long it took, and when the next comes at last year’s pace', () => {
  const rows = [
    ['2025-10', 8_000],
    ['2025-11', 9_500],
    ['2026-01', 12_000],
    ['2026-03', 11_000],
    ['2026-06', 21_000],
    ['2026-10', 24_000],
  ].map(([month, netWorth]) => ({ month, netWorth }));
  const result = milestones(rows, { step: 5_000 });
  assert.deepEqual(result.reached, [
    { amount: 10_000, month: '2026-01', months: 3 },
    { amount: 15_000, month: '2026-06', months: 5 },
    { amount: 20_000, month: '2026-06', months: 0 },
  ]);
  assert.equal(result.next.amount, 25_000);
  assert.equal(result.next.remaining, 1_000);
  // 16,000 gained over 12 months: about 1,333 a month, so the next one comes in a month.
  assert.equal(result.next.month, '2026-11');
  assert.equal(Math.round(result.next.progress * 100), 80);
});

test('no estimate when net worth has been falling, and nothing without two months', () => {
  const falling = milestones(
    [
      { month: '2026-01', netWorth: 30_000 },
      { month: '2026-06', netWorth: 26_000 },
    ],
    { step: 5_000 },
  );
  assert.deepEqual([falling.reached, falling.next.amount, falling.next.month], [[], 30_000, null]);
  assert.equal(milestones([{ month: '2026-01', netWorth: 1 }]), null);
});

test('a short history that crosses no round amount gets finer steps sized to how far it moved', () => {
  const rows = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10'].map((month, i) => ({
    month,
    netWorth: 121_000 + i * 4_000,
  }));
  const result = milestones(rows);
  assert.equal(result.step, 5_000);
  assert.deepEqual(
    result.reached.map(r => r.amount),
    [125_000, 130_000, 135_000],
  );
});

test('a start in a debt far larger than anything owned since gives a readable list', () => {
  const rows = [
    { month: '2026-01', netWorth: -900_000_000_000 },
    { month: '2026-02', netWorth: 20 },
  ];
  assert.ok(milestones(rows).reached.length <= 201);
});
