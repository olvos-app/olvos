// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// An overdrawn bank account: what it owes is a debt beside it, kept by each sync and never counted twice.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asViewer } from '../../../server/access/viewer.mjs';
import { validateSnapshot } from '../../../server/connectors/schema.mjs';
import { defineConnector } from '../../../server/connectors/sdk.mjs';
import { createFigures } from '../../../server/figures.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { changePart, netWorthBridge } from '../../../shared/accounts/networthbridge.mjs';
import { netOfOverdrafts, overdraftsFollow } from '../../../shared/accounts/overdraft.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { metrics } from '../../../shared/core/domain.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

const fx = { toEUR: async () => ({ fx: '1', fxDate: '2026-10-28', fxProvider: 'Synthetic' }) };

/** A connected bank with one account, whose balance each `sync(day, amount, overdraft)` changes. */
const bank = fn =>
  withStore(async store => {
    store.save(emptyWorkspace());
    let clock = new Date('2026-10-01T12:00:00Z');
    let balance;
    let name = 'main';
    let ledger = [];
    const connector = defineConnector({
      id: 'test-bank',
      version: 1,
      name: 'Test bank',
      category: 'bank',
      description: 'Synthetic',
      provides: ['balances', 'transactions'],
      auth: { type: 'api-keys', fields: [{ name: 'apiKey', label: 'Key' }] },
      read: async () => ({
        version: 1,
        fetchedAt: clock.toISOString(),
        warnings: [],
        accounts: [
          {
            externalId: name,
            name: 'Everyday',
            institution: 'Test bank',
            kind: 'Cash',
            currency: 'EUR',
            asOf: clock.toISOString(),
            ...balance,
          },
        ],
        ...(ledger.length
          ? {
              transactions: ledger.map(([date, amount]) => ({
                externalId: `${date}${amount}`,
                accountExternalId: name,
                date,
                description: 'Synthetic',
                amount,
                currency: 'EUR',
                dateBasis: 'booking',
                pending: false,
              })),
              transactionCoverage: [
                {
                  accountExternalId: name,
                  from: '2026-09-01',
                  to: clock.toISOString().slice(0, 10),
                  status: 'complete',
                  dateBasis: 'booking',
                  pendingCount: 0,
                },
              ],
            }
          : {}),
      }),
    });
    const sources = createSources(store, { connectors: new Map([['test-bank', connector]]), now: () => clock, fx });
    const { id } = sources.connect({
      providerId: 'test-bank',
      label: 'Everyday',
      credentials: { apiKey: 'synthetic' },
    });
    const sync = async (day, amount, overdraft) => {
      clock = new Date(`2026-10-${day}T12:00:00Z`);
      balance = { amount, ...(overdraft ? { overdraft } : {}) };
      const read = await sources.sync({ connectionId: id });
      if (read.status !== 'review') return read;
      return sources.apply({
        connectionId: id,
        previewId: read.preview.id,
        fxMode: 'auto',
        mappings: [{ externalAccountId: name, accountId: store.accounts().accounts[0]?.id ?? 'new' }],
      });
    };
    const kept = () => store.accounts().accounts.map(a => [a.name, a.kind, a.amount]);
    const line = () => store.accounts().accounts.find(a => a.overdraftOf);
    const rename = next => (name = next);
    const booked = rows => (ledger = rows);
    await fn({ store, sources, sync, kept, line, id, rename, booked });
  });

test('an overdraft appears as a debt without a review, follows each sync, and is zero once repaid', () =>
  bank(async ({ store, sync, kept, line, id: connection }) => {
    await sync('01', '100.00');
    assert.deepEqual(kept(), [['Everyday', 'Cash', '100.00']], 'nothing is added while in credit');
    const first = await sync('02', '0.00', '50.00');
    assert.equal(first.status, 'synced');
    assert.match(first.warnings.join(' '), /overdrawn by 50\.00 EUR.*remove yours/);
    assert.deepEqual(kept(), [
      ['Everyday', 'Cash', '0.00'],
      ['Everyday overdraft', 'Debt', '50.00'],
    ]);
    assert.equal(metrics({ ...store.accounts(), transactions: [] }, '2026-10').netWorth, -50);
    const { id } = line();
    const second = await sync('03', '0.00', '80.00');
    assert.deepEqual(second.warnings, [], 'said once, not on every sync');
    assert.deepEqual([line().id, line().amount, line().asOf], [id, '80.00', '2026-10-03']);
    await sync('04', '20.00');
    assert.deepEqual([line().id, line().amount], [id, '0.00']);
    await sync('05', '0.00', '5.00');
    assert.deepEqual([line().id, line().amount], [id, '5.00'], 'the same debt again, not another');
    assert.deepEqual(
      store.sources
        .valuations(connection)
        .filter(v => v.accountId === id)
        .map(v => v.amount)
        .sort(),
      ['0.00', '5.00', '50.00', '80.00'],
      'its past values are kept, for net worth over time',
    );
  }));

test('an overdraft someone removes stays removed, and one goes with its account', () =>
  bank(async ({ store, sources, sync, kept, line }) => {
    await sync('01', '0.00', '50.00');
    assert.equal(kept().length, 2, 'from the first import too');
    const forget = account =>
      sources.forgetAccount({ accountId: account.id, rows: store.transactions.revision(account.id) });
    await forget(line());
    await sync('02', '0.00', '60.00');
    assert.deepEqual(kept(), [['Everyday', 'Cash', '0.00']]);
  }).then(() =>
    bank(async ({ store, sources, sync, kept }) => {
      await sync('01', '0.00', '50.00');
      const account = store.accounts().accounts.find(a => a.kind === 'Cash');
      await sources.forgetAccount({ accountId: account.id, rows: store.transactions.revision(account.id) });
      assert.deepEqual(kept(), []);
    }),
  ));

test('removing the source with its accounts removes the overdraft and its history', () =>
  bank(async ({ store, sources, sync, kept, line, id }) => {
    await sync('01', '0.00', '50.00');
    await sync('02', '0.00', '60.00');
    const archive = sources.list().connections[0].archiveIds['main:overdraft'];
    assert.ok(store.history.get(archive));
    assert.ok(line());
    const accounts = store.accounts().accounts.map(a => a.id);
    await sources.remove({ connectionId: id, deleteAccounts: true, accounts });
    assert.deepEqual(kept(), []);
    assert.equal(store.history.get(archive) ?? null, null);
  }));

test('an overdraft is owned, hidden and closed as its account is', () =>
  bank(async ({ store, sync, line }) => {
    await sync('01', '0.00', '50.00');
    const edit = change => {
      const w = store.accounts();
      store.saveAccounts({ ...w, accounts: w.accounts.map(a => (a.overdraftOf ? a : { ...a, ...change })) });
    };
    edit({ share: 50 });
    assert.equal(line().share, 50);
    assert.equal(metrics({ ...store.accounts(), transactions: [] }, '2026-10').debts, 25);
    edit({ share: undefined, status: 'hidden' });
    assert.deepEqual([line().share, line().status], [undefined, 'hidden']);
    await sync('02', '0.00', '70.00');
    assert.deepEqual([line().amount, line().status], ['70.00', 'hidden'], 'a sync keeps that');
  }));

test('a member’s sync keeps the overdraft of an account they share on that account, and owned as it is', () =>
  bank(async ({ store, sync, line, id }) => {
    store.sources.put({ ...store.sources.get(id), person: 'sam' });
    const asSam = fn => asViewer({ id: 'sam', role: 'member', mode: 'me' }, fn);
    await asSam(() => sync('01', '100.00'));
    const [account] = store.accounts().accounts;
    assert.deepEqual(account.owners, { sam: 100 });
    const owners = { admin: 60, sam: 40 };
    store.saveAccounts({ accounts: [{ ...account, owners }] });
    for (const [day, owed] of [
      ['02', '50.00'],
      ['03', '80.00'],
    ]) {
      await asSam(() => sync(day, '0.00', owed));
      assert.equal(store.accounts().accounts.length, 2, 'the same debt, not another');
      assert.deepEqual([line().overdraftOf, line().owners, line().amount], [account.id, owners, owed]);
    }
  }));

test('a source says an overdraft only on a cash account that holds nothing', () => {
  const read = change => ({
    version: 1,
    fetchedAt: '2026-10-28T12:00:00Z',
    warnings: [],
    accounts: [
      {
        externalId: 'a',
        name: 'A',
        institution: 'B',
        kind: 'Cash',
        currency: 'EUR',
        amount: '0.00',
        overdraft: '5.00',
        asOf: '2026-10-28',
        ...change,
      },
    ],
  });
  assert.ok(validateSnapshot(read({})));
  for (const wrong of [{ kind: 'Debt' }, { amount: '1.00' }, { overdraft: '-5.00' }, { overdraft: '0.00' }]) {
    assert.throws(() => validateSnapshot(read(wrong)), /overdraft/);
  }
});

test('looking ahead, an overdrawn account is one amount below zero', () => {
  const cash = { id: 'a', kind: 'Cash', amount: '0.00' };
  const debt = { id: 'o', kind: 'Debt', type: 'overdraft', overdraftOf: 'a', amount: '50.00' };
  const card = { id: 'c', kind: 'Debt', amount: '10.00' };
  assert.deepEqual(netOfOverdrafts([cash, debt, card]), [{ ...cash, amount: '-50.00' }, card]);
  assert.deepEqual(
    netOfOverdrafts([
      { ...cash, amount: '7.00' },
      { ...debt, amount: '0.00' },
    ]),
    [{ ...cash, amount: '7.00' }],
  );
  assert.deepEqual(netOfOverdrafts([debt]), [debt], 'without its account it stays a debt');
  assert.deepEqual(overdraftsFollow([debt, card]), [debt, card]);
});

test('an overdraft has a value every day its account has, so net worth over time keeps its past', () =>
  bank(async ({ store, sync, line, booked }) => {
    const spent = [
      ['2026-09-10', '900.00'],
      ['2026-10-02', '-150.00'],
    ];
    booked(spent.slice(0, 1));
    await sync('01', '100.00');
    booked(spent);
    await sync('03', '0.00', '50.00');
    booked([...spent, ['2026-10-05', '250.00']]);
    await sync('06', '200.00');
    const { cash } = createFigures(store).analytics.insights({ from: '2026-09-30', to: '2026-10-06' });
    const account = store.accounts().accounts.find(a => a.kind === 'Cash');
    const days = id => cash[id].series.map(p => p.total);
    assert.deepEqual(days(account.id), ['100.00', '100.00', '0.00', '0.00', '0.00', '200.00', '200.00']);
    assert.deepEqual(days(line().id), ['0.00', '0.00', '50.00', '50.00', '50.00', '0.00', '0.00']);
  }));

test('an overdraft someone removed stays removed when the bank names the account anew', () =>
  bank(async ({ store, sources, sync, kept, line, rename }) => {
    const forget = () => sources.forgetAccount({ accountId: line().id, rows: store.transactions.revision(line().id) });
    await sync('01', '0.00', '50.00');
    await forget();
    rename('renewed');
    await sync('02', '0.00', '50.00');
    assert.deepEqual(kept(), [['Everyday', 'Cash', '0.00']], 'removed, then renewed');
  }).then(() =>
    bank(async ({ store, sources, sync, kept, line, rename }) => {
      await sync('01', '0.00', '50.00');
      rename('renewed');
      await sync('02', '0.00', '50.00');
      await sources.forgetAccount({ accountId: line().id, rows: store.transactions.revision(line().id) });
      await sync('03', '0.00', '50.00');
      assert.deepEqual(kept(), [['Everyday', 'Cash', '0.00']], 'renewed, then removed');
    }),
  ));

test('the emergency fund counts an overdraft against the cash held, as the cash forecast does', () =>
  withStore(async store => {
    const w = demoWorkspace();
    const main = w.accounts.find(a => a.kind === 'Cash');
    const months = accounts => {
      store.save({ ...w, accounts });
      const { checks } = createFigures(store).analytics.risk({
        currency: 'EUR',
        rates: { EUR: 1, USD: 1.1, GBP: 0.85 },
      });
      return Number(/Cash covers ([\d.]+) months/.exec(checks.map(c => c.title).join())[1]);
    };
    const without = months(w.accounts);
    const owed = { ...main, id: 'o', kind: 'Debt', type: 'overdraft', overdraftOf: main.id, amount: '1000.00' };
    const empty = w.accounts.map(a => (a === main ? { ...main, amount: '0.00' } : a));
    assert.ok(months([...empty, owed]) < months(empty), 'what is owed comes off');
    assert.ok(months(empty) < without);
  }));

test('why net worth moved puts an overdraft with the payments that caused it', () => {
  const cash = { id: 'a', kind: 'Cash' };
  const line = { id: 'o', kind: 'Debt', overdraftOf: 'a' };
  const bridge = netWorthBridge({
    start: '2026-10-01',
    end: '2026-10-02',
    accounts: [
      { ...cash, part: changePart(cash), start: 10000n, end: 0n, history: 'series', from: '2026-09-01' },
      { ...line, part: changePart(line), start: 0n, end: -5000n, history: 'series', from: '2026-09-01' },
    ],
    movements: { a: { causes: { moneyIn: 0n, moneyOut: -15000n, moved: 0n } } },
  });
  assert.equal(bridge.unexplained, 0n);
  assert.deepEqual(
    bridge.parts.map(p => [p.key, p.change]),
    [['cash', -15000n]],
  );
});
