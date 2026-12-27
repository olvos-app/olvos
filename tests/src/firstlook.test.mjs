// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a new workspace shows first: how many sources it has, and the first month it can explain.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { firstFlow, singleSource } from '../../src/lib/firstlook.mjs';

test('one source is one connection, or one account of its own', () => {
  const linked = (id, connectionId) => ({ id, source: { connectionId } });
  assert.equal(singleSource([]), false);
  assert.equal(singleSource([{ id: 'a' }]), true);
  assert.equal(singleSource([{ id: 'a' }, { id: 'b' }]), false);
  assert.equal(singleSource([linked('a', 'c1'), linked('b', 'c1')]), true);
  assert.equal(singleSource([linked('a', 'c1'), linked('b', 'c2')]), false);
  assert.equal(singleSource([linked('a', 'c1'), { id: 'b' }]), false);
});

test('the first explained month is the latest one with everything known', () => {
  const month = (name, income, spending, more = {}) => ({ month: name, income, spending, ...more });
  assert.equal(firstFlow([]), null);
  assert.equal(firstFlow([month('2026-10', 0, 0)]), null);
  assert.deepEqual(firstFlow([month('2026-02', 400, 150), month('2026-01', 9, 1), month('2026-03', 0, 0)]), {
    income: 400,
    spending: 150,
    kept: 250,
    period: { start: '2026-02-01', end: '2026-02-28' },
  });
  // Unknown, or short of an amount without a rate: never told as the month's figures.
  assert.equal(firstFlow([month('2026-10', null, 5)]), null);
  assert.equal(firstFlow([month('2026-10', 100, 5, { unconverted: 1 })]), null);
  assert.equal(firstFlow([month('2026-10', 5, 100)])?.kept, -95);
});
