// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Two pages open on the same workspace: a save says what it changes, so nothing is deleted or overwritten because a page
// didn't know about it.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

import { asViewer } from '../../../server/access/viewer.mjs';
import { loadConfig } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { ROUTES } from '../../../server/http/routes.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { createWorkspaceEdits } from '../../../server/storage/workspaceedits.mjs';
import { changedSince, merged, redone, same } from '../../../shared/accounts/accountchanges.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { client } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const PASSWORD = 'synthetic horse battery';
const MEMBER_PASSWORD = 'another synthetic phrase';
const account = (id, extra = {}) => ({
  id,
  name: id,
  kind: 'Cash',
  institution: 'Synthetic bank',
  currency: 'EUR',
  amount: '1000.00',
  fx: '1',
  asOf: '2026-10-20',
  fxDate: '2026-10-20',
  ...extra,
});
const row = (id, accountId) => ({
  id,
  accountId,
  date: '2026-10-05',
  description: `Shop ${id}`,
  amount: '10.00',
  kind: 'Expense',
  category: 'Groceries',
});
const synced = (connectionId, externalAccountId, extra = {}) => ({
  source: { providerId: 'etoro', connectionId, externalAccountId, asOf: '2026-10-20T10:00:00.000Z', ...extra },
});

async function setup(fn, accounts = [account('a'), account('b')]) {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-stale-'));
  const store = createStore(dir);
  const config = loadConfig({ OLVOS_URL: 'https://olvos.example.com', OLVOS_PASSWORD: PASSWORD });
  const fx = createFX(store, { fetchImpl: async () => new Response('', { status: 503 }) });
  const sources = createSources(store, { fx, fetchImpl: async () => new Response('', { status: 503 }) });
  const handler = client(createHandler(store, null, sources, fx, config));
  const cookie = (await handler('/api/auth/login', { body: { password: PASSWORD } })).cookie.split(';')[0];
  /** A person's page: what it read, and the saves it sends. */
  const page = (as = cookie, headers = {}) => {
    const post = (path, body) => handler(`/api/${path}`, { body, cookie: as, headers });
    const read = async () => (await handler('/api/workspace', { cookie: as, headers })).json;
    return {
      post,
      read,
      open: async () => {
        const seen = await read();
        // The page reads its accounts' rows with them, as a page asked to delete does.
        const { rows: lines, accounts: revision } = (await handler('/api/workspace/rows', { cookie: as, headers }))
          .json;
        const of = id => seen.accounts.find(a => a.id === id);
        return {
          seen,
          of,
          edit: (id, change) =>
            post('workspace/change', { demo: seen.demo, change: [{ was: of(id), now: { ...of(id), ...change } }] }),
          remove: id =>
            post('workspace/change', {
              demo: seen.demo,
              remove: [of(id)],
              rows: { [id]: lines[id] },
            }),
          add: next => post('workspace/change', { demo: seen.demo, add: [next] }),
          clear: () =>
            post('workspace/change', {
              demo: seen.demo,
              remove: seen.accounts,
              all: true,
              rows: lines,
            }),
          reset: () => post('workspace/reset', { demo: seen.demo, accounts: revision, rows: lines }),
          leave: () => post('workspace/sample/leave', { accounts: revision, rows: lines }),
          forget: id => post('sources/forget-account', { accountId: id, rows: lines[id] }),
          lines,
        };
      },
    };
  };
  const ids = () => store.allAccounts().accounts.map(a => a.id);
  const rows = () =>
    store
      .getAll()
      .transactions.map(t => t.id)
      .sort();
  const stored = id => store.allAccounts().accounts.find(a => a.id === id);
  try {
    if (accounts) {
      store.save({
        version: 1,
        demo: false,
        accounts,
        transactions: accounts.map(a => row(`t-${a.id}`, a.id)),
      });
    }
    await fn({ dir, store, sources, handler, cookie, page, ids, rows, stored });
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
}
const refusal = res => [res.status, res.json.data?.reason];
/** Every row of every table, as stored (row ids and duplicate signatures included), read beside the server's own. */
function tables(dir) {
  const db = new DatabaseSync(join(dir, 'olvos.sqlite'), { readOnly: true });
  try {
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all();
    // A table kept without row ids is compared by its rows alone.
    const read = name => {
      try {
        return db.prepare(`SELECT rowid AS _row, * FROM "${name}" ORDER BY rowid`).all();
      } catch {
        return db
          .prepare(`SELECT * FROM "${name}"`)
          .all()
          .map(r => JSON.stringify(r))
          .sort();
      }
    };
    return Object.fromEntries(names.map(({ name }) => [name, read(name)]));
  } finally {
    db.close();
  }
}
/** The same refusal, with every table left as it was. */
async function refused({ dir }, save, reason, status = 409) {
  const before = JSON.stringify(tables(dir));
  const res = await save();
  assert.deepEqual(refusal(res), [status, reason], JSON.stringify(res.json));
  assert.equal(JSON.stringify(tables(dir)), before, 'nothing was written');
}
test('an ordinary edit on a page opened before an account was added keeps that account and its transactions', () =>
  setup(async t => {
    const stale = await t.page().open();
    await (await t.page().open()).add(account('c'));
    t.store.transactions.insert([row('t-c', 'c')]);
    assert.equal((await stale.edit('a', { name: 'Renamed' })).status, 200);
    assert.deepEqual(t.ids(), ['a', 'b', 'c']);
    assert.deepEqual(t.rows(), ['t-a', 't-b', 't-c']);
    assert.equal(t.stored('a').name, 'Renamed');
  }));

test('a page saved whole by an earlier version deletes nothing, changes nothing and says to reload', () =>
  setup(async t => {
    const list = { version: 1, demo: false, accounts: [account('a', { name: 'Renamed' })] };
    const { post } = t.page();
    for (const body of [list, { ...list, accounts: [] }, { ...list, transactions: [] }, demoWorkspace()]) {
      await refused(t, () => post('workspace', body), 'older');
    }
    assert.match((await post('workspace', list)).json.error, /Reload it/);
  }));

test('leaving an account out of a list never deletes it, whoever saves; only naming it does', () =>
  setup(async ({ store, ids, rows }) => {
    for (const viewer of [
      null,
      { id: 'admin', role: 'admin', mode: 'household' },
      { id: 'admin', role: 'admin', mode: 'me' },
    ]) {
      asViewer(viewer, () => store.saveAccounts({ ...store.accounts(), accounts: [] }));
      assert.deepEqual(
        [ids(), rows()],
        [
          ['a', 'b'],
          ['t-a', 't-b'],
        ],
      );
    }
    store.saveAccounts({ demo: true, accounts: [] });
    assert.equal(store.accounts().demo, false, 'and a list never makes it the sample');
    store.saveAccounts(store.accounts(), { remove: ['b'] });
    assert.deepEqual([ids(), rows()], [['a'], ['t-a']]);
  }));

test('two pages changing, adding and deleting different accounts both succeed', () =>
  setup(
    async t => {
      const one = await t.page().open();
      const two = await t.page().open();
      assert.equal((await one.edit('a', { name: 'One' })).status, 200);
      assert.equal((await two.edit('b', { name: 'Two' })).status, 200);
      assert.equal((await one.add(account('d'))).status, 200);
      assert.equal((await two.add(account('e'))).status, 200);
      assert.equal((await two.remove('c')).status, 200);
      assert.deepEqual(t.ids(), ['a', 'b', 'd', 'e']);
      assert.deepEqual([t.stored('a').name, t.stored('b').name], ['One', 'Two']);
      assert.deepEqual(t.rows(), ['t-a', 't-b']);
    },
    [account('a'), account('b'), account('c')],
  ));

test('two changes to one account: the second is refused with nothing written, and works on the account read again', () =>
  setup(async t => {
    const one = await t.page().open();
    const two = await t.page().open();
    await one.edit('a', { amount: '2000.00' });
    await refused(t, () => two.edit('a', { name: 'Two' }), 'changed');
    await refused(t, () => two.remove('a'), 'changed');
    const again = await t.page().open();
    assert.equal((await again.edit('a', { name: 'Two' })).status, 200);
    assert.deepEqual([t.stored('a').amount, t.stored('a').name], ['2000.00', 'Two']);
  }));

test('a save is all or nothing: one account changed elsewhere refuses the rest of it too', () =>
  setup(async t => {
    const stale = await t.page().open();
    await (await t.page().open()).edit('b', { name: 'Elsewhere' });
    const [a, b] = ['a', 'b'].map(stale.of);
    const { post } = t.page();
    const now = { ...a, name: 'Mine' };
    const both = { demo: false, add: [account('c')], change: [{ was: a, now }], remove: [b] };
    await refused(t, () => post('workspace/change', both), 'changed');
  }));

test('an account removed elsewhere: an edit to it is refused, deleting it again is nothing more to do', () =>
  setup(async t => {
    const one = await t.page().open();
    const two = await t.page().open();
    await one.remove('a');
    await refused(t, () => two.edit('a', { name: 'Two' }), 'gone');
    assert.equal((await two.remove('a')).status, 200);
    assert.deepEqual([t.ids(), t.rows()], [['b'], ['t-b']]);
    await refused(t, () => one.add(account('b', { name: 'Same address' })), 'changed');
  }));

test('a change that doesn’t say what it read is refused', () =>
  setup(async t => {
    const { post } = t.page();
    const a = account('a');
    for (const body of [
      {},
      { demo: 'no' },
      { demo: false, change: [a] },
      { demo: false, change: [{ was: a, now: account('b') }] },
      { demo: false, change: [{ was: a }] },
      { demo: false, add: 'all' },
      { demo: false, remove: ['a'] },
      { demo: false, remove: [null] },
      { demo: false, remove: [a, a] },
      { demo: false, change: [{ was: a, now: a }], remove: [a] },
    ]) {
      await refused(t, () => post('workspace/change', body), undefined, 400);
    }
  }));

test('a source syncing meanwhile is kept beside an edit to the rest of its account, and what it added stays', () =>
  setup(
    async t => {
      const stale = await t.page().open();
      const { store } = t;
      const fresh = synced('c1', 'x1', { asOf: '2026-10-21T10:00:00.000Z', syncedAt: '2026-10-21T10:00:00.000Z' });
      const moved = { ...t.stored('a'), amount: '1234.00', asOf: '2026-10-21', ...fresh };
      store.saveAccounts({ ...store.accounts(), accounts: [moved, account('new', synced('c1', 'x2'))] });
      assert.equal((await stale.edit('a', { name: 'Mine', reserve: '50.00' })).status, 200);
      assert.deepEqual(t.ids(), ['a', 'b', 'new']);
      assert.deepEqual(t.stored('a'), { ...moved, name: 'Mine', reserve: '50.00' });
      // Each refusal below is from a page that read everything but the one change it meets.
      // Typing over what the source wrote meanwhile is a conflict like any other.
      let page = await t.page().open();
      const later = { asOf: '2026-10-22T10:00:00.000Z', syncedAt: '2026-10-22T10:00:00.000Z' };
      store.saveAccounts({ accounts: [{ ...t.stored('a'), amount: '1300.00', ...synced('c1', 'x1', later) }] });
      await refused(t, () => page.edit('a', { amount: '9.00' }), 'changed');
      assert.equal((await page.edit('a', { reserve: '60.00' })).status, 200, 'the sync alone is no conflict');
      // A renamed or unlinked account is not just a sync.
      page = await t.page().open();
      store.saveAccounts({ accounts: [{ ...t.stored('a'), name: 'Renamed there' }] });
      assert.ok(t.stored('a').source, 'still linked');
      await refused(t, () => page.edit('a', { logo: 'https://example.com/a.png' }), 'changed');
      page = await t.page().open();
      store.saveAccounts({ accounts: [{ ...t.stored('a'), source: undefined }] });
      await refused(t, () => page.edit('a', { logo: 'https://example.com/a.png' }), 'changed');
    },
    [account('a', synced('c1', 'x1')), account('b')],
  ));

test('deleting an account is refused once rows were added to it since the page read it, not to another', () =>
  setup(async t => {
    let stale = await t.page().open();
    t.store.transactions.insert([row('late-a', 'a')]);
    await refused(t, () => stale.remove('a'), 'changed');
    stale = await t.page().open();
    t.store.transactions.insert([row('late-b', 'b')]);
    assert.equal((await stale.remove('a')).status, 200);
    assert.deepEqual(t.rows(), ['late-b', 't-b']);
  }));

test('deleting checks the rows of the account itself: a change that keeps every count still stops it', () =>
  setup(async t => {
    // A row arrives on the account while another leaves elsewhere: the total stays the same.
    let stale = await t.page().open();
    t.store.transactions.insert([row('arrived', 'b')]);
    t.store.save({ ...t.store.getAll(), transactions: t.store.getAll().transactions.filter(r => r.id !== 't-a') });
    await refused(t, () => stale.remove('b'), 'changed');
    // A row of it edited elsewhere.
    stale = await t.page().open();
    t.store.transactions.update([{ ...row('t-b', 'b'), description: 'Edited elsewhere' }]);
    await refused(t, () => stale.remove('b'), 'changed');
    await refused(t, () => stale.clear(), 'changed');
    await refused(t, () => stale.reset(), 'changed');
    // Another account's rows don't matter to it; none named is no proof.
    stale = await t.page().open();
    t.store.transactions.insert([row('elsewhere', 'a')]);
    await refused(t, () => t.page().post('workspace/change', { demo: false, remove: [stale.of('b')] }), 'changed');
    const rows = { b: 'not what it was' };
    await refused(
      t,
      () => t.page().post('workspace/change', { demo: false, remove: [stale.of('b')], rows }),
      'changed',
    );
    assert.equal((await stale.remove('b')).status, 200);
    assert.deepEqual(t.rows(), ['elsewhere']);
  }));

test('a page reads the rows of only the accounts its viewer sees', () =>
  setup(async t => {
    const { samCookie } = await household(t);
    const read = path => t.handler(path, { cookie: samCookie }).then(r => Object.keys(r.json.rows).sort());
    assert.deepEqual(await read('/api/workspace/rows'), ['joint', 'sams']);
    assert.deepEqual(await read('/api/workspace/rows?account=mine&account=sams'), ['sams']);
  }));

test('starting with an empty workspace is one step, refused whole when anything changed since the page read it', () =>
  setup(async t => {
    for (const change of [
      () => t.store.saveAccounts({ accounts: [account('c')] }),
      () => t.store.saveAccounts({ accounts: [{ ...t.stored('a'), name: 'Renamed there' }] }),
      () => t.store.transactions.insert([row('late', 'b')]),
    ]) {
      const stale = await t.page().open();
      change();
      await refused(t, stale.reset, 'changed');
    }
    await refused(t, () => t.page().post('workspace/reset', { demo: true, accounts: 'x' }), 'switched');
    await refused(t, () => t.page().post('workspace/reset', { demo: false, accounts: [] }), undefined, 400);
    await refused(t, () => t.page().post('workspace/reset', { demo: false }), undefined, 400);
    const done = await (await t.page().open()).reset();
    assert.deepEqual([done.status, t.ids(), t.rows()], [200, [], []]);
    assert.equal((await t.page().post('workspace/undo', { token: done.json.undoToken })).status, 200);
    assert.deepEqual(t.ids(), ['a', 'b', 'c']);
  }));

/** Saves an account straight to storage, as the sample refuses new ones: leaving and resetting still handle it. */
const earlier = (t, added) =>
  t.store.saveAccounts({ ...t.store.accounts(), accounts: [...t.store.accounts().accounts, added] });

test('in the sample, starting empty takes the sample and what was added to it at once, or nothing', () =>
  setup(async t => {
    // A loan added in the sample, paying for the sample's flat.
    const loan = account('my-loan', { kind: 'Debt', loan: { linkedAssetId: 'home', annualRate: 3 } });
    assert.equal((await (await t.page().open()).add(loan)).status, 409);
    earlier(t, loan);
    assert.equal(t.stored('my-loan').loan.linkedAssetId, 'home');
    let stale = await t.page().open();
    earlier(t, account('meanwhile'));
    await refused(t, stale.reset, 'changed');
    // A row added to one of the sample's own accounts counts too.
    stale = await t.page().open();
    t.store.transactions.insert([row('late', 'cash')]);
    await refused(t, stale.reset, 'changed');
    t.store.cache.put('samplePlan', { log: {} });
    const done = await (await t.page().open()).reset();
    assert.equal(t.store.cache.get('samplePlan'), null, 'what was noted on the sample goes with it');
    assert.deepEqual([done.status, done.json.demo, t.ids(), t.rows()], [200, false, [], []]);
    assert.equal(done.json.undoToken, undefined);
    const { id, sam, me } = await household(t);
    t.store.save({
      ...demoWorkspace(),
      accounts: [...demoWorkspace().accounts, account('s', { owners: { [id]: 100 } })],
    });
    await refused(t, (await me.open()).reset, 'hidden');
    await refused(t, () => sam.post('workspace/reset', {}), undefined, 403);
  }, null));

test('leaving the sample doesn’t touch the rows of an account that stays: not their ids, not their signatures', () =>
  setup(async t => {
    await (await t.page().open()).add(account('mine'));
    // Two rows whose stored signatures differ, edited until they read the same: both are kept as they are.
    t.store.transactions.insert([row('one', 'mine'), { ...row('two', 'mine'), description: 'Other shop' }]);
    t.store.transactions.update([{ ...row('two', 'mine'), description: 'Shop one' }]);
    const kept = () => tables(t.dir).transactions.filter(r => r.account_id === 'mine');
    const before = kept();
    assert.equal(before.length, 2);
    assert.equal((await (await t.page().open()).leave()).status, 200);
    assert.deepEqual(kept(), before);
    assert.deepEqual(t.rows(), ['one', 'two']);
  }, null));

test('clearing the workspace takes the accounts the page showed, and is refused when there is another', () =>
  setup(async t => {
    const stale = await t.page().open();
    await (await t.page().open()).add(account('c'));
    await refused(t, stale.clear, 'changed');
    assert.equal((await (await t.page().open()).clear()).status, 200);
    assert.deepEqual([t.ids(), t.rows()], [[], []]);
  }));

test('undo puts back one edit, and is refused once anyone changed anything since', () =>
  setup(async t => {
    const one = await t.page().open();
    const removed = await one.remove('a');
    assert.deepEqual(t.ids(), ['b']);
    const { post } = t.page();
    assert.equal((await post('workspace/undo', { token: removed.json.undoToken })).status, 200);
    assert.deepEqual(
      [t.ids(), t.rows()],
      [
        ['a', 'b'],
        ['t-a', 't-b'],
      ],
    );
    const edited = await one.edit('a', { name: 'One' });
    t.store.saveAccounts({ ...t.store.accounts(), accounts: [account('synced')] });
    await refused(t, () => post('workspace/undo', { token: edited.json.undoToken }), undefined);
    assert.deepEqual(t.ids(), ['a', 'b', 'synced']);
  }));

async function household(t) {
  const { handler, cookie, store } = t;
  const added = (await handler('/api/household/add', { body: { name: 'Sam' }, cookie })).json;
  const accepted = await handler('/api/auth/invite/accept', {
    body: { token: added.token, password: MEMBER_PASSWORD },
  });
  const id = added.person.id;
  const accounts = [
    account('mine'),
    account('joint', { owners: { admin: 50, [id]: 50 } }),
    account('sams', { owners: { [id]: 100 } }),
  ];
  store.save({ version: 1, demo: false, accounts, transactions: accounts.map(a => row(`t-${a.id}`, a.id)) });
  const samCookie = accepted.cookie.split(';')[0];
  return { id, samCookie, sam: t.page(samCookie), me: t.page(cookie, { 'x-olvos-view': 'me' }) };
}
const ALL = [
  ['mine', 'joint', 'sams'],
  ['t-joint', 't-mine', 't-sams'],
];

test('in a household, a member’s and the admin’s saves keep what either can’t see or didn’t know about', () =>
  setup(async t => {
    const { sam, me } = await household(t);
    const [samPage, mePage, adminPage] = [await sam.open(), await me.open(), await t.page().open()];
    assert.equal((await samPage.edit('sams', { name: 'Sam’s' })).status, 200);
    assert.equal((await mePage.edit('mine', { name: 'Admin’s' })).status, 200);
    assert.deepEqual([t.ids(), t.rows()], ALL);
    // A joint account: whoever saves second is told, in either view.
    assert.equal((await samPage.edit('joint', { name: 'Ours' })).status, 200);
    await refused(t, () => mePage.edit('joint', { name: 'Mine' }), 'changed');
    await refused(t, () => adminPage.edit('joint', { name: 'Mine' }), 'changed');
    assert.deepEqual(t.stored('joint').owners, { admin: 50, [Object.keys(t.stored('sams').owners)[0]]: 50 });
    // Someone else's account by its address is not there at all.
    const { post } = sam;
    const was = adminPage.of('mine');
    await refused(
      t,
      () => post('workspace/change', { demo: false, change: [{ was, now: { ...was, name: 'x' } }] }),
      'gone',
    );
    assert.equal((await post('workspace/change', { demo: false, remove: [t.stored('mine')] })).status, 200);
    await refused(t, () => post('workspace/change', { demo: false, add: [account('mine')] }), 'changed');
    assert.deepEqual([t.ids(), t.rows()], ALL);
    // Nor can a joint one be deleted by a member, alone or beside their own.
    const now = await sam.open();
    await refused(t, () => now.remove('joint'), undefined, 403);
    await refused(t, now.clear, undefined, 403);
    // Clearing one's own view leaves the other person's accounts.
    assert.equal((await (await me.open()).clear()).status, 200);
    assert.deepEqual(t.ids(), ['sams']);
  }));

test('a member can’t take over, delete or hand out an account by calling it an overdraft of another', () =>
  setup(async t => {
    const { id, sam } = await household(t);
    const overdraft = on => ({ kind: 'Debt', type: 'overdraft', overdraftOf: on });
    const both = { admin: 50, [id]: 50 };
    const change = async (body, was, next) =>
      (await sam.post('workspace/change', { demo: false, change: [{ was, now: { ...was, ...next } }], ...body }))
        .status;
    // A joint account called an overdraft of their own.
    let page = await sam.open();
    assert.equal(await change({}, page.of('joint'), overdraft('sams')), 200);
    assert.deepEqual([t.stored('joint').owners, t.stored('joint').overdraftOf], [both, undefined]);
    // The same, with their own account deleted in the same save.
    page = await sam.open();
    const remove = { remove: [page.of('sams')], rows: { sams: page.lines.sams } };
    assert.equal(await change(remove, page.of('joint'), overdraft('sams')), 200);
    assert.deepEqual(
      [t.ids(), t.rows()],
      [
        ['mine', 'joint'],
        ['t-joint', 't-mine'],
      ],
    );
    assert.deepEqual(t.stored('joint').owners, both);
    // A debt they add is theirs, whichever account it names.
    for (const on of ['mine', 'joint']) {
      assert.equal((await (await sam.open()).add(account(`debt-${on}`, overdraft(on)))).status, 200);
      assert.deepEqual(t.stored(`debt-${on}`).owners, { [id]: 100 });
      assert.equal(t.stored(`debt-${on}`).overdraftOf, undefined);
    }
  }));

test('an overdraft a member sees stays on its account, whatever their save says, and goes with it', () =>
  setup(async t => {
    const { id, sam } = await household(t);
    const line = (name, on) => account(name, { kind: 'Debt', type: 'overdraft', overdraftOf: on });
    t.store.saveAccounts({ accounts: [line('o-joint', 'joint'), line('o-sams', 'sams')] });
    const on = name => [t.stored(name).overdraftOf, t.stored(name).owners];
    const joint = ['joint', { admin: 50, [id]: 50 }];
    for (const overdraftOf of ['sams', undefined]) {
      const edited = await (await sam.open()).edit('o-joint', { name: 'Ours', overdraftOf });
      assert.equal(edited.status, 200);
      assert.deepEqual(on('o-joint'), joint);
    }
    assert.equal(t.stored('o-joint').name, 'Ours');
    assert.equal((await (await sam.open()).remove('sams')).status, 200);
    assert.deepEqual(t.ids(), ['mine', 'joint', 'o-joint']);
  }));

test('a save in a person’s name keeps what they don’t own, and what it leaves out, even when asked to delete it', () =>
  setup(async t => {
    const { id } = await household(t);
    const member = { id, role: 'member', mode: 'me' };
    const admin = { id: 'admin', role: 'admin', mode: 'me' };
    const save = (viewer, accounts, remove) => asViewer(viewer, () => t.store.saveAccounts({ accounts }, { remove }));
    save(member, [], ['mine', 'joint']);
    save(member, [t.stored('joint')], ['joint']);
    save(member, [], []);
    save(admin, [], ['sams']);
    assert.deepEqual([t.ids(), t.rows()], ALL);
    // A share of one’s own, with no owners beside it, is the account’s and not just a view of it.
    save(admin, [account('mine', { share: 60 }), account('new', { share: 30 })], []);
    assert.deepEqual([t.stored('mine').share, t.stored('new').share], [60, 30]);
    save(member, [], ['sams']);
    assert.deepEqual(t.ids(), ['mine', 'joint', 'new']);
    // An account no longer shared: the share its view showed goes with the owners.
    save(admin, [account('joint', { share: 50 })], []);
    assert.deepEqual([t.stored('joint').owners, t.stored('joint').share], [undefined, undefined]);
  }));

test('what only the admin may do is refused below the addresses too', () =>
  setup(async t => {
    const { id } = await household(t);
    const edits = createWorkspaceEdits(t.store);
    const workspace = { version: 1, demo: false, accounts: [], transactions: [] };
    for (const [path, run] of [
      ['sample/leave', () => edits.leaveSample({})],
      ['sample/load', () => edits.loadSample()],
      ['replace', () => edits.replace({ confirm: 'REPLACE', workspace })],
      ['reset', () => edits.reset({ demo: false, accounts: '', rows: {} })],
    ]) {
      assert.throws(() => asViewer({ id, role: 'member', mode: 'me' }, run), { status: 403 });
      assert.equal(ROUTES[`/api/workspace/${path}`].access, 'admin');
    }
  }));

test('what a source’s import answers a member with is only theirs', () =>
  setup(async t => {
    const { id } = await household(t);
    const saved = asViewer({ id, role: 'member', mode: 'me' }, () => t.store.saveAccounts(t.store.accounts()));
    assert.deepEqual(
      saved.accounts.map(a => [a.id, a.share]),
      [
        ['joint', 50],
        ['sams', undefined],
      ],
    );
    assert.equal(saved.transactionCount, 2);
  }));

test('a member keeps their own source’s history when its account was deleted, not that of an account they can’t see', () =>
  setup(async t => {
    const { id, samCookie } = await household(t);
    t.store.save({ version: 1, demo: false, accounts: [account('mine', synced('c9', 'w-admin'))], transactions: [] });
    const arch = {
      gone: t.store.history.ensure('etoro', 'z-gone', 'z-gone'),
      admin: t.store.history.ensure('etoro', 'w-admin', 'w-admin'),
      theirs: t.store.history.ensure('etoro', 'w-gone', 'w-gone'),
    };
    // Sam's file source, whose account was deleted since; and the admin's, one account of which is gone too.
    t.store.sources.put(
      {
        id: 'c8',
        providerId: 'etoro',
        label: 'Sam’s file',
        status: 'ready',
        person: id,
        externalAccountIds: ['z-gone'],
        accountMappings: { 'z-gone': 'deleted' },
        archiveIds: { 'z-gone': arch.gone },
      },
      {},
    );
    t.store.sources.put(
      {
        id: 'c9',
        providerId: 'etoro',
        label: 'Admin’s',
        status: 'ready',
        externalAccountIds: ['w-admin', 'w-gone'],
        accountMappings: { 'w-admin': 'mine', 'w-gone': 'deleted-too' },
        archiveIds: { 'w-admin': arch.admin, 'w-gone': arch.theirs },
      },
      {},
    );
    const { archives, connections } = (await t.handler('/api/sources', { cookie: samCookie })).json;
    assert.deepEqual(
      archives.map(a => a.label),
      ['z-gone'],
    );
    assert.deepEqual(connections.find(c => c.id === 'c8').archiveIds, { 'z-gone': arch.gone });
    const member = { id, role: 'member', mode: 'me' };
    assert.equal(
      asViewer(member, () => t.sources.ownsArchive(arch.gone)),
      true,
      'and may still import into it',
    );
    assert.equal(
      asViewer(member, () => t.sources.ownsArchive(arch.admin)),
      false,
    );
  }, null));

test('a member reads only which of a source’s accounts fill accounts they see', () =>
  setup(async t => {
    const { id, samCookie } = await household(t);
    const accounts = [
      account('mine', synced('c1', 'x-admin')),
      account('joint', { owners: { admin: 50, [id]: 50 }, ...synced('c1', 'x-joint') }),
      account('sams', { owners: { [id]: 100 }, ...synced('c2', 'y-sam') }),
    ];
    t.store.save({ version: 1, demo: false, accounts, transactions: [] });
    // Each source account's saved history, as a sync keeps it.
    const arch = Object.fromEntries(
      ['x-admin', 'x-joint', 'x-left', 'y-sam', 'y-new'].map(x => [x, t.store.history.ensure('etoro', x, x)]),
    );
    const connection = (cid, externals, extra = {}) => ({
      id: cid,
      providerId: 'etoro',
      label: cid,
      status: 'ready',
      externalAccountIds: externals,
      accountMappings: Object.fromEntries(externals.map((x, i) => [x, extra.map?.[i] ?? 'skip'])),
      archiveIds: Object.fromEntries(externals.map(x => [x, arch[x]])),
      ...extra.more,
    });
    const c1 = connection('c1', ['x-admin', 'x-joint', 'x-left'], {
      map: ['mine', 'joint'],
      more: { archiveId: arch['x-admin'] },
    });
    t.store.sources.put(c1, {});
    t.store.sources.put(
      connection('c2', ['y-sam', 'y-new'], {
        map: ['sams', undefined],
        more: { person: id, archiveId: arch['y-sam'] },
      }),
      {},
    );
    const { connections } = (await t.handler('/api/sources', { cookie: samCookie })).json;
    const byId = Object.fromEntries(connections.map(c => [c.id, c]));
    assert.deepEqual(byId.c1.accountMappings, { 'x-joint': 'joint' });
    assert.deepEqual(byId.c1.externalAccountIds, ['x-joint']);
    assert.deepEqual(byId.c1.archiveIds, { 'x-joint': arch['x-joint'] });
    assert.equal(byId.c1.archiveId, undefined);
    assert.equal(JSON.stringify(byId.c1).includes('mine'), false, 'nothing names the admin’s account');
    // Their own connection: also what isn't taken in yet.
    assert.deepEqual(byId.c2.accountMappings, { 'y-sam': 'sams', 'y-new': 'skip' });
    assert.equal(byId.c2.archiveId, arch['y-sam']);
    // Nor which saved histories belong to someone else's accounts.
    const archives = (await t.handler('/api/sources', { cookie: samCookie })).json.archives.map(a => a.label).sort();
    assert.deepEqual(archives, ['x-joint', 'y-new', 'y-sam']);
    const admin = (await t.handler('/api/sources', { cookie: t.cookie })).json.connections;
    assert.deepEqual(admin.find(c => c.id === 'c1').accountMappings, {
      'x-admin': 'mine',
      'x-joint': 'joint',
      'x-left': 'skip',
    });
  }));

test('removing a source with its accounts takes only the accounts the page showed', () =>
  setup(
    async t => {
      const { post } = t.page();
      const connection = { id: 'c1', providerId: 'etoro', label: 'Broker', status: 'ready', accountMappings: {} };
      t.store.sources.put(connection, {});
      const remove = accounts => post('sources/remove', { connectionId: 'c1', deleteAccounts: true, accounts });
      await refused(t, () => remove(['a']), 'changed');
      await refused(t, () => remove('a b'), 'changed');
      // One that doesn't say which it showed, as an earlier version, deletes none.
      await refused(t, () => remove(undefined), 'older');
      assert.equal((await remove(['a', 'b'])).status, 200);
      assert.deepEqual([t.ids(), t.rows()], [['c'], ['t-c']]);
    },
    [account('a', synced('c1', 'x1')), account('b', synced('c1', 'x2')), account('c')],
  ));

test('keeping a source’s accounts, or dropping one of them, deletes no other', () =>
  setup(
    async t => {
      const { post } = t.page();
      const connection = { id: 'c1', providerId: 'etoro', label: 'Broker', status: 'ready', accountMappings: {} };
      t.store.sources.put(connection, {});
      // An earlier page that doesn't say which rows it read keeps them.
      await refused(t, () => post('sources/forget-account', { accountId: 'a' }), 'older');
      // Rows synced after the page read the account stop it.
      const stale = await t.page().open();
      t.store.transactions.insert([row('synced-late', 'a')]);
      await refused(t, () => stale.forget('a'), 'changed');
      assert.equal((await (await t.page().open()).forget('a')).status, 200);
      assert.deepEqual(
        [t.ids(), t.rows()],
        [
          ['b', 'c'],
          ['t-b', 't-c'],
        ],
      );
      const keep = { connectionId: 'c1', deleteAccounts: false, accounts: [] };
      assert.equal((await post('sources/remove', keep)).status, 200);
      assert.deepEqual([t.ids(), t.stored('b').source], [['b', 'c'], undefined]);
    },
    [account('a', synced('c1', 'x1')), account('b', synced('c1', 'x2')), account('c')],
  ));

test('values recorded on two pages are both kept; one for the same day is refused, and one changed isn’t deleted', () =>
  setup(
    async t => {
      const { post } = t.page();
      const save = (date, amount, was) => post('valuations/save', { accountId: 'h', date, amount, was });
      // The day it says itself counts, before anything is recorded.
      await refused(t, () => save('2025-01-15', '1.00', null), 'changed');
      assert.equal((await save('2026-01-10', '210.00', null)).status, 200);
      assert.equal((await save('2026-02-10', '220.00', null)).status, 200);
      await refused(t, () => save('2026-01-10', '999.00', null), 'changed');
      // One that doesn't say what it read for that date, as an earlier version, changes nothing.
      await refused(t, () => post('valuations/save', { accountId: 'h', date: '2026-03-10', amount: '1.00' }), 'older');
      await refused(t, () => post('valuations/delete', { accountId: 'h', date: '2026-01-10' }), 'older');
      await refused(t, () => post('valuations/delete', { accountId: 'h', date: '2026-02-10', was: '1.00' }), 'changed');
      assert.equal((await save('2026-01-10', '211.00', '210.00')).status, 200);
      assert.equal(
        (await post('valuations/delete', { accountId: 'h', date: '2026-02-10', was: '220.00' })).status,
        200,
      );
      assert.deepEqual(
        t.stored('h').valuations.map(v => v.amount),
        ['200.00', '211.00'],
      );
      assert.deepEqual(t.ids(), ['h', 'b']);
    },
    [account('h', { kind: 'Property', amount: '200.00', asOf: '2025-01-15' }), account('b')],
  ));

test('leaving the sample a second time, from a page that still shows it, keeps the real data and returns it', () =>
  setup(async t => {
    const [one, two] = [await t.page().open(), await t.page().open()];
    assert.equal(one.seen.demo, true);
    assert.equal((await one.leave()).json.demo, false);
    await (await t.page().open()).add(account('real'));
    t.store.transactions.insert([row('t-real', 'real')]);
    t.store.cache.put('budgets', { made: 'with real data' });
    const again = await two.leave();
    assert.deepEqual([again.status, again.json.demo, again.json.accounts.map(a => a.id)], [200, false, ['real']]);
    assert.deepEqual([t.rows(), t.store.cache.get('budgets')], [['t-real'], { made: 'with real data' }]);
    // Nor does a form still open over the sample put its account into the real data, or the other way round.
    await refused(t, () => one.add(account('late')), 'switched');
  }, null));

test('the sample is left only as the page saw it: an account, an edit or a row added there meanwhile stops it', () =>
  setup(async t => {
    for (const change of [
      async () => earlier(t, account('mine')),
      async page => page.edit(page.seen.accounts[0].id, { name: 'Typed here' }),
      async page => t.store.transactions.insert([row('typed', page.seen.accounts[0].id)]),
    ]) {
      const stale = await t.page().open();
      await change(await t.page().open());
      await refused(t, stale.leave, 'changed');
    }
    // What someone added there isn't the sample's: it stays, its rows too, and a loan forgets the sample's asset.
    const loan = { linkedAssetId: 'home', annualRate: 3 };
    earlier(t, account('debt', { kind: 'Debt', loan }));
    t.store.transactions.insert([row('t-mine', 'mine')]);
    assert.equal((await (await t.page().open()).leave()).json.demo, false);
    assert.deepEqual([t.ids(), t.rows()], [['mine', 'debt'], ['t-mine']]);
    assert.deepEqual(t.stored('debt').loan, { annualRate: 3 });
  }, null));

test('in a household, the sample is left only by the admin looking at everyone’s accounts', () =>
  setup(async t => {
    const { id, sam, me } = await household(t);
    const sample = demoWorkspace();
    t.store.save({ ...sample, accounts: [...sample.accounts, account('sams', { owners: { [id]: 100 } })] });
    await refused(t, (await me.open()).leave, 'hidden');
    await refused(t, (await sam.open()).leave, undefined, 403);
    await refused(t, () => sam.post('workspace/sample/load', {}), undefined, 403);
    assert.equal((await (await t.page().open()).leave()).json.demo, false);
    assert.deepEqual(t.ids(), ['sams'], 'a member’s own account stays');
  }));

test('after the sample, a plan line kept only by its accounts goes, its notes stay, and the plan saves', () =>
  setup(async t => {
    earlier(t, account('mine'));
    const line = (lineId, accountIds) => ({
      id: lineId,
      name: lineId,
      perBuy: 100,
      every: 'month',
      day: 1,
      currency: 'EUR',
      accountIds,
    });
    const plan = {
      currency: 'EUR',
      lines: [line('on-sample', ['ibkr']), line('both', ['ibkr', 'mine']), line('none', [])],
      log: { '2026-11': { 'on-sample': 40 } },
    };
    t.store.cache.put('monthlyPlan', plan);
    t.store.cache.put('monthlyPlan@sam', { ...plan, lines: [line('sams', ['crypto'])] });
    assert.equal((await (await t.page().open()).leave()).status, 200);
    const kept = t.store.cache.get('monthlyPlan');
    assert.deepEqual(
      kept.lines.map(l => [l.id, l.accountIds]),
      [
        ['both', ['mine']],
        ['none', []],
      ],
    );
    assert.deepEqual(kept.log, plan.log, 'what was noted stays');
    assert.deepEqual(t.store.cache.get('monthlyPlan@sam').lines, []);
    const saved = await t.page().post('plan/save', { currency: 'EUR', lines: kept.lines });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
  }, null));

test('a large workspace is reset and left in one short request', () =>
  setup(async t => {
    const values = Array.from({ length: 1000 }, (_, i) => ({
      date: new Date(Date.UTC(2020, 0, 1) + i * 86_400_000).toISOString().slice(0, 10),
      amount: `${1000 + i}.00`,
    }));
    const assets = Array.from({ length: 100 }, (_, i) =>
      account(`asset-${i}`, {
        kind: 'Property',
        valuations: values,
        asOf: values.at(-1).date,
        amount: values.at(-1).amount,
      }),
    );
    for (const demo of [true, false]) {
      const sample = demo ? demoWorkspace().accounts : [];
      t.store.save({ version: 1, demo, accounts: [...sample, ...assets], transactions: [] });
      const page = await t.page().open();
      const res = demo ? await page.leave() : await page.reset();
      assert.equal(res.status, 200, JSON.stringify(res.json).slice(0, 200));
      assert.equal(t.ids().length, demo ? 100 : 0);
    }
  }, null));

test('the sample loads into an empty workspace only', () =>
  setup(async t => {
    const { post, open } = t.page();
    const load = () => post('workspace/sample/load', {});
    await refused(t, load, 'notEmpty');
    // Nor over accounts the admin's own view doesn't show.
    const { id, me } = await household(t);
    t.store.save({ version: 1, demo: false, accounts: [account('s', { owners: { [id]: 100 } })], transactions: [] });
    await refused(t, () => me.post('workspace/sample/load', {}), 'notEmpty');
    // Rows without an account are data too.
    t.store.save({ version: 1, demo: false, accounts: [], transactions: [] });
    t.store.transactions.insert([row('left', 'nowhere')]);
    await refused(t, load, 'notEmpty');
    t.store.save({ version: 1, demo: false, accounts: [], transactions: [] });
    const real = await open();
    assert.equal((await load()).json.demo, true);
    assert.equal(t.ids().length, demoWorkspace().accounts.length);
    const added = await (await open()).edit(t.ids()[0], { name: 'Looked around' });
    assert.equal(added.status, 200);
    // Loaded again by a page that still shows the empty workspace: it's there already, as it was left.
    assert.equal((await load()).json.accounts[0].name, 'Looked around');
    await refused(t, () => real.add(account('real')), 'switched');
  }));

test('an edit undone can’t bring back the sample, or real data into it', () =>
  setup(async t => {
    const { post, open } = t.page();
    let page = await open();
    const edited = await page.edit(page.seen.accounts[0].id, { name: 'In the sample' });
    page = await open();
    await page.leave();
    await refused(t, () => post('workspace/undo', { token: edited.json.undoToken }), undefined);
    page = await open();
    const added = await page.clear();
    await post('workspace/sample/load', {});
    await refused(t, () => post('workspace/undo', { token: added.json.undoToken }), undefined);
  }, null));

test('leaving, loading, replacing or restoring ends the undo before it, even with everything as it was', () =>
  setup(async ({ store }) => {
    const edits = createWorkspaceEdits(store);
    const seen = () => ({ accounts: edits.accounts(), rows: edits.rows() });
    for (const step of [
      () => edits.replace({ confirm: 'REPLACE', workspace: store.getAll() }),
      () => store.backup.replace(store.backup.snapshot()),
      () => edits.change({ demo: false, remove: store.accounts().accounts, rows: edits.rows() }),
      () => edits.loadSample(),
      () => edits.leaveSample(seen()),
    ]) {
      const token = edits.change({ demo: store.accounts().demo });
      step();
      assert.throws(() => edits.undo(token), /expired/);
    }
  }));

test('a whole document replaces everything only when asked for by name, and only for the admin', () =>
  setup(async t => {
    const { post } = t.page();
    const workspace = { version: 1, demo: false, accounts: [account('z')], transactions: [row('t-z', 'z')] };
    for (const body of [workspace, { workspace }, { workspace, confirm: true }]) {
      await refused(t, () => post('workspace/replace', body), undefined, 400);
    }
    await refused(
      t,
      () => post('workspace/replace', { confirm: 'REPLACE', workspace: { ...workspace, accounts: 'nope' } }),
      undefined,
      400,
    );
    const edited = await (await t.page().open()).edit('a', { name: 'Before' });
    const res = await post('workspace/replace', { confirm: 'REPLACE', workspace });
    assert.deepEqual([res.status, t.ids(), t.rows()], [200, ['z'], ['t-z']]);
    await refused(t, () => post('workspace/undo', { token: edited.json.undoToken }), undefined);
    const { sam } = await household(t);
    await refused(t, () => sam.post('workspace/replace', { confirm: 'REPLACE', workspace }), undefined, 403);
    const kinds = t.store.activity.list().filter(e => e.kind === 'workspace-replaced');
    assert.equal(kinds.length, 1, 'kept in the record, once');
  }));

test('an edit is compared by what it holds, not by how it is written down', () => {
  assert.ok(same({ a: 1, b: undefined }, { a: 1 }));
  assert.ok(same({ a: [{ x: 1, y: 2 }] }, { a: [{ y: 2, x: 1 }] }));
  for (const [a, b] of [
    [{ a: 1 }, { a: 2 }],
    [[1], [1, 2]],
    [{}, []],
    [null, {}],
    ['1', 1],
  ]) {
    assert.equal(same(a, b), false);
  }
  const a = account('a');
  const linked = { ...a, ...synced('c', 'x') };
  assert.equal(changedSince(a, linked), true, 'connected meanwhile');
  assert.equal(changedSince(linked, a), true, 'and disconnected');
  assert.equal(changedSince(a, { ...a, name: 'x' }), true);
  // Only a synced account's own figures may move under an edit.
  assert.equal(changedSince(a, { ...a, amount: '1.00' }), true);
  const s = account('a', synced('c', 'x'));
  assert.equal(changedSince(s, { ...s, amount: '1.00' }), false);
  assert.equal(merged(s, { ...s, amount: '2.00' }, { ...s, amount: '1.00' }), null);
  assert.deepEqual(merged({ ...a, reserve: '5.00' }, a, { ...a, reserve: '5.00' }), a, 'a field taken away goes');
});

test('a refused edit starts again with what was typed, on the account as it is now', () => {
  const was = account('a', { lockedUntil: 2040, reserve: '5.00' });
  const typed = { ...was, name: 'Typed', lockedUntil: 2050, availableOn: '2050-02-01' };
  delete typed.reserve;
  const current = { ...was, institution: 'Elsewhere', amount: '7.00', lockedUntil: undefined, availableOn: undefined };
  const { reserve: _cleared, ...kept } = was;
  assert.deepEqual(redone(was, typed, current), {
    ...kept,
    name: 'Typed',
    institution: 'Elsewhere',
    amount: '7.00',
    lockedUntil: 2050,
    availableOn: '2050-02-01',
  });
  // Archived here and hidden elsewhere: the status and its date stay together.
  const archived = redone(was, { ...was, status: 'archived', archivedOn: '2026-10-01' }, { ...was, status: 'hidden' });
  assert.deepEqual([archived.status, archived.archivedOn], ['archived', '2026-10-01']);
  const active = redone({ ...was, status: 'hidden' }, was, { ...was, status: 'archived', archivedOn: '2026-10-01' });
  assert.deepEqual([active.status, active.archivedOn], [undefined, undefined]);
});
test('account undo restores deleted transactions but refuses to replace newer data or an expired edit', () =>
  withStore(store => {
    store.save(demoWorkspace());
    const before = store.get();
    let time = 0;
    const edits = createWorkspaceEdits(store, { now: () => time });
    const token = edits.change({
      demo: true,
      remove: before.accounts.filter(a => a.id === 'cash'),
      rows: edits.rows(['cash']),
    });
    assert.ok(store.get().transactions.length < before.transactions.length);
    edits.undo(token);
    assert.deepEqual(store.get(), before);
    const next = edits.change({
      demo: true,
      change: before.accounts.map(was => ({ was, now: { ...was, name: 'Changed' } })),
    });
    store.transactions.insert([
      {
        id: 'new',
        accountId: 'cash',
        date: '2026-10-31',
        amount: '1.00',
        kind: 'Expense',
        category: 'Other',
        description: 'New movement',
      },
    ]);
    assert.throws(() => edits.undo(next), /newer data/);
    const expired = edits.change({ demo: true });
    time = 6 * 60000;
    assert.throws(() => edits.undo(expired), /expired/);
  }));
