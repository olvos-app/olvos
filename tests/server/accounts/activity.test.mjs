// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The activity record: what happened to this server, from where, without amounts, passwords or credentials.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { loadConfig } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { client } from '../../lib/http.mjs';

const PASSWORD = 'synthetic horse battery';

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-activity-'));
  const store = createStore(dir);
  store.save({ version: 1, demo: false, accounts: [], transactions: [] }); // real sources need a non-sample workspace
  const config = loadConfig({ OLVOS_URL: 'https://olvos.example.com', OLVOS_PASSWORD: PASSWORD });
  const fx = createFX(store, { fetchImpl: async () => new Response('', { status: 503 }) });
  const call = client(createHandler(store, null, createSources(store, { fx }), fx, config));
  return { dir, store, call, close: () => (store.close(), rm(dir, { recursive: true, force: true })) };
}

test('sign-ins, exports and source changes are recorded with their address, newest first', async () => {
  const { store, call, close } = await setup();
  try {
    assert.equal((await call('/api/auth/login', { body: { password: 'wrong' }, ip: '10.0.0.9' })).status, 401);
    const res = await call('/api/auth/login', { body: { password: PASSWORD }, ip: '10.0.0.3' });
    const cookie = res.cookie.split(';')[0];
    const as = { cookie, ip: '10.0.0.3' };

    const added = await call('/api/sources/connect', {
      body: { providerId: 'manual', label: 'Example holdings', currency: 'EUR' },
      ...as,
    });
    assert.equal(added.status, 200, JSON.stringify(added.json));
    const connectionId = added.json.connection?.id ?? added.json.id;
    assert.ok(connectionId, 'the new source has an id');
    await call('/api/export/all', { body: {}, ...as });
    await call('/api/export/transactions', { body: {}, ...as });
    await call('/api/backups/export', {
      body: { password: 'a synthetic backup password', includeCredentials: false },
      ...as,
    });
    await call('/api/sources/remove', { body: { connectionId }, ...as });
    assert.notEqual((await call('/api/erase', { body: { confirm: 'no' }, ...as })).status, 200);

    const { entries } = (await call('/api/activity', as)).json;
    assert.deepEqual(
      entries.map(e => e.kind),
      ['source-removed', 'exported', 'exported', 'exported', 'source-added', 'sign-in', 'sign-in-failed'],
    );
    assert.deepEqual(entries.at(-1), {
      at: entries.at(-1).at,
      kind: 'sign-in-failed',
      from: '10.0.0.9',
      step: 'password',
    });
    assert.equal(entries.at(-2).from, '10.0.0.3');
    // The removed source is still named, read before it went.
    assert.deepEqual(
      { source: entries[0].source, provider: entries[0].provider },
      { source: 'Example holdings', provider: 'manual' },
    );
    assert.deepEqual(
      entries.slice(1, 4).map(e => [e.what, e.credentials]),
      [
        ['backup', false],
        ['transactions', undefined],
        ['everything', undefined],
      ],
    );
    const text = JSON.stringify(entries);
    for (const secret of [PASSWORD, 'wrong', 'a synthetic backup password']) assert.equal(text.includes(secret), false);

    // Not part of backups, so a restore can't rewrite it.
    assert.equal(JSON.stringify(store.backup.snapshot(true)).includes('sign-in'), false);

    assert.equal((await call('/api/activity', { ip: '10.0.0.9' })).status, 401);
  } finally {
    await close();
  }
});

test('erasing everything clears the record, leaving only the erase', async () => {
  const { store, call, close } = await setup();
  try {
    const cookie = (await call('/api/auth/login', { body: { password: PASSWORD } })).cookie.split(';')[0];
    await call('/api/export/all', { body: {}, cookie });
    assert.equal((await call('/api/erase', { body: { confirm: 'ERASE' }, cookie })).status, 200);
    assert.deepEqual(
      store.activity.list().map(e => e.kind),
      ['erased'],
    );
  } finally {
    await close();
  }
});

test('the record keeps the newest thousand entries', async () => {
  const { store, close } = await setup();
  try {
    for (let i = 0; i < 1005; i++) store.activity.record('exported', { what: `n${i}` });
    const all = store.activity.list(5000);
    assert.equal(all.length, 1000);
    assert.equal(all[0].what, 'n1004');
    assert.equal(all.at(-1).what, 'n5');
  } finally {
    await close();
  }
});
