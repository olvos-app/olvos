// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The monthly record of net worth: growth apart from saving, and a month kept as it was.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createSnapshots } from '../../../server/accounts/snapshots.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { monthlyRows } from '../../../shared/accounts/snapshots.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore as inStore } from '../../lib/store.mjs';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

test('growth leaves out what was saved, so saving isn’t a return', () => {
  const rows = monthlyRows([
    { month: '2026-01', netWorth: 1000, saved: 0 },
    { month: '2026-02', netWorth: 1500, saved: 500 },
    { month: '2026-03', netWorth: 1650, saved: 0 },
  ]);
  assert.equal(rows[0].growth, null);
  assert.equal(rows[1].growth, 0);
  assert.equal(rows[1].index, 100);
  near(rows[2].percent, 10);
  near(rows[2].index, 110);
});

test('index compounds; drawdown is measured from the peak and recovers', () => {
  const rows = monthlyRows([
    { month: '2026-01', netWorth: 1000, saved: 0 },
    { month: '2026-02', netWorth: 1100, saved: 0 },
    { month: '2026-03', netWorth: 990, saved: 0 },
    { month: '2026-04', netWorth: 1188, saved: 0 },
  ]);
  near(rows[2].index, 99);
  near(rows[2].drawdown, -10);
  near(rows[3].index, 118.8);
  assert.equal(rows[3].drawdown, 0);
});

test('a month without transactions is unknown: its change isn’t called growth', () => {
  const rows = monthlyRows([
    { month: '2026-01', netWorth: 1000, saved: 0 },
    { month: '2026-02', netWorth: 1500, saved: null },
    { month: '2026-03', netWorth: 1650, saved: 0 },
  ]);
  assert.deepEqual([rows[1].change, rows[1].growth, rows[1].percent, rows[1].index], [500, null, null, 100]);
  near(rows[2].index, 110);
});

test('no return on nothing: a start at or below zero leaves it unknown', () => {
  const rows = monthlyRows([
    { month: '2026-01', netWorth: -500, saved: 0 },
    { month: '2026-02', netWorth: -400, saved: 0 },
  ]);
  assert.equal(rows[1].percent, null);
  assert.equal(rows[1].growth, 100);
  assert.equal(rows[1].index, 100);
});

const home = {
  id: 'h',
  name: 'Flat',
  institution: 'Manual',
  kind: 'Property',
  currency: 'EUR',
  amount: '200000.00',
  asOf: '2026-03-01',
  fx: '1',
  fxDate: '2026-03-01',
  valuations: [
    { date: '2026-01-01', amount: '190000.00' },
    { date: '2026-03-01', amount: '200000.00' },
  ],
};
const debt = {
  id: 'd',
  name: 'Loan',
  institution: 'Manual',
  kind: 'Debt',
  currency: 'EUR',
  amount: '50000.00',
  asOf: '2026-01-01',
  fx: '1',
  fxDate: '2026-01-01',
};
const broker = {
  id: 'b',
  name: 'Broker',
  institution: 'X',
  kind: 'Investments',
  currency: 'EUR',
  amount: '11000.00',
  asOf: '2026-03-01',
  fx: '1',
  fxDate: '2026-03-01',
  source: { providerId: 'x', connectionId: 'c', externalAccountId: 'e', asOf: '2026-03-01T00:00:00Z' },
};

async function withStore(run, accounts = [home, debt], demo = false) {
  await inStore(async store => {
    store.save({ ...emptyWorkspace(), demo, accounts, transactions: [] });
    await run(store);
  });
}

test('months are rebuilt from history, with debts subtracted, and the current one is real', () =>
  withStore(store => {
    const { rows } = createSnapshots(store, () => ({})).months({ today: '2026-03-20' });
    assert.deepEqual(
      rows.map(r => [r.month, r.netWorth, r.rebuilt, r.running]),
      [
        ['2026-01', 140000, true, false],
        ['2026-02', 140000, true, false],
        ['2026-03', 150000, false, true],
      ],
    );
  }));

test('a snapshot keeps its month as it was, whatever changes later', () =>
  withStore(store => {
    const snapshots = createSnapshots(store, () => ({}));
    snapshots.capture('2026-03-20');
    store.saveAccounts({
      ...store.accounts(),
      accounts: [{ ...home, amount: '500000.00', asOf: '2026-04-01', valuations: [] }, debt],
    });
    const { rows } = snapshots.months({ today: '2026-04-02' });
    assert.equal(rows.find(r => r.month === '2026-03').netWorth, 150000);
    assert.equal(rows.find(r => r.month === '2026-03').rebuilt, false);
    assert.equal(rows.find(r => r.month === '2026-04').netWorth, 450000);
  }));

test('within a month the latest capture wins', () =>
  withStore(store => {
    const snapshots = createSnapshots(store, () => ({}));
    snapshots.capture('2026-03-02');
    store.saveAccounts({ ...store.accounts(), accounts: [{ ...home, amount: '210000.00' }, debt] });
    snapshots.capture('2026-03-30');
    const saved = store.cache.get('snapshots');
    assert.equal(saved.length, 1);
    assert.equal(saved[0].date, '2026-03-30');
  }));

test('months before a connected account is known are left out, not guessed', () =>
  withStore(
    store => {
      const series = {
        b: [
          { date: '2026-02-10', total: '10000.00' },
          { date: '2026-03-01', total: '11000.00' },
        ],
      };
      const { rows } = createSnapshots(store, () => series).months({ today: '2026-03-20' });
      assert.deepEqual(
        rows.map(r => r.month),
        ['2026-02', '2026-03'],
      );
      assert.equal(rows[0].netWorth, 150000);
      assert.equal(rows[1].netWorth, 161000);
    },
    [home, debt, broker],
  ));

test('accounts with no past values are named, so a short history explains itself', () =>
  withStore(
    store => {
      const { rows, unknown } = createSnapshots(store, () => ({})).months({ today: '2026-03-20' });
      assert.deepEqual(
        rows.map(r => r.month),
        ['2026-03'],
      );
      assert.deepEqual(unknown, ['Broker']);
    },
    [home, debt, broker],
  ));

test('sample data is never recorded', () =>
  withStore(
    store => {
      createSnapshots(store, () => ({})).capture('2026-03-20');
      assert.equal(store.cache.get('snapshots') ?? null, null);
    },
    [home],
    true,
  ));

test('a closed account counts in months before it was archived; a hidden one in none, saved or rebuilt', () =>
  withStore(
    store => {
      const { rows } = createSnapshots(store, () => ({})).months({ today: '2026-03-20' });
      assert.deepEqual(
        rows.map(r => [r.month, r.netWorth]),
        [
          ['2026-01', 140000],
          ['2026-02', 190000],
          ['2026-03', 200000],
        ],
      );
    },
    [home, { ...debt, status: 'archived', archivedOn: '2026-02-15' }],
  ));

test('hiding an account takes it out of months already saved', () =>
  withStore(store => {
    const snapshots = createSnapshots(store, () => ({}));
    snapshots.capture('2026-02-20');
    store.saveAccounts({ ...store.accounts(), accounts: [home, { ...debt, status: 'hidden' }] });
    const { rows } = snapshots.months({ today: '2026-03-20' });
    assert.deepEqual(
      rows.map(r => [r.month, r.netWorth, r.rebuilt]),
      [
        ['2026-01', 190000, true],
        ['2026-02', 200000, false], // as saved that day (the flat's value then), less nothing: the loan is hidden now
        ['2026-03', 200000, false],
      ],
    );
    assert.deepEqual(
      store.cache
        .get('snapshots')
        .at(-1)
        .accounts.map(a => a.id),
      ['h'],
      'a capture leaves the hidden account out',
    );
  }));

test('a saved month leaves out an account closed before it was saved', () =>
  withStore(store => {
    const snapshots = createSnapshots(store, () => ({}));
    snapshots.capture('2026-02-20');
    store.saveAccounts({
      ...store.accounts(),
      accounts: [home, { ...debt, status: 'archived', archivedOn: '2026-02-10' }],
    });
    const { rows } = snapshots.months({ today: '2026-03-20' });
    assert.deepEqual(
      rows.map(r => [r.month, r.netWorth]),
      [
        ['2026-01', 140000],
        ['2026-02', 200000],
        ['2026-03', 200000],
      ],
    );
  }));

test('history counts an account only from when it is known to exist, and never calls its arrival growth', async () => {
  await inStore(store => {
    const account = (id, kind, amount, asOf) => ({
      id,
      name: id,
      institution: 'Manual',
      kind,
      currency: 'EUR',
      amount,
      asOf,
      fx: '1',
      fxDate: asOf,
    });
    const pay = (id, accountId, date, amount, kind = 'Income') => ({
      id,
      accountId,
      date,
      description: 'Synthetic',
      amount,
      kind,
      category: kind === 'Income' ? 'Salary' : 'Groceries',
    });
    store.save({
      ...emptyWorkspace(),
      accounts: [account('bank', 'Cash', '3000.00', '2026-10-31'), account('loan', 'Debt', '5000.00', '2026-11-15')],
      transactions: [pay('a', 'bank', '2026-09-05', '1000.00'), pay('b', 'bank', '2026-10-05', '1000.00')],
    });
    const { rows } = createSnapshots(store, () => ({})).months({ today: '2026-12-10', record: false });
    const by = Object.fromEntries(rows.map(r => [r.month, r]));
    assert.equal(by['2026-10'].netWorth, 3000, 'no loan before its first value');
    assert.equal(by['2026-11'].netWorth, -2000, 'the loan from its first value on');
    assert.equal(by['2026-11'].growth, null, 'its arrival is not a loss');
  });
});

test('a month whose snapshot came before some of its payments has unknown growth, and so does the next', async () => {
  await inStore(store => {
    const bank = (amount, asOf) => ({
      id: 'c',
      name: 'Bank',
      institution: 'Manual',
      kind: 'Cash',
      currency: 'EUR',
      amount,
      asOf,
      fx: '1',
      fxDate: asOf,
    });
    const pay = (id, date, amount) => ({
      id,
      accountId: 'c',
      date,
      description: 'Salary',
      amount,
      kind: 'Income',
      category: 'Salary',
    });
    store.save({
      ...emptyWorkspace(),
      accounts: [bank('1000.00', '2026-10-05')],
      transactions: [pay('t0', '2026-10-05', '1000.00')],
    });
    const snapshots = createSnapshots(store, () => ({}));
    snapshots.capture('2026-10-31');
    snapshots.capture('2026-11-20');
    store.save({
      ...emptyWorkspace(),
      accounts: [bank('4000.00', '2026-11-28')],
      transactions: [pay('t0', '2026-10-05', '1000.00'), pay('t1', '2026-11-28', '3000.00')],
    });
    const { rows } = snapshots.months({ today: '2026-12-03', record: false });
    const by = Object.fromEntries(rows.map(r => [r.month, r]));
    assert.equal(by['2026-11'].growth, null, 'the salary came after November was seen');
    assert.equal(by['2026-12'].growth, null, 'December is measured from that partial November');
  });
});

test('an account that leaves the total takes what it held: that month has unknown growth, not a loss', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-snap-'));
  const store = createStore(dir);
  const account = (id, amount, asOf) => ({
    id,
    name: id,
    institution: 'Manual',
    kind: 'Cash',
    currency: 'EUR',
    amount,
    asOf,
    fx: '1',
    fxDate: asOf,
  });
  const transactions = ['09', '10', '11', '12'].map(m => ({
    id: `t${m}`,
    accountId: 'bank',
    date: `2026-${m}-05`,
    description: 'Salary',
    amount: '10.00',
    kind: 'Income',
    category: 'Salary',
  }));
  try {
    store.save({
      ...emptyWorkspace(),
      transactions,
      accounts: [account('bank', '1000.00', '2026-09-01'), account('x', '5000.00', '2026-09-01')],
    });
    const snapshots = createSnapshots(store, () => ({}));
    snapshots.capture('2026-09-30');
    snapshots.capture('2026-10-31');
    store.save({ ...emptyWorkspace(), transactions, accounts: [account('bank', '1000.00', '2026-09-01')] });
    snapshots.capture('2026-11-30');
    snapshots.capture('2026-12-31');
    const { rows } = snapshots.months({ today: '2027-01-05', record: false });
    const by = Object.fromEntries(rows.map(r => [r.month, r]));
    assert.notEqual(by['2026-10'].growth, null);
    assert.equal(by['2026-11'].growth, null, 'the account it left with is no loss');
    assert.notEqual(by['2026-12'].growth, null, 'and the month after is known again');
  } finally {
    store.close();
    await rm(dir, { force: true, recursive: true });
  }
});

test('an account with no exchange rate is left out of the months and named, the others still make them', () =>
  withStore(
    store => {
      const { rows, noRate } = createSnapshots(store, () => ({})).months({
        currency: 'USD',
        rates: { EUR: '1', USD: '1.25' },
        today: '2026-03-20',
      });
      assert.deepEqual(noRate, ['Krona']);
      assert.deepEqual(
        rows.map(r => [r.month, r.netWorth]),
        [
          ['2026-01', 175000],
          ['2026-02', 175000],
          ['2026-03', 187500],
        ],
      );
      // Money moved into the left-out account would read as a loss: how the months changed is unknown.
      assert.ok(rows.slice(1).every(r => r.growth === null));
    },
    [
      home,
      debt,
      {
        id: 'k',
        name: 'Krona',
        institution: 'Manual',
        kind: 'Cash',
        currency: 'ISK',
        amount: '500000',
        asOf: '2026-01-01',
        fx: '0.0066',
        fxDate: '2026-01-01',
      },
    ],
  ));

test('months turn on the server’s own day, and one saved under the UTC day before is neither lost nor doubled', t =>
  withStore(store => {
    const zone = process.env.TZ;
    const at = (place, time) => {
      process.env.TZ = place;
      t.mock.timers.setTime(Date.parse(time));
    };
    const months = () => store.cache.get('snapshots').map(s => [s.month, s.date]);
    const snapshots = createSnapshots(store, () => ({}));
    t.mock.timers.enable({ apis: ['Date'] });
    try {
      // 20:00 on 31 March in New York is already April in UTC, where the server kept its month before.
      at('America/New_York', '2026-04-01T00:00:00Z');
      snapshots.capture('2026-03-30');
      snapshots.capture('2026-04-01');
      assert.equal(snapshots.months({}).rows.at(-1).month, localDate().slice(0, 7));
      assert.deepEqual(months(), [
        ['2026-03', '2026-03-31'],
        ['2026-04', '2026-04-01'],
      ]);
      at('America/New_York', '2026-04-02T16:00:00Z');
      assert.deepEqual(
        snapshots
          .months({})
          .rows.slice(-2)
          .map(r => [r.month, r.rebuilt, r.running]),
        [
          ['2026-03', false, false],
          ['2026-04', false, true],
        ],
      );
      assert.deepEqual(months().at(-1), ['2026-04', '2026-04-02']);
      // Early on 1 May in Tokyo is still April in UTC.
      at('Asia/Tokyo', '2026-04-30T16:00:00Z');
      snapshots.capture('2026-04-30');
      snapshots.capture();
      assert.deepEqual(months().slice(1), [
        ['2026-04', '2026-04-30'],
        ['2026-05', '2026-05-01'],
      ]);
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  }));
