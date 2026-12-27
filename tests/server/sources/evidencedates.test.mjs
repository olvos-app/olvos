// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a value rebuilt from history rests on, dated by the evidence itself, and how the net worth sheet tells it.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { evidenceDates } from '../../../server/sources/filesources.mjs';
import { evidenceOf, netWorthParts } from '../../../shared/app/explain.mjs';

test('evidence dates: oldest market price, oldest typed price and oldest buy standing in, each apart', () => {
  const positions = [
    { symbol: 'MKT1', priceDate: '2026-12-18', openedAt: '2025-01-02' },
    { symbol: 'MKT2', priceDate: '2026-12-15', openedAt: '2025-01-02' },
    { symbol: 'TYPED', priceDate: '2026-03-03T00:00:00Z', openedAt: '2024-06-01' },
    { symbol: 'NOPRICE', valueUnknown: true, openedAt: '2026-09-21' },
    { symbol: 'NOPRICE2', valueUnknown: true, openedAt: '2026-10-01' },
  ];
  const quotes = {
    MKT1: { price: '10', date: '2026-12-18' },
    MKT2: { price: '10', date: '2026-12-15' },
    TYPED: { price: '2', date: '2026-03-03', manual: true },
  };
  assert.deepEqual(evidenceDates(positions, quotes), {
    quotedAt: '2026-12-15',
    typedAt: '2026-03-03',
    costSince: '2026-09-21',
  });
  assert.deepEqual(evidenceDates([], {}), { quotedAt: null, typedAt: null, costSince: null });
});

test('net worth parts: dated by the weakest price (the buy only when nothing is priced), old by its own rule', () => {
  const manual = extra => ({ providerId: 'manual', connectionId: 'm', externalAccountId: 'y', ...extra });
  const account = (id, source) => ({
    id,
    name: id,
    kind: 'Investments',
    currency: 'EUR',
    amount: '100.00',
    asOf: '2026-12-20',
    source,
  });
  const { parts } = netWorthParts(
    [
      account('bought only', manual({ costSince: '2026-09-21', atCost: true })),
      account('typed lately', manual({ typedAt: '2026-11-30' })),
      account('typed long ago', manual({ typedAt: '2026-03-03' })),
      account('quoted', manual({ quotedAt: '2026-12-18' })),
      account('quote stopped', manual({ quotedAt: '2026-12-01' })),
      account('priced, one at cost', manual({ quotedAt: '2026-12-18', costSince: '2025-01-02', atCost: true })),
      account('mixed', manual({ quotedAt: '2026-12-18', typedAt: '2026-12-01', costSince: '2026-10-01' })),
      account('cost, typed long ago', manual({ typedAt: '2026-03-03', costSince: '2026-10-01' })),
      account('saved before', manual({ pricedAt: '2026-12-01' })),
      { ...account('refresh stopped', manual({ quotedAt: '2026-12-18' })), asOf: '2026-12-10' },
      { id: 'balance', name: 'balance', kind: 'Cash', currency: 'EUR', amount: '5.00', asOf: '2026-12-19' },
    ],
    amount => Number(amount),
    { currency: 'EUR', today: '2026-12-20' },
  );
  assert.deepEqual(
    parts.map(p => [p.id, p.evidence, p.asOf, p.old]),
    [
      ['bought only', 'cost', '2026-09-21', false],
      ['typed lately', 'typed', '2026-11-30', false],
      ['typed long ago', 'typed', '2026-03-03', true],
      ['quoted', 'quoted', '2026-12-18', false],
      ['quote stopped', 'quoted', '2026-12-01', true],
      ['priced, one at cost', 'quoted', '2026-12-18', false],
      ['mixed', 'typed', '2026-12-01', false],
      ['cost, typed long ago', 'typed', '2026-03-03', true],
      ['saved before', 'quoted', '2026-12-01', true],
      ['refresh stopped', 'quoted', '2026-12-18', true],
      ['balance', null, '2026-12-19', false],
    ],
  );
  // Priced holdings beside one at cost: dated by the price, with the cost said apart.
  assert.equal(parts.find(p => p.id === 'priced, one at cost').atCost, true);
  assert.deepEqual(evidenceOf({}), { evidence: null, date: null });
});

test('what is old is said with its own kind and date, never pinned on a fresh price', () => {
  const manual = extra => ({ providerId: 'manual', connectionId: 'm', externalAccountId: 'y', ...extra });
  const account = (id, source, asOf = '2026-12-22') => ({
    id,
    name: id,
    kind: 'Investments',
    currency: 'EUR',
    amount: '100.00',
    asOf,
    source,
  });
  const { parts } = netWorthParts(
    [
      account('fresh typed, old quote', manual({ typedAt: '2026-12-20', quotedAt: '2026-12-01' })),
      account('old typed, fresh quote', manual({ typedAt: '2026-08-01', quotedAt: '2026-12-21' })),
      account('both old', manual({ typedAt: '2026-08-01', quotedAt: '2026-12-01' })),
      account('both fresh', manual({ typedAt: '2026-12-20', quotedAt: '2026-12-21' })),
      account('refresh stopped', manual({ quotedAt: '2026-12-21' }), '2026-12-10'),
      account('quote on day 7', manual({ quotedAt: '2026-12-15' })),
      account('quote on day 8', manual({ quotedAt: '2026-12-14' })),
      account('typed on day 92', manual({ typedAt: '2026-09-21' })),
      account('typed on day 93', manual({ typedAt: '2026-09-20' })),
      account('bought only', manual({ costSince: '2026-01-02', atCost: true })),
      account('saved before', manual({ pricedAt: '2026-12-01T09:00:00Z' })),
    ],
    amount => Number(amount),
    { currency: 'EUR', today: '2026-12-22' },
  );
  assert.deepEqual(
    parts.map(p => [p.id, p.evidence, p.asOf, p.stale]),
    [
      ['fresh typed, old quote', 'typed', '2026-12-20', { kind: 'quoted', date: '2026-12-01' }],
      ['old typed, fresh quote', 'typed', '2026-08-01', { kind: 'typed', date: '2026-08-01' }],
      ['both old', 'typed', '2026-08-01', { kind: 'typed', date: '2026-08-01' }],
      ['both fresh', 'typed', '2026-12-20', null],
      ['refresh stopped', 'quoted', '2026-12-21', { kind: 'refresh', date: '2026-12-10' }],
      ['quote on day 7', 'quoted', '2026-12-15', null],
      ['quote on day 8', 'quoted', '2026-12-14', { kind: 'quoted', date: '2026-12-14' }],
      ['typed on day 92', 'typed', '2026-09-21', null],
      ['typed on day 93', 'typed', '2026-09-20', { kind: 'typed', date: '2026-09-20' }],
      // A buy price is said for what it is, never old.
      ['bought only', 'cost', '2026-01-02', null],
      ['saved before', 'quoted', '2026-12-01', { kind: 'quoted', date: '2026-12-01' }],
    ],
  );
  assert.deepEqual(
    parts.map(p => p.old),
    parts.map(p => p.stale !== null),
  );
});
