// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a sync or an edit changed: money moving, a correction, or Olvos learning more, seen per person.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asViewer } from '../../../server/access/viewer.mjs';
import { createChanges, difference, kindOf, validateChanges, validateSeen } from '../../../server/storage/changes.mjs';
import { createWorkspaceEdits } from '../../../server/storage/workspaceedits.mjs';
import { moveOf, summarize } from '../../../shared/app/changes.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

const TODAY = '2026-06-15';
const account = (id, extra = {}) => ({
  id,
  name: `Synthetic ${id}`,
  institution: 'Manual',
  kind: 'Cash',
  currency: 'EUR',
  amount: '100.00',
  asOf: '2026-06-01',
  fx: '1',
  fxDate: '2026-06-01',
  ...extra,
});
const row = (id, date, accountId = 'a') => ({
  id,
  accountId,
  date,
  description: `Shop ${id}`,
  amount: '20.00',
  kind: 'Expense',
  category: 'Groceries',
});

async function withChanges(run, accounts = [account('a')]) {
  await withStore(async store => {
    let clock = Date.parse('2026-06-15T10:00:00Z');
    store.save({ ...emptyWorkspace(), accounts, transactions: [] });
    const changes = createChanges(store, { now: () => new Date((clock += 1000)), today: () => TODAY });
    await run({ store, changes });
  });
}

const save = (store, accounts) => store.saveAccounts({ accounts });

test('a write that changes nothing, or fails, leaves no record', () =>
  withChanges(async ({ store, changes }) => {
    changes.around({ kind: 'edit' }, () => save(store, store.accounts().accounts));
    assert.throws(() =>
      changes.around({ kind: 'edit' }, () => {
        throw Error('refused');
      }),
    );
    assert.deepEqual(changes.list().changes, []);
  }));

test('a new account and old rows are learning more; a later value and recent rows are the money changing', () =>
  withChanges(async ({ store, changes }) => {
    changes.around({ kind: 'sync', source: 'c1' }, () => {
      save(store, [account('a', { amount: '150.00', asOf: '2026-06-14' }), account('b', { amount: '40.00' })]);
      store.transactions.insert([row('r1', '2026-06-12'), row('r2', '2026-03-01'), row('r3', '2026-06-01', 'b')]);
    });
    const [change] = changes.list().changes;
    assert.deepEqual(change.cause, { kind: 'sync', source: 'c1' });
    const a = change.accounts.find(e => e.id === 'a');
    const b = change.accounts.find(e => e.id === 'b');
    assert.equal(a.kind, 'updated');
    assert.deepEqual(a.before, { amount: '100.00', asOf: '2026-06-01', currency: 'EUR', accountKind: 'Cash' });
    assert.deepEqual(a.after, { amount: '150.00', asOf: '2026-06-14', currency: 'EUR', accountKind: 'Cash' });
    assert.deepEqual(a.rows, { recent: 1, history: 1, removed: 0 });
    assert.equal(b.kind, 'added');
    assert.equal(b.before, null);
    assert.deepEqual(b.rows, { recent: 0, history: 1, removed: 0 }, 'more than a week old fills in history');
  }));

test('a value changed for the same date is a correction', () =>
  withChanges(async ({ store, changes }) => {
    changes.around({ kind: 'edit' }, () => save(store, [account('a', { amount: '90.00' })]));
    assert.equal(changes.list().changes[0].accounts[0].kind, 'corrected');
    assert.equal(
      kindOf({ before: { amount: '1', asOf: '2026-06-02' }, after: { amount: '2', asOf: '2026-06-01' } }),
      'corrected',
    );
    assert.equal(kindOf({ before: { amount: '1' }, after: null }), 'removed');
  }));

test('rows alone, and the newest change first', () =>
  withChanges(async ({ store, changes }) => {
    changes.around({ kind: 'import' }, () => store.transactions.insert([row('r1', '2026-06-14')]));
    changes.around({ kind: 'import' }, () => store.transactions.insert([row('r2', '2026-06-14')]));
    const list = changes.list().changes;
    assert.equal(list.length, 2);
    assert.ok(list[0].at > list[1].at);
    assert.equal(list[0].accounts[0].kind, 'rows');
  }));

test('a member sees only their accounts, at their share; a removed one only if it was theirs', () =>
  withChanges(
    async ({ store, changes }) => {
      changes.around({ kind: 'edit' }, () =>
        save(store, [
          account('joint', { amount: '300.00', asOf: '2026-06-10', owners: { admin: 50, m1: 50 } }),
          account('mine', { amount: '50.00', asOf: '2026-06-10' }),
          account('theirs', { owners: { m1: 100 } }),
        ]),
      );
      changes.around({ kind: 'edit' }, () =>
        store.saveAccounts(
          { accounts: store.allAccounts().accounts.filter(a => a.id !== 'theirs') },
          { remove: ['theirs'] },
        ),
      );
      const member = fn => asViewer({ id: 'm1', role: 'member', mode: 'me' }, fn);
      const seen = member(() => changes.list()).changes;
      const ids = seen.flatMap(c => c.accounts.map(e => e.id)).sort();
      assert.deepEqual(ids, ['joint', 'theirs']);
      const joint = seen.flatMap(c => c.accounts).find(e => e.id === 'joint');
      assert.deepEqual(joint.before, { amount: '50.00', asOf: '2026-06-01', currency: 'EUR', accountKind: 'Cash' });
      assert.deepEqual(joint.after, { amount: '150.00', asOf: '2026-06-10', currency: 'EUR', accountKind: 'Cash' });
      const admin = asViewer({ id: 'admin', role: 'admin', mode: 'me' }, () => changes.list()).changes.flatMap(c =>
        c.accounts.map(e => e.id),
      );
      assert.ok(!admin.includes('theirs'), 'the admin, seeing their own, never owned it');
    },
    [account('joint', { owners: { admin: 50, m1: 50 } }), account('mine'), account('theirs', { owners: { m1: 100 } })],
  ));

test('seen is per person and counts what came after', () =>
  withChanges(async ({ store, changes }) => {
    const partner = fn => asViewer({ id: 'm1', role: 'member', mode: 'me' }, fn);
    const owners = { admin: 50, m1: 50 };
    changes.around({ kind: 'edit' }, () => save(store, [account('a', { amount: '1.00', asOf: '2026-06-10', owners })]));
    assert.equal(changes.list().unseen, 1);
    assert.equal(changes.markSeen().unseen, 0);
    assert.equal(partner(() => changes.list()).unseen, 1, 'what one person saw is still new to another');
    changes.around({ kind: 'edit' }, () => save(store, [account('a', { amount: '2.00', asOf: '2026-06-11', owners })]));
    assert.equal(changes.list().unseen, 1);
    assert.equal(partner(() => changes.list()).unseen, 2);
  }));

test('an account edit and its undo are both recorded', () =>
  withChanges(async ({ store, changes }) => {
    const edits = createWorkspaceEdits(store, { changes });
    const before = store.accounts().accounts;
    const token = edits.change({
      demo: false,
      change: before.map(was => ({ was, now: { ...was, amount: '120.00' } })),
    });
    if (token) edits.undo(token);
    assert.deepEqual(
      changes.list().changes.map(c => c.cause.kind),
      ['undo', 'edit'],
    );
  }));

test('stored change logs are checked', () => {
  assert.throws(() => validateChanges({}));
  assert.throws(() => validateChanges([{ id: 'x', at: 'now', cause: { kind: 'other' }, accounts: [] }]));
  assert.doesNotThrow(() => validateChanges([{ id: 'x', at: 'now', cause: { kind: 'sync' }, accounts: [] }]));
  assert.throws(() => validateSeen({ at: 5 }));
  assert.doesNotThrow(() => validateSeen({ at: null }));
  assert.deepEqual(
    difference({ accounts: new Map(), rows: new Map() }, { accounts: new Map(), rows: new Map() }, TODAY),
    [],
  );
});

test('the summary splits the money moving from learning more, and says unknown rather than a partial sum', () => {
  const rate = { EUR: 1, USD: 0.5 };
  const convert = (amount, currency) => (currency in rate ? Number(amount) * rate[currency] : null);
  const entry = (kind, before, after, extra = {}) => ({
    kind,
    accountKind: 'Cash',
    currency: 'EUR',
    before: before === undefined ? null : { amount: before, asOf: null },
    after: after === undefined ? null : { amount: after, asOf: null },
    rows: { recent: 0, history: 0, removed: 0 },
    ...extra,
  });
  const { counts, money, learned } = summarize(
    [
      {
        accounts: [
          entry('updated', '100.00', '150.00', { rows: { recent: 2, history: 3, removed: 0 } }),
          entry('updated', '10.00', '30.00', { accountKind: 'Debt' }),
          entry('added', undefined, '40.00', { currency: 'USD' }),
          entry('corrected', '50.00', '45.00'),
          entry('rows', '5.00', '5.00', { rows: { recent: 1, history: 0, removed: 1 } }),
        ],
      },
    ],
    convert,
  );
  assert.deepEqual(counts, {
    recent: 3,
    history: 3,
    removedRows: 1,
    added: 1,
    removed: 0,
    updated: 2,
    corrected: 1,
  });
  assert.equal(money, 30, 'a debt growing by 20 lowers net worth');
  assert.equal(learned, 15);
  assert.equal(moveOf(entry('removed', '8.00', undefined), convert), -8);
  const unknown = summarize([{ accounts: [entry('updated', '1.00', '2.00', { currency: 'XYZ' })] }], convert);
  assert.equal(unknown.money, null);
  assert.equal(unknown.learned, 0);
  assert.equal(summarize([{ accounts: [entry('updated', null, '2.00')] }], convert).money, null);
});

test("seen is each person's own", () =>
  withChanges(
    async ({ store, changes }) => {
      changes.around({ kind: 'edit' }, () =>
        save(store, [account('joint', { amount: '1.00', asOf: '2026-06-10', owners: { admin: 50, m1: 50 } })]),
      );
      asViewer({ id: 'm1', role: 'member', mode: 'me' }, () => changes.markSeen());
      assert.equal(changes.list().unseen, 1, 'the admin has not looked yet');
      assert.equal(asViewer({ id: 'm1', role: 'member', mode: 'me' }, () => changes.list()).unseen, 0);
    },
    [account('joint', { owners: { admin: 50, m1: 50 } })],
  ));

test('a change that cannot be recorded still saves, and says so in the log', () =>
  withChanges(async ({ store }) => {
    const warned = [];
    const put = store.cache.put;
    store.cache.put = (id, value) => {
      if (id === 'changes-v1') throw Error('disk full');
      return put(id, value);
    };
    const changes = createChanges(store, { logger: { warn: (...args) => warned.push(args) } });
    assert.equal(
      changes.around({ kind: 'edit' }, () => (save(store, [account('a', { amount: '5.00' })]), 'saved')),
      'saved',
    );
    assert.equal(store.accounts().accounts[0].amount, '5.00');
    assert.deepEqual(warned, [['change_not_recorded', { error: 'Error' }]]);
  }));

test('a new currency or kind is a correction, each side worth what it was worth then', () =>
  withChanges(async ({ store, changes }) => {
    const convert = (amount, currency) => Number(amount) * { EUR: 1, USD: 0.9 }[currency];
    const edit = over => {
      changes.around({ kind: 'edit' }, () => save(store, [account('a', over)]));
      const [entry] = changes.list().changes[0].accounts;
      return [entry.kind, Math.round(moveOf(entry, convert))];
    };
    // From EUR 100: the same digits in another currency, another amount and currency at once, then money owed.
    assert.deepEqual(edit({ currency: 'USD' }), ['corrected', -10]);
    assert.deepEqual(edit({ currency: 'EUR', amount: '110.00' }), ['corrected', 20]);
    assert.deepEqual(edit({ kind: 'Debt', amount: '110.00' }), ['corrected', -220]);
    assert.equal(changes.list().changes.length, 3);
  }));

test('a change saved before each side kept its currency reads in the account’s', () => {
  const old = {
    kind: 'updated',
    accountKind: 'Debt',
    currency: 'USD',
    before: { amount: '10' },
    after: { amount: '30' },
  };
  assert.equal(
    moveOf(old, (amount, currency) => (currency === 'USD' ? Number(amount) : null)),
    -20,
  );
  const side = amount => ({ amount, asOf: null, unknown: false });
  assert.equal(kindOf({ before: side('1'), after: side('1') }), 'rows');
});
