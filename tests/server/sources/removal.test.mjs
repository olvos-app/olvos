// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Removing a source in a household: what stays keeps its history and becomes a manual account, whoever removes it.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadConfig } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { emptyWorkspace, syntheticFetch } from '../../fixtures/providers.mjs';
import { client } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const ADMIN = 'synthetic horse battery';
const MEMBER = 'another synthetic phrase';
const credentials = { apiKey: 'synthetic-public-secret-123', userKey: 'synthetic-user-secret-456' };

const household = fn =>
  withStore(async store => {
    const config = loadConfig({ OLVOS_URL: 'https://olvos.example.com', OLVOS_PASSWORD: ADMIN });
    const fx = createFX(store, { fetchImpl: syntheticFetch });
    const sources = createSources(store, { fx, fetchImpl: syntheticFetch });
    const ask = client(createHandler(store, null, sources, fx, config));
    store.save(emptyWorkspace());
    const session = async (path, options) => (await ask(path, options)).cookie.split(';')[0];
    const admin = await session('/api/auth/login', { body: { password: ADMIN } });
    const { person, token } = (await ask('/api/household/add', { body: { name: 'Alex' }, cookie: admin })).json;
    const member = await session('/api/auth/invite/accept', { body: { token, password: MEMBER } });
    /** Connects the synthetic broker as this person, up to its preview, and takes its account in when asked. */
    const connect = async (cookie, take = true) => {
      const { id } = (
        await ask('/api/sources/connect', { cookie, body: { providerId: 'etoro', label: 'Broker', credentials } })
      ).json;
      const preview = (await ask('/api/sources/preview', { cookie, body: { connectionId: id } })).json;
      const body = { connectionId: id, previewId: preview.id, accountId: 'new', fx: '0.92', fxDate: '2026-10-28' };
      const applied = await ask('/api/sources/apply', { cookie, body });
      assert.equal(applied.status === 200, take, applied.text);
      return id;
    };
    const own = owners =>
      store.save({
        ...store.accounts(),
        transactions: store.transactions.all(),
        accounts: store.accounts().accounts.map(a => ({ ...a, owners })),
      });
    const archives = id => {
      const c = store.sources.get(id);
      return [...new Set([c.archiveId, ...Object.values(c.archiveIds ?? {})].filter(Boolean))];
    };
    const remove = async (cookie, connectionId, deleteAccounts, headers = {}) => {
      const accounts = (await ask('/api/workspace', { cookie, headers })).json.accounts.map(a => a.id);
      const done = await ask('/api/sources/remove', {
        cookie,
        headers,
        body: { connectionId, deleteAccounts, accounts },
      });
      assert.equal(done.status, 200, done.text);
      assert.equal(typeof done.json.workspace.transactionCount, 'number');
      return done.json;
    };
    await fn({ store, ask, admin, member, memberId: person.id, connect, own, archives, remove });
  });

test('a member removing a source that reads the admin’s account leaves the admin’s history', () =>
  household(async ({ store, admin, member, connect, archives, remove }) => {
    const first = await connect(admin);
    const kept = archives(first);
    // As a member's source could be linked before a history had an owner.
    const again = await connect(member, false);
    const { archiveId, archiveIds, externalAccountIds } = store.sources.get(first);
    store.sources.put({ ...store.sources.get(again), archiveId, archiveIds, externalAccountIds });
    await remove(member, again, true);
    assert.ok(kept.every(id => store.history.get(id)));
    assert.equal(store.sources.list().length, 1);
  }));

for (const [whose, owners, headers, by] of [
  ['the admin’s', () => ({ admin: 100 }), {}, 'member'],
  ['joint', id => ({ admin: 50, [id]: 50 }), {}, 'member'],
  ['a member’s', id => ({ [id]: 100 }), { 'x-olvos-view': 'me' }, 'admin'],
]) {
  for (const deleting of [true, false]) {
    test(`an account that is ${whose} stays when the ${by} removes its source${deleting ? ' with its accounts' : ''}`, () =>
      household(async ({ store, ask, admin, member, memberId, connect, own, archives, remove }) => {
        const cookie = by === 'member' ? member : admin;
        const id = await connect(cookie);
        const kept = archives(id);
        own(owners(memberId));
        const shown = (await ask('/api/workspace', { cookie, headers })).json.accounts.length;
        assert.equal((await remove(cookie, id, deleting, headers)).kept, shown);
        const [account] = store.accounts().accounts;
        assert.equal(account.source, undefined, 'a manual account now');
        assert.deepEqual(account.owners, owners(memberId));
        assert.ok(kept.every(archive => store.history.get(archive)));
      }));
  }
}

test('what is wholly a member’s goes with its source, and so does its history', () =>
  household(async ({ store, member, connect, archives, remove }) => {
    const id = await connect(member);
    const gone = archives(id);
    assert.equal((await remove(member, id, true)).kept, 0);
    assert.deepEqual(store.accounts().accounts, []);
    assert.ok(gone.every(archive => !store.history.get(archive)));
  }));
