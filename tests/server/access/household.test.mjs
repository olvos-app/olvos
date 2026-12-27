// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Household members with their own sign-in: invites work once; each person has their own password, sessions and
// two-factor; what only the admin may do stays theirs.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { totp } from '../../../server/access/auth.mjs';
import { removePerson } from '../../../server/access/household.mjs';
import { checkPassword, hashPassword } from '../../../server/access/people.mjs';
import { asViewer } from '../../../server/access/viewer.mjs';
import { loadConfig } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { createAnalytics } from '../../../server/investments/analytics.mjs';
import { INSTRUMENT_KEY } from '../../../server/investments/instruments.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { syntheticFetch } from '../../fixtures/providers.mjs';
import { client } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const ADMIN_PASSWORD = 'synthetic horse battery';
const MEMBER_PASSWORD = 'another synthetic phrase';

async function setup(env, fn) {
  await withStore(async store => {
    const config = loadConfig({ OLVOS_URL: 'https://olvos.example.com', OLVOS_PASSWORD: ADMIN_PASSWORD, ...env });
    const fx = createFX(store, { fetchImpl: syntheticFetch });
    const call = client(createHandler(store, null, createSources(store, { fx, fetchImpl: env.fetchImpl }), fx, config));
    await fn({ store, call });
  });
}
const cookieOf = res => res.cookie.split(';')[0];

test('passwords are stored salted and slow-hashed, never as they are', () => {
  const stored = hashPassword(MEMBER_PASSWORD);
  assert.equal(JSON.stringify(stored).includes(MEMBER_PASSWORD), false);
  assert.equal(checkPassword(MEMBER_PASSWORD, stored), true);
  assert.equal(checkPassword('something else entirely', stored), false);
  assert.notEqual(hashPassword(MEMBER_PASSWORD).hash, stored.hash, 'a new salt each time');
});

test('the admin invites a member, who signs in with their own password; admin-only routes stay the admin’s', () =>
  setup({}, async ({ store, call }) => {
    const admin = cookieOf(await call('/api/auth/login', { body: { password: ADMIN_PASSWORD } }));
    assert.deepEqual(
      (await call('/api/household', { cookie: admin })).json.people.map(p => p.role),
      ['admin'],
    );
    const added = (await call('/api/household/add', { body: { name: 'Alex' }, cookie: admin })).json;
    assert.equal(added.person.joined, false);
    assert.equal(
      (await call('/api/household/add', { body: { name: 'alex' }, cookie: admin })).status,
      400,
      'names are unique',
    );

    assert.deepEqual((await call('/api/auth/invite', { body: { token: added.token } })).json, { name: 'Alex' });
    let token = added.token;
    const accept = password => call('/api/auth/invite/accept', { body: { token, password } });
    assert.equal((await accept('too short')).status, 400);
    assert.equal((await accept(ADMIN_PASSWORD)).status, 400, 'not the admin’s password');
    assert.equal((await accept(MEMBER_PASSWORD)).status, 410, 'and that one guess used the link up');
    token = (await call('/api/household/reinvite', { body: { id: added.person.id }, cookie: admin })).json.token;
    let res = await accept(MEMBER_PASSWORD);
    assert.deepEqual(res.json, { step: null });
    let member = cookieOf(res);
    assert.equal((await accept(MEMBER_PASSWORD)).status, 410, 'an invite works once');
    assert.equal(
      JSON.stringify(store.backup.snapshot(true)).includes('Alex'),
      false,
      'sign-in data stays out of backups',
    );

    const status = (await call('/api/auth/status', { cookie: member })).json;
    assert.deepEqual(status.person, { id: added.person.id, role: 'member', name: 'Alex' });
    assert.equal((await call('/api/workspace', { cookie: member })).status, 200);
    for (const [path, body] of [
      ['/api/household', undefined],
      ['/api/household/add', { name: 'Sam' }],
      ['/api/erase', { confirm: 'ERASE' }],
      ['/api/backups/export', { password: 'x' }],
      ['/api/assistant/configure', { id: 'ollama', model: 'llama3.2', active: true }],
      ['/api/market-providers/key', { id: 'twelvedata', key: 'synthetic' }],
      ['/api/access-tokens/create', { name: 'Kept after removal', scopes: ['rest'] }],
      ['/api/mcp/tokens/create', { name: 'Kept after removal' }],
      ['/api/notifications/settings', { email: { host: 'mail.example.com' } }],
      ['/api/settings', { logos: false }],
      ['/api/workspace/undo', {}],
      ['/api/workspace/replace', {}],
      ['/api/workspace/sample/leave', {}],
      ['/api/workspace/sample/load', {}],
    ]) {
      assert.equal((await call(path, { body, cookie: member })).status, 403, path);
    }
    res = await call('/api/auth/login', { body: { password: MEMBER_PASSWORD } });
    assert.equal((await call('/api/auth/status', { cookie: cookieOf(res) })).json.person.role, 'member');
    await call('/api/auth/logout-everywhere', { body: {}, cookie: member });
    assert.equal((await call('/api/workspace', { cookie: admin })).status, 200, 'the admin stays signed in');
    member = cookieOf(await call('/api/auth/login', { body: { password: MEMBER_PASSWORD } }));

    const stolen = member;
    const again = (await call('/api/household/reinvite', { body: { id: added.person.id }, cookie: admin })).json;
    assert.equal((await call('/api/workspace', { cookie: member })).status, 401);
    assert.equal((await call('/api/auth/login', { body: { password: MEMBER_PASSWORD } })).status, 401);
    assert.equal(
      (await call('/api/auth/invite', { body: { token: added.token } })).status,
      410,
      'the old link stops working',
    );
    member = cookieOf(
      await call('/api/auth/invite/accept', { body: { token: again.token, password: MEMBER_PASSWORD } }),
    );
    // A session from before the new invite stays signed out once the new password is set (a lost phone's, say).
    assert.equal((await call('/api/workspace', { cookie: stolen })).status, 401);
    assert.equal((await call('/api/workspace', { cookie: member })).status, 200);
    await call('/api/household/remove', { body: { id: added.person.id }, cookie: admin });
    assert.equal((await call('/api/workspace', { cookie: member })).status, 401);
    assert.equal((await call('/api/auth/login', { body: { password: MEMBER_PASSWORD }, ip: '10.0.0.9' })).status, 401);
    assert.deepEqual(
      (await call('/api/household', { cookie: admin })).json.people.map(p => p.role),
      ['admin'],
    );
    const activity = JSON.stringify(store.activity.list());
    assert.match(activity, /member-joined/);
    assert.equal(activity.includes(MEMBER_PASSWORD), false);
  }));

test('with two-factor on, each person sets up their own authenticator', () =>
  setup({ OLVOS_2FA: 'totp' }, async ({ store, call }) => {
    const code = secret => totp(secret, Math.floor(Date.now() / 30_000));
    let pending = cookieOf(await call('/api/auth/login', { body: { password: ADMIN_PASSWORD } }));
    const adminSetup = (await call('/api/auth/enroll', { body: {}, cookie: pending })).json;
    const admin = cookieOf(
      await call('/api/auth/enroll/confirm', { body: { code: code(adminSetup.secret) }, cookie: pending }),
    );
    const { token } = (await call('/api/household/add', { body: { name: 'Alex' }, cookie: admin })).json;
    let res = await call('/api/auth/invite/accept', { body: { token, password: MEMBER_PASSWORD } });
    assert.deepEqual(res.json, { step: 'enroll' });
    pending = cookieOf(res);
    assert.equal((await call('/api/workspace', { cookie: pending })).status, 401, 'half signed in is not signed in');
    const memberSetup = (await call('/api/auth/enroll', { body: {}, cookie: pending })).json;
    assert.notEqual(memberSetup.secret, adminSetup.secret);
    res = await call('/api/auth/enroll/confirm', { body: { code: code(memberSetup.secret) }, cookie: pending });
    assert.equal(res.json.recoveryCodes.length, 10);
    pending = cookieOf(await call('/api/auth/login', { body: { password: MEMBER_PASSWORD }, ip: '10.0.0.7' }));
    assert.equal(
      (await call('/api/auth/verify', { body: { code: code(adminSetup.secret) }, cookie: pending, ip: '10.0.0.7' }))
        .status,
      401,
      'the admin’s code is not the member’s',
    );
    assert.equal(store.auth.get('totp').confirmed, true);
  }));

test('trying passwords through an invite counts toward the sign-in limit, like the sign-in form', () =>
  setup({}, async ({ call }) => {
    const admin = cookieOf(await call('/api/auth/login', { body: { password: ADMIN_PASSWORD } }));
    const first = (await call('/api/household/add', { body: { name: 'Alex' }, cookie: admin })).json;
    await call('/api/auth/invite/accept', { body: { token: first.token, password: MEMBER_PASSWORD } });
    const second = (await call('/api/household/add', { body: { name: 'Sam' }, cookie: admin })).json;
    // Being told a password is taken says someone uses it, so it counts like a failed sign-in.
    const statuses = [];
    for (let i = 0; i < 12; i++) {
      statuses.push(
        (
          await call('/api/auth/invite/accept', {
            body: { token: second.token, password: MEMBER_PASSWORD },
            ip: '10.0.0.7',
          })
        ).status,
      );
    }
    // The link is used up by that one guess: no more passwords can be tried through it.
    assert.deepEqual(statuses, [400, ...Array(11).fill(410)]);
    // That guess was the first of the five: four wrong sign-ins later, the address is held back.
    const wrong = () => call('/api/auth/login', { body: { password: 'synthetic-wrong-guess' }, ip: '10.0.0.7' });
    for (let i = 0; i < 4; i++) assert.equal((await wrong()).status, 401);
    assert.equal((await wrong()).status, 429);
  }));

test('a member signing in with their own password never clears wrong guesses at someone else’s', () =>
  setup({}, async ({ call }) => {
    const admin = cookieOf(await call('/api/auth/login', { body: { password: ADMIN_PASSWORD } }));
    const added = (await call('/api/household/add', { body: { name: 'Alex' }, cookie: admin })).json;
    await call('/api/auth/invite/accept', { body: { token: added.token, password: MEMBER_PASSWORD } });
    const ip = '10.0.0.9';
    const guess = () => call('/api/auth/login', { body: { password: 'synthetic-wrong-guess' }, ip });
    const statuses = [];
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 3; i++) statuses.push((await guess()).status);
      // Between guesses, the member signs in with their own password (while not yet held back).
      const own = (await call('/api/auth/login', { body: { password: MEMBER_PASSWORD }, ip })).status;
      statuses.push(own);
    }
    assert.ok(statuses.includes(429), `held back after their own sign-ins: ${statuses.join(',')}`);
  }));

// Account owners: a member sees their own and joint accounts at their share, the admin the household; nothing a
// member can't see reaches them through another route.
const account = (id, name, extra = {}) => ({
  id,
  name,
  kind: 'Cash',
  institution: 'Synthetic bank',
  currency: 'EUR',
  amount: '1000.00',
  fx: '1',
  asOf: '2026-10-20',
  fxDate: '2026-10-20',
  ...extra,
});
const spend = (id, accountId, amount) => ({
  id,
  accountId,
  date: '2026-10-05',
  description: `Shop ${id}`,
  amount,
  kind: 'Expense',
  category: 'Groceries',
});

async function household(store, call) {
  const admin = cookieOf(await call('/api/auth/login', { body: { password: ADMIN_PASSWORD } }));
  const added = (await call('/api/household/add', { body: { name: 'Sam' }, cookie: admin })).json;
  const sam = cookieOf(
    await call('/api/auth/invite/accept', { body: { token: added.token, password: MEMBER_PASSWORD } }),
  );
  const id = added.person.id;
  store.save({
    version: 1,
    demo: false,
    accounts: [
      account('mine', 'Admin current'),
      account('joint', 'Joint savings', { owners: { admin: 50, [id]: 50 } }),
      account('sams', 'Sam current', { owners: { [id]: 100 } }),
    ],
    transactions: [spend('t1', 'mine', '10.00'), spend('t2', 'joint', '20.00'), spend('t3', 'sams', '30.00')],
  });
  return { admin, sam, id };
}
const seen = res => res.json.accounts.map(a => [a.id, a.share]);

test('a member sees their own and joint accounts at their share, and nothing of anyone else’s', () =>
  setup({}, async ({ store, call }) => {
    const { admin, sam } = await household(store, call);
    assert.deepEqual(seen(await call('/api/workspace', { cookie: sam })), [
      ['joint', 50],
      ['sams', undefined],
    ]);
    assert.deepEqual(
      seen(await call('/api/workspace', { cookie: sam, headers: { 'x-olvos-view': 'household' } })).length,
      2,
    );
    const list = body => call('/api/transactions', { body, cookie: sam });
    assert.deepEqual((await list({})).json.rows.map(t => t.id).sort(), ['t2', 't3']);
    assert.equal((await list({ query: 'Shop' })).json.total, 2);
    assert.equal((await list({ accountId: 'mine' })).json.total, 0, 'another person’s account by name gives nothing');
    assert.equal(
      (await call('/api/transactions/category', { body: { id: 't1', category: 'Travel' }, cookie: sam })).status,
      404,
    );
    assert.equal((await call('/api/transactions/details', { body: { id: 't1', note: 'x' }, cookie: sam })).status, 404);
    assert.equal(
      (await call('/api/transactions/category', { body: { id: 't3', category: 'Travel' }, cookie: sam })).status,
      200,
    );
    assert.equal(store.transactions.get('t1').category, 'Groceries');
    assert.equal((await call('/api/export/all', { body: {}, cookie: sam })).status, 403);
    const log = (await call('/api/activity', { cookie: sam })).json.entries;
    assert.ok(log.length > 0 && log.every(e => e.person === 'Sam'), JSON.stringify(log));
    assert.ok((await call('/api/activity', { cookie: admin })).json.entries.some(e => e.person !== 'Sam'));
    // Conversations with the assistant are their starter's: one from before households is the admin's alone.
    store.cache.put('assistant-threads-v1', {
      threads: [
        {
          id: 'old',
          title: 'My salary',
          updatedAt: '2026-10-01',
          display: [],
          context: { provider: null, messages: [] },
        },
      ],
    });
    assert.deepEqual((await call('/api/assistant/threads', { body: {}, cookie: sam })).json, []);
    assert.equal((await call('/api/assistant/thread', { body: { id: 'old' }, cookie: sam })).status, 404);
    assert.equal((await call('/api/assistant/thread/remove', { body: { id: 'old' }, cookie: sam })).status, 200);
    assert.equal(
      (await call('/api/assistant/threads', { body: {}, cookie: admin })).json.length,
      1,
      'removing by id touches only Sam’s',
    );
    // Figures: Sam's net worth is half the joint account and all of their own. Each person's figures are cached apart,
    // so asking in turn never hands one person's answer to another.
    const worth = async (cookie, headers = {}) =>
      (await call('/api/cashflow', { body: { currency: 'EUR' }, cookie, headers })).json.netWorth;
    assert.equal(await worth(sam), 1500);
    assert.equal(await worth(admin), 3000);
    assert.equal(await worth(admin, { 'x-olvos-view': 'me' }), 1500);
    assert.equal(await worth(sam), 1500);
  }));

test('the admin sees the household, or their own part on asking, and saving keeps what they don’t see', () =>
  setup({}, async ({ store, call }) => {
    const { admin, id } = await household(store, call);
    assert.deepEqual(seen(await call('/api/workspace', { cookie: admin })), [
      ['mine', undefined],
      ['joint', undefined],
      ['sams', undefined],
    ]);
    const me = { 'x-olvos-view': 'me' };
    const own = await call('/api/workspace', { cookie: admin, headers: me });
    assert.deepEqual(seen(own), [
      ['mine', undefined],
      ['joint', 50],
    ]);
    const edit = (accounts, change) => accounts.map(was => ({ was, now: change(was) }));
    const renamed = edit(own.json.accounts, a => (a.id === 'joint' ? { ...a, name: 'Joint pot' } : a));
    assert.equal(
      (
        await call('/api/workspace/change', {
          body: { demo: false, change: renamed },
          cookie: admin,
          headers: me,
        })
      ).status,
      200,
    );
    assert.deepEqual(
      store.allAccounts().accounts.map(a => [a.id, a.name, a.share, a.owners]),
      [
        ['mine', 'Admin current', undefined, undefined],
        ['joint', 'Joint pot', undefined, { admin: 50, [id]: 50 }],
        ['sams', 'Sam current', undefined, { [id]: 100 }],
      ],
    );
    const edited = await call('/api/workspace/change', {
      body: { demo: false },
      cookie: admin,
      headers: me,
    });
    assert.equal(
      (await call('/api/workspace/undo', { body: { token: edited.json.undoToken }, cookie: admin, headers: me }))
        .status,
      200,
    );
    assert.deepEqual(
      store.allAccounts().accounts.map(a => [a.id, a.name]),
      [
        ['mine', 'Admin current'],
        ['joint', 'Joint pot'],
        ['sams', 'Sam current'],
      ],
    );
    assert.equal(store.getAll().transactions.length, 3);
    const now = (await call('/api/workspace', { cookie: admin })).json.accounts;
    const tooMuch = edit(now, a => (a.id === 'joint' ? { ...a, owners: { admin: 80, [id]: 50 } } : a));
    assert.equal(
      (await call('/api/workspace/change', { body: { demo: false, change: tooMuch }, cookie: admin })).status,
      400,
    );
    await call('/api/household/remove', { body: { id }, cookie: admin });
    assert.deepEqual(
      store.allAccounts().accounts.map(a => a.owners),
      [undefined, { admin: 100 }, { admin: 100 }],
    );
  }));

test('a member adds and changes their own accounts; who owns an account stays as the admin set it', () =>
  setup({}, async ({ store, call }) => {
    const { sam, id } = await household(store, call);
    const mineNow = async () => (await call('/api/workspace', { cookie: sam })).json.accounts;
    const save = changes => call('/api/workspace/change', { body: { demo: false, ...changes }, cookie: sam });
    const stored = () => Object.fromEntries(store.allAccounts().accounts.map(a => [a.id, a]));

    // A new account is theirs, at the share they give; no undo is offered, since undo puts back everyone's accounts.
    const added = await save({ add: [account('car', 'Shared car', { kind: 'Other', share: 40 })] });
    assert.equal(added.status, 200);
    assert.equal(added.json.undoToken, undefined);
    assert.deepEqual(stored().car.owners, { [id]: 40 });
    assert.equal(stored().car.share, undefined);

    const named = async name => (await mineNow()).find(a => a.id === name);
    const was = await named('joint');
    const now = { ...was, name: 'Joint pot', owners: { [id]: 100 } };
    assert.equal((await save({ change: [{ was, now }] })).status, 200);
    assert.equal(stored().joint.name, 'Joint pot');
    assert.deepEqual(stored().joint.owners, { admin: 50, [id]: 50 });

    const value = accountId =>
      call('/api/valuations/save', { body: { accountId, date: '2026-10-01', amount: '900', was: null }, cookie: sam });
    assert.equal((await value('sams')).status, 200);
    assert.equal((await value('mine')).status, 404);

    assert.equal((await save({ remove: [await named('joint')] })).status, 403, 'not wholly theirs to delete');
    assert.equal((await save({ remove: [await named('sams'), await named('joint')] })).status, 403);
    assert.ok(stored().sams, 'and nothing of the same save was deleted');
    const { rows } = (await call('/api/workspace/rows', { cookie: sam })).json;
    assert.equal((await save({ remove: [await named('sams')] })).status, 409, 'not without the rows the page read');
    assert.equal((await save({ remove: [await named('sams')], rows })).status, 200);
    assert.deepEqual(Object.keys(stored()).sort(), ['car', 'joint', 'mine']);
    assert.equal(
      store.getAll().transactions.some(t => t.id === 't3'),
      false,
    );
    assert.equal(stored().mine.name, 'Admin current', 'the admin’s account is untouched');
    assert.equal(
      (
        await call('/api/workspace/replace', {
          body: { confirm: 'REPLACE', workspace: { version: 1, demo: false, accounts: [], transactions: [] } },
          cookie: sam,
        })
      ).status,
      403,
    );
  }));

test('net worth history: each person sees only their rows of the household’s snapshots, and a member’s visit keeps them whole', () =>
  setup({}, async ({ store, call }) => {
    const { admin, sam, id } = await household(store, call);
    const row = (accountId, extra = {}) => ({
      id: accountId,
      name: accountId,
      kind: 'Cash',
      currency: 'EUR',
      amount: '1000.00',
      fx: '1',
      ...extra,
    });
    store.cache.put('snapshots', [
      {
        month: '2026-09',
        date: '2026-09-30',
        accounts: [
          row('mine'),
          row('joint', { owners: { admin: 50, [id]: 50 } }),
          row('sams', { owners: { [id]: 100 } }),
          row('gone', { amount: '500.00' }), // the admin's, since removed
        ],
      },
    ]);
    const september = async cookie =>
      (await call('/api/reports/months', { body: { currency: 'EUR' }, cookie })).json.rows.find(
        r => r.month === '2026-09',
      )?.netWorth;
    assert.equal(await september(sam), 1500);
    assert.equal(await september(admin), 3500);
    const current = store.cache.get('snapshots').at(-1);
    assert.deepEqual(current.accounts.map(a => a.id).sort(), ['joint', 'mine', 'sams']);
    assert.deepEqual(current.accounts.find(a => a.id === 'joint').owners, { admin: 50, [id]: 50 });
  }));

test('each person keeps their own goals and plans; leaving the household takes theirs with them', () =>
  setup({}, async ({ store, call }) => {
    const { admin, sam, id } = await household(store, call);
    const goal = (name, cookie) =>
      call('/api/goals/save', {
        body: { name, currency: 'EUR', target: '5000', saved: '100', accountIds: [] },
        cookie,
      });
    assert.equal((await goal('Holiday', admin)).status, 200);
    assert.equal((await goal('New bike', sam)).status, 200);
    const names = async cookie => JSON.stringify((await call('/api/goals', { body: {}, cookie })).json);
    assert.match(await names(admin), /Holiday/);
    assert.doesNotMatch(await names(admin), /New bike/);
    assert.match(await names(sam), /New bike/);
    assert.doesNotMatch(await names(sam), /Holiday/);
    assert.match(JSON.stringify(store.cache.get('goals')), /Holiday/);
    await call('/api/household/remove', { body: { id }, cookie: admin });
    assert.equal(store.cache.get(`goals@${id}`), null);
    assert.match(await names(admin), /Holiday/);
  }));

test('a member connects their own source; its accounts are theirs, and only they change it', () =>
  setup({ fetchImpl: syntheticFetch }, async ({ store, call }) => {
    const { admin, sam, id } = await household(store, call);
    const connect = (label, cookie) =>
      call('/api/sources/connect', {
        body: {
          providerId: 'etoro',
          label,
          credentials: { apiKey: 'synthetic-public-123', userKey: 'synthetic-user-456' },
        },
        cookie,
      });
    const samsSource = (await connect('Sam’s broker', sam)).json;
    const adminSource = (await connect('Admin broker', admin)).json;
    assert.equal(store.sources.list().find(c => c.id === samsSource.id).person, id);
    assert.equal(store.sources.list().find(c => c.id === adminSource.id).person, undefined);

    const preview = (await call('/api/sources/preview', { body: { connectionId: samsSource.id }, cookie: sam })).json;
    const applied = await call('/api/sources/apply', {
      body: { connectionId: samsSource.id, previewId: preview.id, accountId: 'new', fx: '0.92', fxDate: '2026-10-28' },
      cookie: sam,
    });
    assert.equal(applied.status, 200, JSON.stringify(applied.json));
    const brought = store.allAccounts().accounts.find(a => a.source?.connectionId === samsSource.id);
    assert.deepEqual(brought.owners, { [id]: 100 });

    const list = async cookie => (await call('/api/sources', { cookie })).json.connections.map(c => c.label).sort();
    assert.deepEqual(await list(sam), ['Sam’s broker']);
    assert.deepEqual(await list(admin), ['Admin broker', 'Sam’s broker']);

    for (const path of [
      '/api/sources/preview',
      '/api/sources/sync',
      '/api/sources/remove',
      '/api/sources/disconnect',
      '/api/sources/authorize',
    ]) {
      assert.equal((await call(path, { body: { connectionId: adminSource.id }, cookie: sam })).status, 403, path);
    }
    const reconnect = await call('/api/sources/connect', {
      body: {
        providerId: 'etoro',
        label: 'Mine now',
        connectionId: adminSource.id,
        credentials: { apiKey: 'a-123', userKey: 'b-456' },
      },
      cookie: sam,
    });
    assert.equal(reconnect.status, 403);
    assert.equal(store.sources.list().find(c => c.id === adminSource.id).label, 'Admin broker');
  }));

test('a member imports a file into their own account, never into someone else’s', () =>
  setup({}, async ({ store, call }) => {
    const { sam } = await household(store, call);
    const csv = 'date,description,amount,type,category,external_id\n2026-10-01,Coffee,2.10,Expense,Food,x1';
    const into = accountId =>
      call('/api/import/commit', { body: { name: 'list.csv', text: csv, accountId }, cookie: sam });
    assert.equal((await into('sams')).json.added, 1);
    assert.ok([400, 404].includes((await into('mine')).status));
    assert.equal(store.getAll().transactions.filter(t => t.accountId === 'mine').length, 1, 'only the admin’s own row');
  }));

test('a member adds holdings by hand to their own account; the admin’s go to theirs', () =>
  setup({ fetchImpl: syntheticFetch }, async ({ store, call }) => {
    const { admin, sam, id } = await household(store, call);
    const add = (symbol, cookie, extra = {}) =>
      call('/api/holdings/add', {
        body: { symbol, currency: 'EUR', quantity: 2, price: 10, date: '2026-10-01', ...extra },
        cookie,
      });
    assert.equal((await add('SAMCO', sam)).status, 200);
    assert.equal((await add('ADMCO', admin)).status, 200);
    const manual = store.sources.list().filter(c => c.providerId === 'manual');
    assert.equal(manual.length, 2, 'one hand-added account each');
    const samsSource = manual.find(c => c.person === id);
    const samsAccount = store.allAccounts().accounts.find(a => a.id === Object.values(samsSource.accountMappings)[0]);
    assert.deepEqual(samsAccount.owners, { [id]: 100 });
    const symbols = async cookie =>
      (await call('/api/holdings/entries', { body: {}, cookie })).json.entries.map(e => e.symbol).sort();
    assert.deepEqual(await symbols(sam), ['SAMCO']);
    assert.deepEqual(await symbols(admin), ['ADMCO', 'SAMCO']);
    const adminEntry = (await call('/api/holdings/entries', { body: {}, cookie: admin })).json.entries.find(
      e => e.symbol === 'ADMCO',
    );
    assert.equal((await call('/api/holdings/remove', { body: { id: adminEntry.id }, cookie: sam })).status, 404);
    const linked = await add('SAMCO', sam, { priceFeed: { url: 'https://prices.example.com/x.csv', currency: 'EUR' } });
    assert.equal(linked.status, 403);
  }));

test('a member prices what they added by hand; a price goes with the holding of whoever set it', () =>
  setup({ fetchImpl: syntheticFetch }, async ({ store, call }) => {
    const { admin, sam, id } = await household(store, call);
    const add = (symbol, cookie) =>
      call('/api/holdings/add', {
        body: { symbol, currency: 'EUR', quantity: 2, price: 10, date: '2026-10-01' },
        cookie,
      });
    const price = (symbol, cookie, extra = {}) =>
      call('/api/holdings/price', {
        body: { symbol, currency: 'EUR', price: 12, date: '2026-10-10', ...extra },
        cookie,
      });
    // Both hold the same fund by hand (Sam's account made first), and the admin holds one Sam doesn't.
    assert.equal((await add('BOTH', sam)).status, 200);
    assert.equal((await add('ADMCO', admin)).status, 200);
    assert.equal((await add('BOTH', admin)).status, 200);
    const manual = store.sources.list().filter(c => c.providerId === 'manual');
    const pricesIn = connection =>
      store.history
        .compose(connection.archiveId)
        .activities.filter(a => a.unitPrice)
        .map(a => a.symbol);
    const samsSource = manual.find(c => c.person === id);
    const adminsSource = manual.find(c => !c.person);
    assert.equal((await price('BOTH', sam)).status, 200);
    assert.deepEqual(pricesIn(samsSource), ['BOTH'], 'kept with Sam’s holding');
    assert.deepEqual(pricesIn(adminsSource), []);
    assert.equal((await price('BOTH', admin)).status, 200);
    assert.deepEqual(pricesIn(adminsSource), ['BOTH'], 'the admin’s goes with theirs, not the first found');
    assert.equal((await price('ADMCO', sam)).status, 400);
    const linked = await price('BOTH', sam, {
      priceFeed: { url: 'https://prices.example.com/x.csv', currency: 'EUR' },
    });
    assert.equal(linked.status, 403);
  }));

test('a member counts money paid back and decides on large payments, only for what they see', () =>
  setup({}, async ({ store, call }) => {
    const { admin, sam } = await household(store, call);
    const income = (id, accountId, amount) => ({
      ...spend(id, accountId, amount),
      date: '2026-10-08',
      kind: 'Income',
      category: 'Other',
    });
    store.transactions.insert([
      income('in-admin', 'mine', '15.00'),
      income('in-sam', 'sams', '10.00'),
      income('in-sam2', 'sams', '5.00'),
    ]);
    const payBack = (id, purchaseId, cookie) => call('/api/transactions/payback', { body: { id, purchaseId }, cookie });
    // The joint purchase cost 20: the admin's 15 counts against it, though Sam doesn't see that account.
    assert.equal((await payBack('in-admin', 't2', admin)).status, 200);
    assert.equal((await payBack('in-sam', 't2', sam)).status, 400, 'would pay back more than it cost');
    assert.equal((await payBack('in-sam2', 't2', sam)).status, 200);
    assert.equal(store.transactions.get('in-sam2').refundOf, 't2');
    assert.equal((await payBack('in-sam', 't1', sam)).status, 404, 'someone else’s purchase');
    assert.equal(
      (await call('/api/transactions/payback/remove', { body: { id: 'in-admin' }, cookie: sam })).status,
      404,
    );
    assert.equal(
      (await call('/api/transactions/payback/remove', { body: { id: 'in-sam2' }, cookie: sam })).status,
      200,
    );
    assert.equal(store.transactions.get('in-sam2').refundOf, undefined);
    const decide = (id, cookie) => call('/api/oneoffs/decide', { body: { id, decision: 'oneoff' }, cookie });
    assert.equal((await decide('t3', sam)).status, 200);
    assert.equal(store.transactions.get('t3').reviewed, 'oneoff');
    assert.equal((await decide('t1', sam)).status, 404);
    assert.equal(store.transactions.get('t1').reviewed, undefined);
  }));

test('a member decides on transfers and refunds only when both sides are theirs to see', () =>
  setup({}, async ({ store, call }) => {
    const { admin, sam } = await household(store, call);
    const row = (id, accountId, kind) => ({
      ...spend(id, accountId, '50.00'),
      kind,
      category: kind === 'Income' ? 'Other' : 'Groceries',
    });
    store.transactions.insert([
      row('s-out', 'sams', 'Expense'),
      row('j-in', 'joint', 'Income'),
      row('a-out', 'mine', 'Expense'),
      row('j-in2', 'joint', 'Income'),
    ]);
    const match = (action, outId, inId, cookie) =>
      call(`/api/matches/${action}`, { body: { type: 'transfer', outId, inId }, cookie });
    assert.equal((await match('confirm', 's-out', 'j-in', sam)).status, 200);
    assert.equal(store.transactions.get('j-in').linkedTo, 's-out');
    assert.equal((await match('undo', 's-out', 'j-in', sam)).status, 200);
    assert.equal(store.transactions.get('j-in').linkedTo, undefined);
    // One the admin linked from their own account: Sam sees only the joint side, so it stays whole.
    assert.equal((await match('confirm', 'a-out', 'j-in2', sam)).status, 404);
    assert.equal((await match('confirm', 'a-out', 'j-in2', admin)).status, 200);
    assert.equal((await match('undo', 'a-out', 'j-in2', sam)).status, 404);
    assert.equal(store.transactions.get('j-in2').linkedTo, 'a-out');
    assert.equal(store.transactions.get('a-out').linkedTo, 'j-in2');
    assert.equal((await match('dismiss', 'a-out', 'j-in', sam)).status, 404);
    assert.equal((await match('dismiss', 's-out', 'j-in', sam)).status, 200);
  }));

test('a member sorts their own transactions without making household rules; the admin’s rules reach everyone’s', () =>
  setup({}, async ({ store, call }) => {
    const { admin, sam } = await household(store, call);
    const coffee = (id, accountId) => ({
      ...spend(id, accountId, '3.00'),
      description: 'CAFE LUNA 123',
      category: 'Uncategorized',
    });
    store.transactions.insert([
      coffee('c-mine', 'mine'),
      coffee('c-joint', 'joint'),
      coffee('c-sams', 'sams'),
      { ...coffee('c-sams2', 'sams'), amount: '4.50' },
    ]);
    const rules = () => store.cache.get('categoryRules') ?? [];
    const before = JSON.stringify(rules());
    const sorted = (
      await call('/api/categories/rule', { body: { match: 'cafe luna', category: 'Food & drink' }, cookie: sam })
    ).json;
    assert.equal(sorted.rule, false, JSON.stringify(sorted));
    assert.deepEqual(sorted.ids.sort(), ['c-joint', 'c-sams', 'c-sams2']);
    assert.equal(store.transactions.get('c-mine').category, 'Uncategorized', 'not the admin’s own');
    assert.equal(store.transactions.get('c-sams').categoryManual, true);
    assert.equal(JSON.stringify(rules()), before, 'no household rule');
    // Undo with the token puts each back exactly as it was; one changed meanwhile is left as it is.
    await call('/api/transactions/category', { body: { id: 'c-joint', category: 'Groceries' }, cookie: sam });
    const undone = (
      await call('/api/categories/unrule', {
        body: { match: 'cafe luna', category: 'Food & drink', token: sorted.token },
        cookie: sam,
      })
    ).json;
    assert.deepEqual([undone.updated, undone.changed], [2, 1]);
    // Back to what the rules give it, like the same merchant's row the member never sorted.
    assert.ok(!store.transactions.get('c-sams').categoryManual);
    assert.equal(store.transactions.get('c-sams').category, store.transactions.get('c-mine').category);
    assert.equal(store.transactions.get('c-joint').category, 'Groceries');
    // A token is used once.
    await call('/api/transactions/category/reset', { body: { id: 'c-joint' }, cookie: sam });
    const again = (
      await call('/api/categories/rule', { body: { match: 'cafe luna', category: 'Food & drink' }, cookie: sam })
    ).json;
    assert.ok(again.ids.includes('c-joint'));
    await call('/api/transactions/category/reset', { body: { id: 'c-sams2' }, cookie: sam });
    assert.equal(
      (
        await call('/api/transactions/category', {
          body: { id: 'c-sams', category: 'Groceries', match: 'cafe luna' },
          cookie: sam,
        })
      ).status,
      200,
    );
    assert.equal(JSON.stringify(rules()), before);
    store.transactions.insert([{ ...coffee('k-sams', 'sams'), description: 'KIOSK 9' }]);
    const rule = await call('/api/categories/rule', {
      body: { match: 'kiosk', category: 'Groceries' },
      cookie: admin,
      headers: { 'x-olvos-view': 'me' },
    });
    assert.equal(rule.status, 200);
    assert.equal(store.transactions.get('k-sams').category, 'Groceries');
  }));

test('a member sees the history of their own sources only, and imports statements only into those', () =>
  setup({ fetchImpl: syntheticFetch }, async ({ store, call }) => {
    const { admin, sam } = await household(store, call);
    const add = (symbol, cookie) =>
      call('/api/holdings/add', {
        body: { symbol, currency: 'EUR', quantity: 1, price: 10, date: '2026-10-01' },
        cookie,
      });
    await add('ADMCO', admin);
    await add('SAMCO', sam);
    const archives = async cookie => (await call('/api/sources', { cookie })).json.archives.map(a => a.id);
    const all = await archives(admin);
    const samsOwn = await archives(sam);
    assert.equal(all.length, 2);
    assert.equal(samsOwn.length, 1, 'not the admin’s');
    const theirs = all.find(id => !samsOwn.includes(id));
    const preview = archiveId =>
      call('/api/statements/preview', { body: { archiveId, name: 'a.csv', text: 'date,amount' }, cookie: sam });
    assert.equal((await preview(theirs)).status, 404);
    assert.notEqual((await preview(samsOwn[0])).status, 404);
  }));

test('a member sees which of their holdings have a price link, but not the link’s address, which can carry a key', () =>
  setup({ fetchImpl: syntheticFetch }, async ({ store, call }) => {
    const { admin, sam } = await household(store, call);
    await call('/api/holdings/add', {
      body: { symbol: 'FUND', currency: 'EUR', quantity: 1, price: 10, date: '2026-10-01' },
      cookie: sam,
    });
    const link = symbol => ({
      symbol,
      currency: 'EUR',
      name: symbol,
      feed: { url: `https://prices.example.com/${symbol}.csv`, format: 'csv', currency: 'EUR', multiplier: '1' },
    });
    store.cache.put('manual-price-feeds-v1', {
      feeds: [
        link('THEIRS'),
        {
          symbol: 'FUND',
          currency: 'EUR',
          name: 'Fund',
          feed: {
            url: 'https://prices.example.com/f.csv?apikey=s3cret',
            format: 'csv',
            currency: 'EUR',
            multiplier: '1',
          },
        },
      ],
    });
    await call('/api/holdings/add', {
      body: { symbol: 'THEIRS', currency: 'EUR', quantity: 1, price: 10, date: '2026-10-01' },
      cookie: admin,
    });
    // Facts for every instrument the household holds by hand: a member sees those of their own holding only.
    const facts = { asOf: '2026-01-01', reference: 'Synthetic factsheet', sector: 'Technology' };
    const everyone = asViewer({ id: 'admin', role: 'admin', mode: 'household' }, () =>
      createAnalytics(store).visibleKeys(),
    );
    store.cache.put(INSTRUMENT_KEY, {
      version: 1,
      entries: Object.fromEntries([...everyone.facts].map(key => [key, facts])),
    });
    const described = async cookie => Object.keys((await call('/api/instruments', { cookie })).json.entries);
    assert.ok((await described(admin)).some(key => key.includes('THEIRS')));
    const samSees = await described(sam);
    assert.ok(samSees.some(key => key.includes('FUND')));
    assert.ok(!samSees.some(key => key.includes('THEIRS')));
    const feeds = async cookie => (await call('/api/holdings/feeds', { body: {}, cookie })).json.feeds;
    assert.match((await feeds(admin)).find(f => f.symbol === 'FUND').feed.url, /apikey=s3cret/);
    // A link for a holding only someone else has isn't theirs to see: it would tell them what that person holds.
    const seen = await feeds(sam);
    assert.deepEqual(
      seen.map(f => f.symbol),
      ['FUND'],
    );
    assert.equal(seen[0].feed.url, 'https://prices.example.com');
  }));

test('when a member leaves, the sources they connected become the admin’s and their conversations go', () =>
  setup({ fetchImpl: syntheticFetch }, async ({ store, call }) => {
    const { admin, sam, id } = await household(store, call);
    await call('/api/holdings/add', {
      body: { symbol: 'SAMCO', currency: 'EUR', quantity: 1, price: 10, date: '2026-10-01' },
      cookie: sam,
    });
    store.cache.put('assistant-threads-v1', {
      threads: [
        {
          id: 'a',
          person: id,
          title: 'Sam asks',
          updatedAt: '2026-10-02',
          display: [],
          context: { provider: null, messages: [] },
        },
        {
          id: 'b',
          title: 'Admin asks',
          updatedAt: '2026-10-01',
          display: [],
          context: { provider: null, messages: [] },
        },
      ],
    });
    assert.ok(store.sources.list().some(c => c.person === id));
    assert.equal((await call('/api/household/remove', { body: { id }, cookie: admin })).status, 200);
    assert.ok(
      store.sources.list().every(c => !c.person),
      'no source left with someone who has gone',
    );
    assert.deepEqual(
      store.cache.get('assistant-threads-v1').threads.map(t => t.id),
      ['b'],
    );
    const entries = (await call('/api/holdings/entries', { body: {}, cookie: admin })).json.entries;
    assert.equal(
      (await call('/api/holdings/price', { body: { symbol: 'SAMCO', currency: 'EUR', price: 11 }, cookie: admin }))
        .status,
      200,
    );
    assert.ok(entries.some(e => e.symbol === 'SAMCO'));
  }));

test('each person keeps their own interface preferences', () =>
  setup({}, async ({ store, call }) => {
    const { admin, sam } = await household(store, call);
    const save = (values, cookie) => call('/api/preferences', { body: { values }, cookie });
    const read = async cookie => (await call('/api/preferences', { cookie })).json.values;
    assert.equal(await read(sam), null);
    assert.equal((await save({ 'olvos-theme': 'dark' }, admin)).status, 200);
    assert.equal((await save({ 'olvos-theme': 'light', 'olvos-accent': 'teal' }, sam)).status, 200);
    assert.deepEqual(await read(admin), { 'olvos-theme': 'dark' });
    assert.deepEqual(await read(sam), { 'olvos-theme': 'light', 'olvos-accent': 'teal' });
    assert.equal((await save({ 'olvos-hidden': '1' }, sam)).status, 400);
  }));

test('a change to one interface preference leaves the others as another device saved them', () =>
  setup({}, async ({ store, call }) => {
    const { admin, sam } = await household(store, call);
    const post = (body, cookie) => call('/api/preferences', { body, cookie });
    const read = async cookie => (await call('/api/preferences', { cookie })).json.values;
    await post({ changes: { 'olvos-theme': 'dark' } }, admin);
    await post({ changes: { 'olvos-accent': 'teal' } }, admin);
    assert.deepEqual(await read(admin), { 'olvos-theme': 'dark', 'olvos-accent': 'teal' });
    assert.equal(await read(sam), null, 'each person’s own');
    // Cleared is a choice too: kept, so the other device clears it.
    await post({ changes: { 'olvos-hidden-pages': 'markets' } }, admin);
    await post({ changes: { 'olvos-hidden-pages': '' } }, admin);
    assert.equal((await read(admin))['olvos-hidden-pages'], '');
    // An earlier app sends its whole set, and that stays the whole set.
    await post({ values: { 'olvos-theme': 'light' } }, admin);
    assert.deepEqual(await read(admin), { 'olvos-theme': 'light' });
    assert.equal((await post({ changes: { 'olvos-hidden': '1' } }, admin)).status, 400);
    assert.equal((await post({ changes: [] }, admin)).status, 400);
    assert.equal((await post({}, admin)).status, 400);
    assert.deepEqual(await read(admin), { 'olvos-theme': 'light' });
  }));

test('saved preferences that can’t be read are said so and never saved over', () =>
  setup({}, async ({ store, call }) => {
    const { admin, sam } = await household(store, call);
    store.cache.put('preferences-v1', { values: 'damaged' });
    const read = await call('/api/preferences', { cookie: admin });
    assert.deepEqual([read.status, read.json.data.reason], [409, 'unreadable']);
    for (const body of [{ changes: { 'olvos-theme': 'dark' } }, { values: { 'olvos-theme': 'dark' } }]) {
      assert.equal((await call('/api/preferences', { body, cookie: admin })).status, 409);
    }
    assert.deepEqual(store.cache.asKept('preferences-v1'), { values: 'damaged' });
    assert.equal((await call('/api/preferences', { cookie: sam })).status, 200, 'another person’s own are untouched');
  }));

test('inviting someone again stops their earlier link, and removing them stops every link', () =>
  setup({}, async ({ call }) => {
    const admin = cookieOf(await call('/api/auth/login', { body: { password: ADMIN_PASSWORD } }));
    const added = (await call('/api/household/add', { body: { name: 'Alex' }, cookie: admin })).json;
    const again = (await call('/api/household/reinvite', { body: { id: added.person.id }, cookie: admin })).json;
    const accept = token => call('/api/auth/invite/accept', { body: { token, password: MEMBER_PASSWORD } });
    assert.equal((await call('/api/auth/invite', { body: { token: added.token } })).status, 410);
    assert.equal((await accept(added.token)).status, 410, 'the old link sets no password');
    const removed = (await call('/api/household/add', { body: { name: 'Sam' }, cookie: admin })).json;
    await call('/api/household/remove', { body: { id: removed.person.id }, cookie: admin });
    assert.equal((await accept(removed.token)).status, 410);
    assert.equal((await accept(again.token)).status, 200, 'the newest link works');
  }));

test('typed fund prices stay with the person who typed them, even under the same code: never read or changed by another', () =>
  setup({ fetchImpl: syntheticFetch }, async ({ store, call }) => {
    const { admin, sam } = await household(store, call);
    const add = cookie =>
      call('/api/holdings/add', {
        body: { symbol: 'SYNPRIVATE', currency: 'EUR', quantity: 10, price: 2, date: '2026-01-01' },
        cookie,
      });
    const price = (value, date, cookie) =>
      call('/api/holdings/price', { body: { symbol: 'SYNPRIVATE', currency: 'EUR', price: value, date }, cookie });
    const mine = (await add(admin)).json.accountId;
    assert.equal((await price(7, '2026-02-01', admin)).status, 200);
    assert.equal((await price(8, '2026-03-01', admin)).status, 200);
    // Knowing the code reveals nothing: the benchmark read has no history of it from anyone's typed prices.
    const bench = await call('/api/benchmark', {
      body: { symbol: 'SYNPRIVATE', currency: 'EUR', from: '2026-01-01', to: '2026-12-01' },
      cookie: sam,
    });
    assert.ok(!(bench.json.rows ?? []).some(r => ['7', '8'].includes(String(r.close))), 'no typed price of another');
    // Sam's own holding under the same code keeps Sam's prices, and the admin's account keeps the admin's.
    const theirs = (await add(sam)).json.accountId;
    assert.equal((await price(70, '2026-02-01', sam)).status, 200);
    assert.equal((await price(80, '2026-03-01', sam)).status, 200);
    const amount = id => store.accounts().accounts.find(a => a.id === id).amount;
    assert.deepEqual([amount(mine), amount(theirs)], ['80.00', '800.00']);
    // Each one's value history is drawn from their own typed prices.
    const valueOn = async (accountId, cookie, date) =>
      (
        await call('/api/investment-history/derived', {
          body: { accountId, from: '2026-01-01', to: '2026-03-31' },
          cookie,
        })
      ).json.series?.find(p => p.date === date)?.value;
    assert.equal(Number(await valueOn(mine, admin, '2026-03-15')), 80);
    assert.equal(Number(await valueOn(theirs, sam, '2026-03-15')), 800);
    assert.equal(store.prices.get('SYNPRIVATE', 'EUR')?.status === 'manual', false, 'no shared typed history');
    // Sam can't read the admin's account history at all.
    assert.notEqual(Number(await valueOn(mine, sam, '2026-03-15')), 80);
  }));

test('a member can neither look at nor move another person’s hand-kept fund into a pot', () =>
  setup({ fetchImpl: syntheticFetch }, async ({ store, call }) => {
    const { admin, sam } = await household(store, call);
    const added = await call('/api/holdings/add', {
      body: { symbol: 'SYNMINE', currency: 'EUR', quantity: 1, price: 2, date: '2026-01-01' },
      cookie: admin,
    });
    const asked = { accountId: added.json.accountId, symbol: 'SYNMINE', currency: 'EUR' };
    const preview = await call('/api/holdings/move/preview', { body: asked, cookie: admin });
    assert.equal(preview.status, 200);
    assert.equal((await call('/api/holdings/move/preview', { body: asked, cookie: sam })).status, 404);
    const moved = await call('/api/holdings/move', {
      body: { ...asked, revision: preview.json.revision, pot: { name: 'Sam’s pot' } },
      cookie: sam,
    });
    assert.equal(moved.status, 404);
    assert.ok(
      store.accounts().accounts.every(a => a.name !== 'Sam’s pot'),
      'no pot is made',
    );
  }));

test('a fund moved into a pot keeps who owns it and at what share; a pot owned otherwise is refused', () =>
  setup({ fetchImpl: syntheticFetch }, async ({ store, call }) => {
    const { admin, sam, id } = await household(store, call);
    const add = (symbol, extra = {}) =>
      call('/api/holdings/add', {
        body: { symbol, currency: 'EUR', quantity: 10, price: 2, date: '2026-01-01', ...extra },
        cookie: admin,
      });
    const { accountId } = (await add('SYNSHARE')).json;
    const setOwners = (accountIdToSet, owners) => {
      const w = store.allAccounts();
      store.saveAccounts({ ...w, accounts: w.accounts.map(a => (a.id === accountIdToSet ? { ...a, owners } : a)) });
    };
    setOwners(accountId, { admin: 50, [id]: 50 });
    const samsPart = async () =>
      (await call('/api/workspace', { cookie: sam })).json.accounts.reduce(
        (sum, a) => sum + (Number(a.amount) * (a.share ?? 100)) / 100,
        0,
      );
    const before = await samsPart();
    const asked = { accountId, symbol: 'SYNSHARE', currency: 'EUR' };
    const preview = async () => (await call('/api/holdings/move/preview', { body: asked, cookie: admin })).json;

    // Owners changed after the preview: refused, nothing moves.
    const early = await preview();
    setOwners(accountId, { admin: 100 });
    const stale = await call('/api/holdings/move', {
      body: { ...asked, revision: early.revision, pot: { name: 'Synthetic pot' } },
      cookie: admin,
    });
    assert.equal(stale.status, 409);
    setOwners(accountId, { admin: 50, [id]: 50 });

    const moved = await call('/api/holdings/move', {
      body: { ...asked, revision: (await preview()).revision, pot: { name: 'Synthetic pot' } },
      cookie: admin,
    });
    assert.equal(moved.status, 200);
    const pot = store.allAccounts().accounts.find(a => a.id === moved.json.accountId);
    assert.deepEqual(pot.owners, { admin: 50, [id]: 50 });
    assert.equal(await samsPart(), before, 'Sam’s part is the same after the move');

    // A pot owned otherwise takes nothing: the fund's parts would change.
    const other = (await add('SYNOTHER', { pot: { name: 'Admin pot' } })).json.accountId;
    const second = (await add('SYNTHIRD')).json.accountId;
    setOwners(second, { admin: 50, [id]: 50 });
    assert.notEqual(other, second);
    const third = { accountId: second, symbol: 'SYNTHIRD', currency: 'EUR' };
    const look = (await call('/api/holdings/move/preview', { body: third, cookie: admin })).json;
    assert.deepEqual(
      look.pots.map(p => p.name),
      ['Synthetic pot'],
      'a pot owned otherwise is not offered',
    );
    const refused = await call('/api/holdings/move', {
      body: {
        ...third,
        revision: look.revision,
        pot: { id: store.sources.list().find(c => c.label === 'Admin pot').id },
      },
      cookie: admin,
    });
    assert.equal(refused.status, 400);
    assert.match(refused.json.error, /owned or matches sales/);
  }));

test('taking a person out is all or nothing: a failure part way leaves them in the household', () =>
  withStore(store => {
    store.cache.put('synthetic', { kept: true });
    const failing = () => {
      throw Error('disk full');
    };
    const parts = {
      store,
      auth: { people: { remove: () => store.cache.put('synthetic', { kept: false }) } },
      beneficiaries: { forget() {} },
      agreement: { forget: failing },
    };
    assert.throws(() => removePerson(parts, { id: 'p1' }), /disk full/);
    assert.deepEqual(store.cache.get('synthetic'), { kept: true });
  }));
