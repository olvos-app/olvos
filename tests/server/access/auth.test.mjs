// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Opt-in sign-in with an authenticator app: setup, codes, replay protection, recovery codes, reset.
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { base32, resetTwoFactor, totp } from '../../../server/access/auth.mjs';
import { loadConfig } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { client } from '../../lib/http.mjs';
import { withFolder, withStore } from '../../lib/store.mjs';

test('TOTP matches the RFC 6238 reference values', () => {
  const secret = base32(Buffer.from('12345678901234567890'));
  assert.equal(totp(secret, Math.floor(59 / 30)), '287082');
  assert.equal(totp(secret, Math.floor(1111111109 / 30)), '081804');
  assert.equal(totp(secret, Math.floor(2000000000 / 30)), '279037');
});

test('configuration: two-factor is opt-in and needs a password', () => {
  assert.equal(loadConfig({}).twoFactor, 'off');
  assert.throws(() => loadConfig({ OLVOS_2FA: 'totp' }), /needs OLVOS_PASSWORD/);
  assert.throws(() => loadConfig({ OLVOS_2FA: 'sms', OLVOS_PASSWORD: 'synthetic horse battery' }), /totp/);
  const local = loadConfig({ OLVOS_PASSWORD: 'synthetic horse battery', OLVOS_2FA: 'TOTP' });
  assert.equal(local.twoFactor, 'totp');
});

test('authenticator setup, sign-in with codes, no replays, recovery codes and reset', async () => {
  await withStore(async store => {
    const config = loadConfig({
      OLVOS_URL: 'https://olvos.example.com',
      OLVOS_PASSWORD: 'synthetic horse battery',
      OLVOS_2FA: 'totp',
    });
    const fx = createFX(store);
    const call = client(createHandler(store, null, createSources(store, { fx }), fx, config));
    const code = (secret, shift = 0) => totp(secret, Math.floor(Date.now() / 30_000) + shift);
    // First sign-in: the password alone gives no access; it leads to setup.
    let res = await call('/api/auth/login', { body: { password: 'synthetic horse battery' } });
    assert.deepEqual(res.json, { step: 'enroll' });
    let cookie = res.cookie.split(';')[0];
    assert.equal((await call('/api/workspace', { cookie })).status, 401, 'half signed in is not signed in');
    const setup = (await call('/api/auth/enroll', { body: {}, cookie })).json;
    assert.match(setup.uri, /^otpauth:\/\/totp\/Olvos\?secret=[A-Z2-7]{32}&issuer=Olvos/);
    assert.equal((await call('/api/auth/enroll/confirm', { body: { code: 'invalid-code' }, cookie })).status, 401);
    const used = code(setup.secret);
    res = await call('/api/auth/enroll/confirm', { body: { code: used }, cookie });
    assert.equal(res.json.recoveryCodes.length, 10);
    const recovery = res.json.recoveryCodes;
    cookie = res.cookie.split(';')[0];
    assert.equal((await call('/api/workspace', { cookie })).status, 200);
    assert.equal(
      JSON.stringify(store.backup.snapshot(true)).includes(setup.secret),
      false,
      'the secret is never in backups',
    );

    // Next sign-in: password, then a code. A code that was already used is refused.
    res = await call('/api/auth/login', { body: { password: 'synthetic horse battery' }, ip: '10.0.0.3' });
    assert.deepEqual(res.json, { step: 'code' });
    let pending = res.cookie.split(';')[0];
    assert.equal(
      (await call('/api/auth/verify', { body: { code: used }, cookie: pending, ip: '10.0.0.3' })).status,
      401,
      'replayed code',
    );
    res = await call('/api/auth/verify', { body: { code: code(setup.secret, 1) }, cookie: pending, ip: '10.0.0.3' });
    assert.equal(res.status, 200);
    const phone = res.cookie.split(';')[0];

    res = await call('/api/auth/login', { body: { password: 'synthetic horse battery' }, ip: '10.0.0.4' });
    pending = res.cookie.split(';')[0];
    assert.equal(
      (await call('/api/auth/verify', { body: { code: recovery[0].toUpperCase() }, cookie: pending, ip: '10.0.0.4' }))
        .status,
      200,
    );
    res = await call('/api/auth/login', { body: { password: 'synthetic horse battery' }, ip: '10.0.0.4' });
    pending = res.cookie.split(';')[0];
    assert.equal(
      (await call('/api/auth/verify', { body: { code: recovery[0] }, cookie: pending, ip: '10.0.0.4' })).status,
      401,
    );
    assert.equal((await call('/api/auth/status', { cookie: phone })).json.recoveryCodesLeft, 9);

    await call('/api/auth/logout-everywhere', { body: {}, cookie });
    assert.equal((await call('/api/workspace', { cookie: phone })).status, 401);

    // Lost phone: the host resets two-factor; the next sign-in sets it up again.
    resetTwoFactor(store);
    res = await call('/api/auth/login', { body: { password: 'synthetic horse battery' }, ip: '10.0.0.5' });
    assert.deepEqual(res.json, { step: 'enroll' });

    const activity = store.activity.list().reverse();
    assert.deepEqual(
      activity.map(e => [e.kind, e.step ?? (e.recoveryCode ? 'recovery' : null), e.from]),
      [
        ['sign-in-failed', 'code', '10.0.0.2'],
        ['two-factor-on', null, '10.0.0.2'],
        ['sign-in', null, '10.0.0.2'],
        ['sign-in-failed', 'code', '10.0.0.3'],
        ['sign-in', null, '10.0.0.3'],
        ['sign-in', 'recovery', '10.0.0.4'],
        ['sign-in-failed', 'code', '10.0.0.4'],
        ['sign-out-everywhere', null, '10.0.0.2'],
        ['two-factor-reset', null, 'command line'],
      ],
    );
    assert.equal(JSON.stringify(activity).includes(recovery[0]), false);
  });
});

test('a second sign-in with the password never sees or replaces the authenticator another one sets up', async () => {
  await withStore(async store => {
    const config = loadConfig({
      OLVOS_URL: 'https://olvos.example.com',
      OLVOS_PASSWORD: 'synthetic horse battery',
      OLVOS_2FA: 'totp',
    });
    const fx = createFX(store);
    const call = client(createHandler(store, null, createSources(store, { fx }), fx, config));
    const signIn = async ip =>
      (await call('/api/auth/login', { body: { password: 'synthetic horse battery' }, ip })).cookie.split(';')[0];
    const mine = await signIn('10.0.0.3');
    const theirs = await signIn('10.0.0.4');
    const enroll = cookie => call('/api/auth/enroll', { body: {}, cookie });
    const confirm = (cookie, secret) =>
      call('/api/auth/enroll/confirm', { body: { code: totp(secret, Math.floor(Date.now() / 30_000)) }, cookie });
    const seen = (await enroll(theirs)).json.secret;
    const { secret } = (await enroll(mine)).json;
    assert.notEqual(secret, seen);
    assert.equal((await enroll(mine)).json.secret, secret, 'the same one while this sign-in lasts');
    assert.equal((await confirm(mine, seen)).status, 401);
    assert.equal((await confirm(mine, secret)).status, 200);
    assert.equal((await enroll(theirs)).status, 401, 'set up already');
    assert.equal((await confirm(theirs, seen)).status, 400);
    assert.equal((await signIn('10.0.0.5')).length > 0, true);
    assert.deepEqual(
      (await call('/api/auth/login', { body: { password: 'synthetic horse battery' }, ip: '10.0.0.6' })).json,
      { step: 'code' },
    );
  });
});

test('a changed password or a removed identity ends the sessions it opened, and a restart alone ends none', async () => {
  await withStore(async store => {
    const start = env => {
      const fx = createFX(store);
      const config = loadConfig({ OLVOS_URL: 'https://olvos.example.com', ...env });
      return client(createHandler(store, null, createSources(store, { fx }), fx, config));
    };
    const old = { OLVOS_PASSWORD: 'synthetic horse battery' };
    const signed = await start(old)('/api/auth/login', { body: { password: old.OLVOS_PASSWORD } });
    const cookie = signed.cookie.split(';')[0];
    const reads = async env => (await start(env)('/api/workspace', { cookie })).status;
    assert.equal(await reads(old), 200, 'restarted with the same password');
    assert.equal(JSON.stringify(store.backup.snapshot(true)).includes('admin-sign-in'), false);
    assert.equal(await reads({ OLVOS_PASSWORD: 'another horse battery' }), 401);
    assert.equal(await reads(old), 401, 'and putting the old one back revives nothing');
  });
});

test('with the key of saved secrets deleted after a leak, the server starts, and earlier sign-ins have ended', () =>
  withFolder(async folder => {
    const env = { OLVOS_URL: 'https://olvos.example.com', OLVOS_PASSWORD: 'synthetic horse battery' };
    const during = async run => {
      const store = createStore(folder);
      try {
        const fx = createFX(store);
        return await run(client(createHandler(store, null, createSources(store, { fx }), fx, loadConfig(env))));
      } finally {
        store.close();
      }
    };
    const signIn = call => call('/api/auth/login', { body: { password: env.OLVOS_PASSWORD } });
    const cookie = (await during(signIn)).cookie.split(';')[0];
    rmSync(join(folder, 'source-key'));
    for (let times = 0; times < 2; times++) {
      await during(async call => assert.equal((await call('/api/workspace', { cookie })).status, 401));
    }
    assert.equal((await during(signIn)).status, 200);
  }));

test('knowing the password buys no extra tries at the code: signing in again doesn’t clear the wrong ones', async () => {
  await withStore(async store => {
    const password = 'synthetic horse battery';
    const config = loadConfig({ OLVOS_URL: 'https://olvos.example.com', OLVOS_PASSWORD: password, OLVOS_2FA: 'totp' });
    const fx = createFX(store);
    const call = client(createHandler(store, null, createSources(store, { fx }), fx, config));
    let res = await call('/api/auth/login', { body: { password } });
    let cookie = res.cookie.split(';')[0];
    const { secret } = (await call('/api/auth/enroll', { body: {}, cookie })).json;
    const code = totp(secret, Math.floor(Date.now() / 30_000));
    await call('/api/auth/enroll/confirm', { body: { code }, cookie });
    const ip = '10.0.0.9';
    const answers = [];
    for (let round = 0; round < 4; round++) {
      res = await call('/api/auth/login', { body: { password }, ip });
      answers.push(res.status);
      if (res.status !== 200) break;
      cookie = res.cookie.split(';')[0];
      for (let i = 0; i < 4; i++) {
        answers.push((await call('/api/auth/verify', { body: { code: 'invalid-code' }, cookie, ip })).status);
      }
    }
    assert.equal(answers.at(-1), 429, answers.join(' '));
  });
});

test('a bank is given the address of the person who asked, and a forwarded one only behind a trusted proxy', async () => {
  for (const [trust, given] of [
    ['false', '10.0.0.2'],
    ['true', '198.51.100.7'],
  ]) {
    await withStore(async store => {
      const config = loadConfig({
        OLVOS_URL: 'https://olvos.example.com',
        OLVOS_PASSWORD: 'synthetic horse battery',
        OLVOS_TRUST_PROXY: trust,
      });
      const fx = createFX(store);
      const seen = [];
      const sources = {
        ...createSources(store, { fx }),
        preview: async input => {
          seen.push(input.psu);
          return {};
        },
      };
      const call = client(createHandler(store, null, sources, fx, config));
      const signedIn = await call('/api/auth/login', { body: { password: 'synthetic horse battery' } });
      const answer = await call('/api/sources/preview', {
        body: { connectionId: 'synthetic' },
        cookie: signedIn.cookie.split(';')[0],
        // The first entry is whatever the caller wrote; the last is the proxy's own.
        headers: { 'x-forwarded-for': '203.0.113.9, 198.51.100.7', 'user-agent': 'Synthetic browser' },
      });
      assert.equal(answer.status, 200);
      assert.deepEqual(seen, [{ userAgent: 'Synthetic browser', acceptLanguage: null, ip: given }], trust);
    });
  }
});

test('on Fly.io one visitor’s wrong passwords never make another wait', async () => {
  await withStore(async store => {
    const config = loadConfig({
      FLY_APP_NAME: 'synthetic-olvos',
      OLVOS_URL: 'https://olvos.example.com',
      OLVOS_PASSWORD: 'synthetic horse battery',
    });
    const fx = createFX(store);
    const call = client(createHandler(store, null, createSources(store, { fx }), fx, config));
    const tryFrom = (address, password) =>
      call('/api/auth/login', {
        body: { password },
        // Fly's list ends with the app's own address, whoever is asking.
        headers: { 'fly-client-ip': address, 'x-forwarded-for': `${address}, 198.51.100.7` },
      });
    for (let tries = 0; tries < 5; tries++) await tryFrom('203.0.113.9', 'a wrong synthetic one');
    assert.equal((await tryFrom('203.0.113.9', 'synthetic horse battery')).status, 429);
    assert.equal((await tryFrom('203.0.113.10', 'synthetic horse battery')).status, 200);
  });
});
