// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Saved history in a household is its owner's: a member's own source, or a link written by hand, never opens another
// person's.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadConfig } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import * as kraken from '../../connectors/kraken.fixture.mjs';
import { emptyWorkspace, syntheticFetch } from '../../fixtures/providers.mjs';
import { client } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const ADMIN = 'synthetic horse battery';
const MEMBER = 'another synthetic phrase';
const SIGN_IN = {
  kraken: kraken.fields,
  etoro: { apiKey: 'synthetic-public-secret-123', userKey: 'synthetic-user-secret-456' },
};
const fetchImpl = (url, options) =>
  new URL(url).hostname === 'api.kraken.com' ? kraken.fetch(url, options) : syntheticFetch(url, options);

const household = fn =>
  withStore(async store => {
    const config = loadConfig({ OLVOS_URL: 'https://olvos.example.com', OLVOS_PASSWORD: ADMIN });
    const fx = createFX(store, { fetchImpl: syntheticFetch });
    const sources = createSources(store, { fx, fetchImpl });
    const ask = client(createHandler(store, null, sources, fx, config));
    store.save(emptyWorkspace());
    const session = async (path, body) => (await ask(path, { body })).cookie.split(';')[0];
    const admin = await session('/api/auth/login', { password: ADMIN });
    const { person, token } = (await ask('/api/household/add', { body: { name: 'Alex' }, cookie: admin })).json;
    const member = await session('/api/auth/invite/accept', { token, password: MEMBER });
    const post = (cookie, path, body) => ask(path, { cookie, body });
    const get = (cookie, path) => ask(path, { cookie });
    const connect = async (cookie, providerId) => {
      const body = { providerId, label: 'Broker', credentials: SIGN_IN[providerId] };
      return (await post(cookie, '/api/sources/connect', body)).json.id;
    };
    const preview = (cookie, connectionId) => post(cookie, '/api/sources/preview', { connectionId });
    const take = async (cookie, connectionId) => {
      const { id: previewId } = (await preview(cookie, connectionId)).json;
      const body = { connectionId, previewId, accountId: 'new', fx: '0.92', fxDate: '2026-10-28' };
      const applied = await post(cookie, '/api/sources/apply', body);
      assert.equal(applied.status, 200, applied.text);
    };
    await fn({ store, sources, get, post, admin, member, memberId: person.id, connect, preview, take });
  });
const names = (store, id) => store.sources.get(id).externalAccountIds;
/** What only the first person's history holds, to look for in what another is answered. */
const mark = (store, archiveId) =>
  store.history.put(archiveId, 'activity', {
    externalId: 'only-theirs',
    kind: 'Deposit',
    description: 'Synthetic deposit',
    amount: '4321.00',
    currency: 'USD',
    date: '2026-01-05',
    at: '2026-01-05T10:00:00.000Z',
  });

for (const gone of [false, true]) {
  test(`two people with the same exchange keep a history each${gone ? ', also after the first source is removed' : ''}`, () =>
    household(async ({ store, post, admin, member, connect, take }) => {
      const first = await connect(admin, 'kraken');
      await take(admin, first);
      const { archiveId } = store.sources.get(first);
      assert.deepEqual(names(store, first), ['kraken:main:USD'], 'the first keeps the name it always had');
      mark(store, archiveId);
      if (gone) await post(admin, '/api/sources/remove', { connectionId: first });
      const second = await connect(member, 'kraken');
      await take(member, second);
      assert.notEqual(store.sources.get(second).archiveId, archiveId);
      const details = await post(member, '/api/sources/details', { connectionId: second, refresh: true });
      assert.equal(details.status, 200, details.text);
      assert.doesNotMatch(details.text, /only-theirs|4321/);
      // Read again, it is still the same account.
      const before = names(store, second);
      store.sources.put({ ...store.sources.get(second), retryAfter: null });
      assert.equal((await post(member, '/api/sources/sync', { connectionId: second })).json.status, 'synced');
      assert.deepEqual(names(store, second), before);
    }));
}

test('the admin connects an exchange a member already has', () =>
  household(async ({ store, admin, member, connect, take }) => {
    const theirs = await connect(member, 'kraken');
    await take(member, theirs);
    const mine = await connect(admin, 'kraken');
    await take(admin, mine);
    assert.notEqual(store.sources.get(mine).archiveId, store.sources.get(theirs).archiveId);
    assert.equal(store.accounts().accounts.length, 2);
  }));

for (const state of ['connected', 'disconnected', 'removed']) {
  test(`an account the admin has ${state} isn’t read into by a member’s source`, () =>
    household(async ({ store, post, admin, member, connect, preview, take }) => {
      const first = await connect(admin, 'etoro');
      await take(admin, first);
      mark(store, store.sources.get(first).archiveId);
      if (state === 'disconnected') await post(admin, '/api/sources/disconnect', { connectionId: first });
      if (state === 'removed') await post(admin, '/api/sources/remove', { connectionId: first });
      const second = await connect(member, 'etoro');
      const details = await post(member, '/api/sources/details', { connectionId: second, refresh: true });
      const read = await preview(member, second);
      assert.equal(read.status, 400, read.text);
      assert.doesNotMatch(details.text + read.text, /only-theirs|4321/);
      assert.equal(store.sources.get(second).archiveId, undefined);
    }));
}

test('a joint account can be read by the member it is shared with', () =>
  household(async ({ store, post, admin, member, memberId, connect, preview, take }) => {
    const first = await connect(admin, 'etoro');
    await take(admin, first);
    store.save({
      ...store.get(),
      accounts: store.accounts().accounts.map(a => ({ ...a, owners: { admin: 50, [memberId]: 50 } })),
    });
    await post(admin, '/api/sources/disconnect', { connectionId: first });
    const read = await preview(member, await connect(member, 'etoro'));
    assert.equal(read.status, 200, read.text);
  }));

test('what a member removed can be connected again by them', () =>
  household(async ({ store, post, member, connect, take, preview }) => {
    const first = await connect(member, 'etoro');
    await take(member, first);
    const { archiveId } = store.sources.get(first);
    await post(member, '/api/sources/remove', { connectionId: first });
    const again = await connect(member, 'etoro');
    assert.equal((await preview(member, again)).status, 200);
    assert.equal(store.sources.get(again).archiveId, archiveId);
  }));

test('a source linked before histories had an owner is read anew before it answers', () =>
  household(async ({ store, post, admin, member, connect, take, preview }) => {
    const first = await connect(admin, 'kraken');
    await take(admin, first);
    const { archiveId, archiveIds, externalAccountIds } = store.sources.get(first);
    mark(store, archiveId);
    const second = await connect(member, 'kraken');
    store.sources.put({
      ...store.sources.get(second),
      archiveId,
      archiveIds,
      externalAccountIds,
      identityVerified: true,
      status: 'ready',
    });
    const details = () => post(member, '/api/sources/details', { connectionId: second, refresh: true });
    assert.equal((await details()).status, 409);
    await preview(member, second);
    const after = await details();
    assert.equal(after.status, 200, after.text);
    assert.doesNotMatch(after.text, /only-theirs|4321/);
  }));

test('a page can’t give an account a source, or change the one it has', () =>
  household(async ({ store, get, post, admin, member, memberId, connect, take }) => {
    const first = await connect(admin, 'kraken');
    await take(admin, first);
    mark(store, store.sources.get(first).archiveId);
    await post(admin, '/api/sources/remove', { connectionId: first });
    const source = {
      providerId: 'kraken',
      connectionId: 'made-up',
      externalAccountId: 'kraken:main:USD',
      asOf: '2026-10-28T10:00:00.000Z',
    };
    const account = {
      id: 'mine',
      name: 'Mine',
      institution: 'Synthetic bank',
      kind: 'Cash',
      amount: '10.00',
      currency: 'USD',
      fx: '0.92',
      fxDate: '2026-10-28',
      asOf: '2026-10-28',
    };
    const change = body => post(member, '/api/workspace/change', { demo: false, ...body });
    const added = await change({ add: [{ ...account, source }] });
    assert.equal(added.status, 200, added.text);
    const stored = () => store.accounts().accounts.find(a => a.id === 'mine');
    assert.equal(stored().source, undefined);
    assert.equal(stored().owners[memberId], 100);
    const shown = (await get(member, '/api/workspace')).json.accounts.find(a => a.id === 'mine');
    const changed = await change({ change: [{ was: shown, now: { ...shown, name: 'Renamed', source } }] });
    assert.equal(changed.status, 200, changed.text);
    assert.equal(stored().name, 'Renamed');
    assert.equal(stored().source, undefined);
    assert.doesNotMatch((await post(member, '/api/lots', { accountId: 'mine' })).text, /only-theirs|4321/);
  }));

test('a member can’t take over or delete a joint account by calling it an overdraft of their own', () =>
  household(async ({ store, get, post, member, memberId }) => {
    const cash = (id, owners) => ({
      id,
      name: id,
      institution: 'Synthetic bank',
      kind: 'Cash',
      amount: '10.00',
      currency: 'EUR',
      fx: '1',
      fxDate: '2026-10-28',
      asOf: '2026-10-28',
      owners,
    });
    const owners = { admin: 90, [memberId]: 10 };
    store.save({ ...store.get(), accounts: [cash('joint', owners), cash('own', { [memberId]: 100 })] });
    const ask = async path => (await get(member, path)).json;
    const seen = async id => (await ask('/api/workspace')).accounts.find(a => a.id === id);
    const was = await seen('joint');
    const overdraft = { ...was, kind: 'Debt', type: 'overdraft', overdraftOf: 'own' };
    const change = [{ was, now: overdraft }];
    const joint = () => store.accounts().accounts.find(a => a.id === 'joint');
    const remove = [await seen('own')];
    const { rows } = await ask('/api/workspace/rows');
    await post(member, '/api/workspace/change', { demo: false, change, remove, rows });
    assert.deepEqual(joint()?.owners, owners, 'still there, and still theirs');
    await post(member, '/api/workspace/change', {
      demo: false,
      change: [{ was: await seen('joint'), now: { ...(await seen('joint')), ...overdraft } }],
    });
    assert.deepEqual(joint()?.owners, owners);
  }));

for (const providerId of ['kraken', 'etoro']) {
  test(`a source goes on filling its ${providerId} account after that was given to someone else`, () =>
    household(async ({ store, post, admin, memberId, connect, take }) => {
      const id = await connect(admin, providerId);
      await take(admin, id);
      const before = names(store, id);
      const accounts = store.accounts().accounts.map(a => ({ ...a, owners: { [memberId]: 100 } }));
      store.save({ ...store.get(), accounts });
      store.sources.put({ ...store.sources.get(id), retryAfter: null });
      assert.equal((await post(admin, '/api/sources/sync', { connectionId: id })).json.status, 'synced');
      assert.deepEqual(names(store, id), before);
      assert.equal(store.allAccounts().accounts.length, accounts.length);
    }));
}

test('a member’s source goes on filling an account given to someone else', () =>
  household(async ({ store, sources, member, connect, take }) => {
    const id = await connect(member, 'etoro');
    await take(member, id);
    const accounts = store.allAccounts().accounts.map(a => ({ ...a, owners: { admin: 100 } }));
    store.save({ ...store.get(), accounts });
    store.sources.put({ ...store.sources.get(id), retryAfter: null });
    // The server's own sync, as it runs every day.
    assert.equal((await sources.sync({ connectionId: id })).status, 'synced');
  }));

test('the admin’s history never becomes a member’s because both read the account', () =>
  household(async ({ store, post, admin, member, memberId, connect, preview, take }) => {
    const first = await connect(admin, 'etoro');
    await take(admin, first);
    const { archiveId } = store.sources.get(first);
    const share = owners =>
      store.save({ ...store.get(), accounts: store.allAccounts().accounts.map(a => ({ ...a, owners })) });
    share({ admin: 50, [memberId]: 50 });
    await post(admin, '/api/sources/disconnect', { connectionId: first });
    const second = await connect(member, 'etoro');
    assert.equal((await preview(member, second)).status, 200);
    await post(member, '/api/sources/remove', { connectionId: second });
    assert.equal(store.history.get(archiveId).person, undefined);
    await post(admin, '/api/sources/remove', { connectionId: first });
    share({ admin: 100 });
    assert.equal(store.history.get(archiveId).person, 'admin');
    assert.equal((await preview(member, await connect(member, 'etoro'))).status, 400);
  }));
