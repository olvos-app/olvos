// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// How much each holding added to or took from a period's change, with unknown gains named.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createAnalytics } from '../../../server/investments/analytics.mjs';
import { demoDetails, demoWorkspace } from '../../../shared/app/seed.mjs';
import { contributions } from '../../../shared/investments/contributions.mjs';
import { withStore } from '../../lib/store.mjs';

const from = '2026-03-01';
const to = '2026-03-31';
const position = (symbol, openedAt, pnl, extra = {}) => ({ symbol, name: symbol, openedAt, pnl, ...extra });

test('sales, dividends and new purchases count; older holdings without prices are named as unknown', () => {
  const r = contributions({
    today: to,
    from,
    to,
    positions: [position('NEW', '2026-03-10', 50), position('OLD', '2025-01-01', 900)],
    trades: [
      { symbol: 'SOLD', name: 'Sold Co', closedAt: '2026-03-15T10:00:00Z', pnl: 200 },
      { symbol: 'PAST', closedAt: '2026-01-15', pnl: 999 },
    ],
    income: [{ date: '2026-03-20', amount: 12, symbol: 'NEW', name: 'NEW' }],
  });
  assert.deepEqual(
    r.items.map(i => [i.key, i.total]),
    [
      ['SOLD', 200],
      ['NEW', 62],
    ],
  );
  assert.equal(r.unknown, 1);
  assert.equal(r.total, 262);
});

test('all time needs no starting value, so everything is known', () => {
  const r = contributions({ positions: [position('OLD', '2025-01-01', 900)] });
  assert.equal(r.total, 900);
  assert.equal(r.unknown, 0);
});

test('daily prices fill in older holdings', () => {
  const r = contributions({ from, to, positions: [position('OLD', '2025-01-01', 900)], priceChange: () => 75 });
  assert.deepEqual([r.total, r.unknown], [75, 0]);
});

test('one holding’s parts add up, and big losses rank with big gains', () => {
  const r = contributions({
    today: to,
    from,
    to,
    positions: [position('A', '2026-03-02', 10), position('A', '2026-03-03', 5), position('B', '2026-03-02', -500)],
    trades: [{ symbol: 'A', closedAt: '2026-03-04', pnl: 20 }],
  });
  assert.equal(r.items[0].key, 'B');
  assert.deepEqual([r.items[1].realized, r.items[1].open, r.items[1].total], [20, 15, 35]);
});

test('the top few are shown and the rest summed; a missing amount is unknown, not zero', () => {
  const positions = Array.from({ length: 10 }, (_, i) => position(`S${i}`, '2026-03-02', 100 - i));
  const r = contributions({
    today: to,
    from,
    to,
    positions: [...positions, position('X', '2026-03-02', null)],
    top: 8,
  });
  assert.equal(r.items.length, 8);
  assert.deepEqual([r.others.count, r.others.total], [2, 183]);
  assert.equal(r.total, 955);
  assert.equal(r.unknown, 1);
});

test('a position opened after the period is left out, whether or not its gain is known', () => {
  for (const pnl of [500, null]) {
    const r = contributions({ from, to, today: '2026-10-01', positions: [position('LATER', '2026-06-01', pnl)] });
    assert.deepEqual([r.items.length, r.unknown], [0, 0]);
  }
});

test('a position opened in a past period has an unknown gain, since its reported gain runs to today', () => {
  const r = contributions({ from, to, today: '2026-10-01', positions: [position('HELD', '2026-03-10', 500)] });
  assert.deepEqual([r.items.length, r.unknown], [0, 1]);
});

test('a position opened in a period that runs to today counts in full', () => {
  const r = contributions({ from, to, today: to, positions: [position('HELD', '2026-03-10', 500)] });
  assert.equal(r.total, 500);
});

test('a dividend without a link to its holding is named from its line, as the dividends card names it', async () => {
  await withStore(store => {
    // A quarter: its dividends, and no open gains (no daily prices), so every driver is listed.
    const to = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 100 * 86_400_000).toISOString().slice(0, 10);
    const query = { from, to, currency: 'EUR', rates: { USD: '1', GBP: '1', EUR: '1' } };
    const { items, others } = createAnalytics(store).contributions(query);
    assert.equal(others.count, 0, JSON.stringify(items.map(item => item.name)));
    const income = items.filter(item => item.income > 0);
    assert.ok(income.length > 0, 'sample data needs dividends');
    assert.ok(!items.some(item => item.name === 'Not tied to a holding'));
    // Named for the holding held, with its open gain beside what it paid.
    const ko = items.find(item => item.key === 'KO');
    assert.ok(ko && ko.income > 0 && ko.name === 'Coca-Cola', JSON.stringify(ko));
  });
});

test('a holding bought during a past period is measured from its cost, not from a price before it was held', async () => {
  await withStore(store => {
    const accounts = demoWorkspace()
      .accounts.filter(a => a.id === 'ibkr')
      .map(a => ({ ...a, source: { ...a.source, connectionId: 'broker' } }));
    store.save({ version: 1, demo: false, accounts, transactions: [] });
    const held = { quantity: '1', pnl: '500.00', currency: 'USD', direction: 'Long', leverage: 1, assetClass: 'Stock' };
    store.sources.details = () => ({
      ...demoDetails('demo:broker'),
      trades: [],
      activities: [],
      positions: [
        { ...held, externalId: 'n', symbol: 'NEW', name: 'New', openedAt: '2026-03-10', invested: '100.00' },
        { ...held, externalId: 'o', symbol: 'OLD', name: 'Old', openedAt: '2025-01-01', invested: '10.00' },
        { ...held, externalId: 'c', symbol: 'NOCOST', name: 'No cost', openedAt: '2026-03-10', invested: null },
      ],
    });
    const closeOn = (symbol, currency, date) => (date === from ? '50' : '110');
    const { items, unknown } = createAnalytics(store).contributions({
      from,
      to,
      currency: 'USD',
      rates: { USD: '1', EUR: '1' },
      closeOn,
    });
    assert.deepEqual(Object.fromEntries(items.map(i => [i.key, i.open])), { NEW: 10, OLD: 60 });
    assert.equal(unknown, 1);
  });
});
