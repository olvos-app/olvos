// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A page still open for the person signed in before: what it asks for them is refused, read or write, once someone else
// is signed in.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadConfig } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { client } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const ADMIN = 'synthetic horse battery';
const MEMBER = 'another synthetic phrase';
const cookieOf = res => res.cookie.split(';')[0];

test('a request meant for someone else is refused before anything is read or written', async () => {
  await withStore(async store => {
    const config = loadConfig({ OLVOS_URL: 'https://olvos.example.com', OLVOS_PASSWORD: ADMIN });
    const call = client(createHandler(store, null, undefined, undefined, config));
    const admin = cookieOf(await call('/api/auth/login', { body: { password: ADMIN } }));
    const { token, person } = (await call('/api/household/add', { body: { name: 'Sam' }, cookie: admin })).json;
    const sam = cookieOf(await call('/api/auth/invite/accept', { body: { token, password: MEMBER } }));
    const as = (cookie, id, path, body) =>
      call(path, { cookie, body, headers: id === undefined ? {} : { 'x-olvos-person': id } });
    const before = JSON.stringify(store.backup.snapshot());
    for (const [path, body] of [
      ['/api/workspace'],
      ['/api/cashflow', { currency: 'EUR' }],
      ['/api/preferences', { values: { 'olvos-theme': 'dark' } }],
      ['/api/markets/live'],
    ]) {
      const res = await as(sam, 'admin', path, body);
      assert.deepEqual([res.status, res.json.data], [409, { reason: 'person' }], path);
      assert.deepEqual(Object.keys(res.json).sort(), ['data', 'error'], 'and says nothing else');
      assert.equal((await as(admin, person.id, path, body)).status, 409, path);
    }
    assert.equal(JSON.stringify(store.backup.snapshot()), before);
    for (const [cookie, id] of [
      [admin, 'admin'],
      [sam, person.id],
      [sam, undefined],
    ]) {
      assert.equal((await as(cookie, id, '/api/workspace')).status, 200);
    }
    // Its sessions, codes, invites and signing out are the same person's too; signing in and its steps need no session.
    for (const [path, body] of [
      ['/api/auth/sessions'],
      ['/api/auth/sessions/revoke', { id: 'x' }],
      ['/api/auth/recovery-codes', {}],
      ['/api/auth/invite', { token: 'x' }],
      ['/api/auth/logout-everywhere', {}],
      ['/api/auth/logout', {}],
    ]) {
      const res = await as(sam, 'admin', path, body);
      assert.deepEqual([res.status, res.json.data], [409, { reason: 'person' }], path);
    }
    assert.equal(JSON.stringify(store.backup.snapshot()), before);
    assert.equal((await as(sam, person.id, '/api/workspace')).status, 200, 'and Sam is still signed in');
    assert.equal((await as(sam, person.id, '/api/auth/sessions')).status, 200);
    assert.equal((await as(undefined, 'admin', '/api/auth/status')).status, 200);
    assert.notEqual(
      (await as(undefined, 'admin', '/api/auth/login', { password: 'wrong one' })).json.data?.reason,
      'person',
    );
    assert.equal((await as(sam, 'admin', '/api/auth/status')).json.person.id, person.id);
    // Not signed in is said first, so the page shows its sign-in screen.
    assert.equal((await as(undefined, 'admin', '/api/workspace')).status, 401);
  });
});

test('with sign-in off there is nobody to tell apart', async () => {
  await withStore(async store => {
    const call = client(createHandler(store));
    const res = await call('/api/workspace', { host: '127.0.0.1:5173', headers: { 'x-olvos-person': 'sam' } });
    assert.equal(res.status, 200);
  });
});
