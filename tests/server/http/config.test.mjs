// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings from the environment: local by default, a password for anything reachable, and sign-in limits.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { hostAllowed, loadConfig, platformUrl } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { client } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

test('configuration: local by default; reachable addresses require a password', () => {
  const local = loadConfig({});
  assert.equal(local.appUrl, 'http://127.0.0.1:5173');
  assert.equal(local.bind, '127.0.0.1');
  assert.ok(
    hostAllowed(local, 'localhost:5173') && hostAllowed(local, '127.0.0.1') && !hostAllowed(local, 'nas.local:5173'),
  );
  assert.throws(() => loadConfig({ OLVOS_URL: 'http://nas.local:5173' }), /set OLVOS_PASSWORD/);
  assert.throws(() => loadConfig({ OLVOS_URL: 'http://nas.local:5173', OLVOS_PASSWORD: 'short' }), /at least 12/);
  assert.throws(() => loadConfig({ OLVOS_URL: 'https://olvos.example.com/app' }), /no path/);
  const shared = loadConfig({
    OLVOS_URL: 'https://olvos.example.com',
    OLVOS_PASSWORD: 'synthetic horse battery',
    HOST: '0.0.0.0',
    PORT: '8080',
  });
  assert.equal(shared.appUrl, 'https://olvos.example.com');
  assert.ok(
    hostAllowed(shared, 'olvos.example.com') &&
      hostAllowed(shared, 'OLVOS.example.com:443') &&
      !hostAllowed(shared, 'evil.example'),
  );
});

test('sign-in, lockout, health check and return address follow the configuration', async () => {
  await withStore(async store => {
    const config = loadConfig({ OLVOS_URL: 'https://olvos.example.com', OLVOS_PASSWORD: 'synthetic horse battery' });
    const fx = createFX(store);
    const call = client(createHandler(store, null, createSources(store, { fx }), fx, config));
    assert.equal((await call('/healthz')).status, 200, 'health check needs no password');
    assert.equal(
      (await call('/healthz', { host: '10.0.0.5:5173' })).status,
      200,
      'platform health checks use internal addresses',
    );
    assert.equal((await call('/api/workspace')).status, 401);
    assert.deepEqual((await call('/api/auth/status')).json, {
      enabled: true,
      apiLevel: 2,
      twoFactor: false,
      password: true,
      oidc: null,
      signedIn: false,
      step: 'password',
    });
    assert.equal((await call('/api/auth/login', { body: { password: 'synthetic wrong guess' } })).status, 401);
    const login = await call('/api/auth/login', { body: { password: 'synthetic horse battery' } });
    assert.equal(login.status, 200);
    assert.match(login.cookie, /HttpOnly; SameSite=Lax; Max-Age=2592000; Secure/);
    const cookie = login.cookie.split(';')[0];
    assert.equal((await call('/api/workspace', { cookie })).status, 200);
    assert.equal(
      (await call('/api/workspace', { host: 'other.example', cookie })).status,
      403,
      'unknown hostnames are refused',
    );
    for (let i = 0; i < 5; i++) await call('/api/auth/login', { body: { password: 'guess' }, ip: '10.0.0.9' });
    assert.equal(
      (await call('/api/auth/login', { body: { password: 'synthetic horse battery' }, ip: '10.0.0.9' })).status,
      429,
      'locked out after repeated failures',
    );
    assert.equal(
      (await call('/api/auth/login', { body: { password: 'synthetic horse battery' } })).status,
      200,
      'other clients are unaffected',
    );
    // An IPv6 address counts with its /64: the next address in it waits too.
    for (let i = 0; i < 5; i++) {
      await call('/api/auth/login', { body: { password: 'guess' }, ip: `2001:db8:5:6::${i + 1}` });
    }
    assert.equal((await call('/api/auth/login', { body: { password: 'guess' }, ip: '2001:db8:5:6::99' })).status, 429);
    // Written short, 2001:db8::1 and 2001:db8::2 are still one /64.
    for (let i = 0; i < 5; i++) {
      await call('/api/auth/login', { body: { password: 'guess' }, ip: `2001:db8::${i + 1}` });
    }
    assert.equal((await call('/api/auth/login', { body: { password: 'guess' }, ip: '2001:db8::99' })).status, 429);
    // A flood of wrong tries from everywhere pauses every stranger, but a browser that signed in here before still gets
    // to try: a flood can't keep the household out.
    const device = login.cookies.find(c => c.startsWith('olvos_device=')).split(';')[0];
    for (let i = 0; i < 5; i++) await call('/api/auth/login', { body: { password: 'guess' }, ip: '203.0.113.20' });
    for (let i = 0; i < 30; i++) {
      await call('/api/auth/login', { body: { password: 'guess' }, ip: `198.51.100.${i + 1}` });
    }
    assert.equal(
      (await call('/api/auth/login', { body: { password: 'synthetic horse battery' }, ip: '203.0.113.7' })).status,
      429,
      'a stranger waits',
    );
    assert.equal(
      (
        await call('/api/auth/login', {
          body: { password: 'synthetic horse battery' },
          ip: '203.0.113.7',
          cookie: device,
        })
      ).status,
      200,
      'a known browser is let through',
    );
    // A known browser keeps to its address's own limit: signing in again and again makes no free guesses.
    assert.equal(
      (
        await call('/api/auth/login', {
          body: { password: 'synthetic horse battery' },
          ip: '203.0.113.20',
          cookie: device,
        })
      ).status,
      429,
      'a locked address waits, known browser or not',
    );
    // Five wrong tries from a known browser and it is a stranger again.
    for (let i = 0; i < 5; i++) {
      await call('/api/auth/login', { body: { password: 'guess' }, ip: '203.0.113.8', cookie: device });
    }
    assert.equal(
      (
        await call('/api/auth/login', {
          body: { password: 'synthetic horse battery' },
          ip: '203.0.113.8',
          cookie: device,
        })
      ).status,
      429,
    );
    await call('/api/auth/logout', { body: {}, cookie });
    assert.equal((await call('/api/workspace', { cookie })).status, 401, 'signed out');
    const back = await call('/api/sources/callback?state=unknown&code=x');
    assert.equal(back.status, 400, 'the bank return path needs no session but checks its own state');
    assert.ok(!JSON.stringify(store.backup.snapshot(true)).includes('session:'), 'sessions are never in backups');
  });
});

test('hosting platforms provide the public address, so only a password is needed', async () => {
  assert.equal(
    platformUrl({ RENDER_EXTERNAL_URL: 'https://olvos-abc.onrender.com' }),
    'https://olvos-abc.onrender.com',
  );
  assert.equal(platformUrl({ RAILWAY_PUBLIC_DOMAIN: 'olvos.up.railway.app' }), 'https://olvos.up.railway.app');
  assert.equal(platformUrl({ FLY_APP_NAME: 'my-olvos' }), 'https://my-olvos.fly.dev');
  assert.throws(() => loadConfig({ FLY_APP_NAME: 'my-olvos' }), /OLVOS_PASSWORD/);
  const config = loadConfig({ FLY_APP_NAME: 'my-olvos', OLVOS_PASSWORD: 'synthetic horse battery' });
  assert.equal(config.appUrl, 'https://my-olvos.fly.dev');
  assert.equal(
    loadConfig({
      FLY_APP_NAME: 'my-olvos',
      OLVOS_URL: 'https://money.example.com',
      OLVOS_PASSWORD: 'synthetic horse battery',
    }).appUrl,
    'https://money.example.com',
  );
});

test('only the newest five browsers of a person skip the pause after a flood', async () => {
  await withStore(async store => {
    const config = loadConfig({ OLVOS_URL: 'https://olvos.example.com', OLVOS_PASSWORD: 'synthetic horse battery' });
    const fx = createFX(store);
    const call = client(createHandler(store, null, createSources(store, { fx }), fx, config));
    const devices = [];
    for (let i = 0; i < 6; i++) {
      const res = await call('/api/auth/login', {
        body: { password: 'synthetic horse battery' },
        ip: `192.0.2.${i + 1}`,
      });
      devices.push(res.cookies.find(c => c.startsWith('olvos_device=')).split(';')[0]);
    }
    for (let i = 0; i < 30; i++) {
      await call('/api/auth/login', { body: { password: 'guess' }, ip: `198.51.100.${i + 1}` });
    }
    const signIn = cookie =>
      call('/api/auth/login', { body: { password: 'synthetic horse battery' }, ip: '203.0.113.50', cookie });
    assert.equal((await signIn(devices[0])).status, 429, 'the oldest is a stranger again');
    assert.equal((await signIn(devices[5])).status, 200, 'the newest is let through');
  });
});

test('the password from the guide’s examples is refused', () => {
  assert.throws(
    () => loadConfig({ OLVOS_PASSWORD: ['a', 'long', 'unique', 'passphrase'].join('-') }),
    /still the example/,
  );
});
