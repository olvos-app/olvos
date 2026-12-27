// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The public return address serves a bank's sign-in answer and nothing else.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createHandler } from '../../../server/http/handler.mjs';
import { fields } from '../../connectors/enablebanking.fixture.mjs';
import { client } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

// Through a public tunnel (ngrok), only the bank's sign-in return path may answer; the API stays local.
test('public return address: only the callback is reachable from the configured public host', async () => {
  await withStore(async store => {
    const handler = createHandler(store);
    const call = (method, path, host, body) => client(handler)(path, { method, host, body, ip: '127.0.0.1' });
    const tunnel = 'me.ngrok-free.app';
    assert.equal(
      (await call('GET', '/api/sources/callback?state=x', tunnel)).status,
      403,
      'unknown public hosts are refused',
    );
    assert.equal(
      (await call('POST', '/api/settings', '127.0.0.1:5173', { redirectUrl: 'http://me.ngrok-free.app/cb' })).status,
      400,
      'https only',
    );
    assert.equal(
      (await call('POST', '/api/settings', '127.0.0.1:5173', { redirectUrl: `https://${tunnel}/api/sources/callback` }))
        .status,
      200,
    );
    const sources = (await call('GET', '/api/sources', '127.0.0.1:5173')).json;
    assert.equal(sources.redirectUrl, `https://${tunnel}/api/sources/callback`);
    assert.equal(sources.localRedirectUrl, 'http://127.0.0.1:5173/api/sources/callback');
    const back = await call('GET', '/api/sources/callback?state=unknown&code=x', tunnel);
    assert.equal(back.status, 400, 'reachable, but an unknown sign-in is rejected');
    for (const path of ['/api/workspace', '/api/sources', '/api/settings']) {
      assert.equal((await call('GET', path, tunnel)).status, 403, `${path} stays local-only`);
    }
    assert.equal((await call('POST', '/api/settings', tunnel, { redirectUrl: '' })).status, 403);
    for (const path of ['/', '/index.html', '/src/main.tsx']) {
      assert.equal((await call('GET', path, tunnel)).status, 403, `${path} is not served publicly`);
    }
  });
});

test('a bank sign-in that failed says only that in the address, and why on the connection', async () => {
  await withStore(async store => {
    const handler = createHandler(store);
    const { json: connection } = await client(handler)('/api/sources/connect', {
      method: 'POST',
      host: '127.0.0.1:5173',
      ip: '127.0.0.1',
      body: { providerId: 'enablebanking', label: 'Example Bank', credentials: fields },
    });
    store.sources.put({
      ...store.sources.get(connection.id),
      status: 'authorizing',
      pendingAuth: { state: 'synthetic-state', pending: null, startedAt: new Date().toISOString() },
    });
    const back = await client(handler)('/api/sources/callback?state=synthetic-state&error=access_denied', {
      method: 'GET',
      host: '127.0.0.1:5173',
      ip: '127.0.0.1',
    });
    assert.equal(back.status, 302);
    const { hash } = new URL(back.headers.location);
    assert.equal(hash, `#/sources?error=sign-in&connection=${connection.id}`);
    assert.match(store.sources.get(connection.id).lastError, /did not grant access/);
  });
});
