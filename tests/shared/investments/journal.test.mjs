// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Closed trades summed up: wins and losses, by tag, class and account, unknown where a result is.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createAnalytics } from '../../../server/investments/analytics.mjs';
import { createHoldingNotes } from '../../../server/investments/holdingnotes.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { tradeJournal } from '../../../shared/investments/journal.mjs';
import { withStore } from '../../lib/store.mjs';

const row = (name, closedAt, result, openedAt) => ({ name, closedAt: `${closedAt}T10:00:00Z`, openedAt, result });

test('wins, losses, averages, holding time, best and worst, month by month', () => {
  const journal = tradeJournal([
    row('EXA', '2026-03-10', 120, '2026-03-01'),
    row('EXB', '2026-03-20', -40, '2026-02-18'),
    row('EXC', '2026-04-02', 60, '2026-04-01T09:00:00Z'),
    row('EXD', '2026-04-05', 0),
    row('EXE', '2026-04-06', null, '2026-01-06'),
  ]);
  assert.equal(journal.count, 5);
  assert.equal(journal.known, 4, 'a trade without a result is counted, not judged');
  assert.deepEqual([journal.wins, journal.losses], [2, 1]);
  assert.equal(journal.winRate, 0.5, 'two wins of four known; breaking even is not a win');
  assert.equal(journal.total, 140);
  assert.deepEqual([journal.averageWin, journal.averageLoss], [90, -40]);
  // 9, 30, 1 and 90 days (the unknown result still has a holding time).
  assert.equal(journal.averageDays, 32.5);
  assert.deepEqual(journal.best, { name: 'EXA', result: 120, closedAt: '2026-03-10' });
  assert.deepEqual(journal.worst, { name: 'EXB', result: -40, closedAt: '2026-03-20' });
  assert.deepEqual(journal.months, [
    { month: '2026-03', count: 2, wins: 1, total: 80 },
    { month: '2026-04', count: 3, wins: 1, total: 60 },
  ]);
});

test('results by tag: a trade counts under each of its tags, untagged trades gather last, none when nothing is tagged', () => {
  assert.deepEqual(tradeJournal([row('EXA', '2026-03-10', 120)]).tags, []);
  const journal = tradeJournal([
    { ...row('EXA', '2026-03-10', 120), tags: ['core', 'dividend'] },
    { ...row('EXB', '2026-03-20', -40), tags: ['Core'] },
    { ...row('EXC', '2026-04-02', -300), tags: ['a tip'] },
    { ...row('EXD', '2026-04-03', null), tags: ['a tip'] },
    row('EXE', '2026-04-06', 15),
  ]);
  assert.deepEqual(journal.tags, [
    { tag: 'a tip', count: 2, known: 1, wins: 0, total: -300 },
    { tag: 'dividend', count: 1, known: 1, wins: 1, total: 120 },
    { tag: 'core', count: 2, known: 2, wins: 1, total: 80 },
    { tag: null, count: 1, known: 1, wins: 1, total: 15 },
  ]);
  assert.equal(journal.total, -205, 'the overall total counts each trade once');
});

test('profit factor and win-to-loss compare wins with losses, and are unknown without both', () => {
  const journal = tradeJournal([
    row('EXA', '2026-03-10', 120),
    row('EXB', '2026-03-11', 60),
    row('EXC', '2026-03-12', -45),
  ]);
  assert.equal(journal.profitFactor, 4, '180 won for every 45 lost');
  assert.equal(journal.winToLoss, 2, 'a usual win of 90 beside a usual loss of 45');
  for (const rows of [
    [row('EXA', '2026-03-10', 120)],
    [row('EXB', '2026-03-10', -40)],
    [row('EXC', '2026-03-10', 0)],
    [],
  ]) {
    const lone = tradeJournal(rows);
    assert.deepEqual([lone.profitFactor, lone.winToLoss], [null, null]);
  }
});

test('results by asset class, account and how long each was held', () => {
  const journal = tradeJournal([
    { ...row('EXA', '2026-03-10', 120, '2026-03-01'), assetClass: 'Stock', account: 'Broker' },
    { ...row('EXB', '2026-03-20', -40, '2025-12-01'), assetClass: 'ETF', account: 'Broker' },
    { ...row('EXC', '2026-04-02', 60, '2024-01-01'), assetClass: 'Stock', account: 'Wallet' },
    { ...row('EXD', '2026-04-03', null, '2026-03-04'), assetClass: 'Stock', account: 'Wallet' },
    row('EXE', '2026-04-06', 15),
  ]);
  assert.deepEqual(journal.classes, [
    { name: 'Stock', count: 3, known: 2, wins: 2, total: 180 },
    { name: 'ETF', count: 1, known: 1, wins: 0, total: -40 },
    { name: null, count: 1, known: 1, wins: 1, total: 15 },
  ]);
  assert.deepEqual(journal.accounts, [
    { id: 'Broker', name: 'Broker', count: 2, known: 2, wins: 1, total: 80 },
    { id: 'Wallet', name: 'Wallet', count: 2, known: 1, wins: 1, total: 60 },
    { id: null, name: null, count: 1, known: 1, wins: 1, total: 15 },
  ]);
  const twins = tradeJournal([
    { ...row('EXA', '2026-03-10', 120), account: 'Broker', accountId: 'a1' },
    { ...row('EXB', '2026-03-11', -40), account: 'Broker', accountId: 'a2' },
  ]);
  assert.deepEqual(twins.accounts, [
    { id: 'a1', name: 'Broker', count: 1, known: 1, wins: 1, total: 120 },
    { id: 'a2', name: 'Broker', count: 1, known: 1, wins: 0, total: -40 },
  ]);
  // 9 and 30 days, 109 days, 822 days; the trade without an opening date is in none.
  assert.deepEqual(journal.spans, [
    { span: 'short', count: 2, known: 1, wins: 1, total: 120 },
    { span: 'medium', count: 1, known: 1, wins: 0, total: -40 },
    { span: 'long', count: 1, known: 1, wins: 1, total: 60 },
  ]);
  assert.deepEqual(tradeJournal([]).spans, []);
});

test('nothing closed, or nothing known, reports unknowns rather than zeros', () => {
  const empty = tradeJournal([]);
  assert.deepEqual(
    [empty.count, empty.winRate, empty.averageWin, empty.averageDays, empty.best],
    [0, null, null, null, null],
  );
  const unknown = tradeJournal([row('EXA', '2026-03-10', null), { name: 'bad', closedAt: 'yesterday', result: 5 }]);
  assert.deepEqual([unknown.count, unknown.known, unknown.winRate, unknown.total], [1, 0, null, 0]);
});

test('the journal reads closed trades in the period, at the share owned, converted, with unconvertible sources named', async () => {
  await withStore(store => {
    const account = {
      ...demoWorkspace().accounts.find(a => a.id === 'ibkr'),
      id: 'broker',
      name: 'Synthetic broker',
      currency: 'USD',
      amount: '1000.00',
      share: 50,
      source: { providerId: 'sample', connectionId: 'sample', externalAccountId: 'one', asOf: '2026-03-31T09:00:00Z' },
    };
    store.save({ version: 1, demo: false, accounts: [account], transactions: [] });
    store.sources.put({ id: 'sample', providerId: 'sample' }, {});
    const trade = (id, openedAt, closedAt, pnl, currency = 'USD') => ({
      externalId: id,
      symbol: id,
      name: id,
      openedAt,
      closedAt,
      pnl,
      invested: '100.00',
      currency,
    });
    store.sources.putDetails('sample', {
      version: 1,
      fetchedAt: '2026-03-31T09:00:00Z',
      positions: [],
      trades: [
        trade('EXA', '2026-02-01T10:00:00Z', '2026-03-01T10:00:00Z', '40.00'),
        trade('EXB', '2026-02-10T10:00:00Z', '2026-03-05T10:00:00Z', '-10.00'),
        trade('EXC', '2026-01-01T10:00:00Z', '2026-01-15T10:00:00Z', '99.00'),
        trade('EXD', '2026-02-10T10:00:00Z', '2026-03-06T10:00:00Z', '5.00', 'XXX'),
      ],
      copies: [],
      activities: [],
      balances: [],
      coverage: {},
      warnings: [],
    });
    const analytics = createAnalytics(store, { today: () => '2026-04-01' });
    const journal = analytics.journal({
      from: '2026-03-01',
      to: '2026-03-31',
      currency: 'EUR',
      rates: { EUR: '1', USD: '2' },
    });
    assert.equal(journal.count, 3, 'January is outside the period');
    assert.equal(journal.known, 2, 'a result in a currency without a rate is counted but not judged');
    assert.deepEqual(journal.unknown, ['Synthetic broker']);
    assert.deepEqual(journal.tags, [], 'no tags until a person writes one');
    // The person's tags: one on the closed position itself, one on the holding with the same symbol.
    const notes = createHoldingNotes(store, { today: () => '2026-04-01' });
    notes.save({ kind: 'trade', key: 'broker:EXA', note: 'Took the gain.', tags: 'momentum' });
    notes.save({
      kind: 'holding',
      key: JSON.stringify(['isin', 'Stock', 'XX0000000002']),
      tags: ['Core'],
      symbol: 'EXB',
      name: 'Example B',
    });
    const tagged = analytics.journal({
      from: '2026-03-01',
      to: '2026-03-31',
      currency: 'EUR',
      rates: { EUR: '1', USD: '2' },
      notes: notes.list(),
    });
    assert.deepEqual(tagged.tags, [
      { tag: 'momentum', count: 1, known: 1, wins: 1, total: 10 },
      { tag: 'Core', count: 1, known: 1, wins: 0, total: -2.5 },
      { tag: null, count: 1, known: 0, wins: 0, total: 0 },
    ]);
    // Half of 40 USD and of -10 USD, at 2 USD to the euro.
    assert.equal(journal.total, 7.5);
    assert.deepEqual([journal.averageWin, journal.averageLoss], [10, -2.5]);
  });
});
