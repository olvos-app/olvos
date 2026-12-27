// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Signing in from the phone app: its screens load from the app, so the session is a token it sends itself, never a
// cookie. Also the list of where a person is signed in, with a way to sign a lost device out. Synthetic data only.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createAuth, totp } from '../../../server/access/auth.mjs';
import { loadConfig } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { client } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const PASSWORD = 'synthetic horse battery';
const IOS = 'capacitor://localhost';
const ANDROID = 'https://localhost';

async function server(env = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-app-'));
  const store = createStore(dir);
  const config = loadConfig({ OLVOS_URL: 'https://olvos.example.com', OLVOS_PASSWORD: PASSWORD, ...env });
  const fx = createFX(store);
  const call = client(createHandler(store, null, createSources(store, { fx }), fx, config));
  const close = () => {
    store.close();
    return rm(dir, { recursive: true, force: true });
  };
  return { store, call, close };
}
const from = (origin, token) => ({ headers: { origin, ...(token ? { authorization: `Bearer ${token}` } : {}) } });

test('the app signs in with a token of its own, and a cookie is never part of it', async () => {
  const { store, call, close } = await server();
  try {
    for (const origin of [IOS, ANDROID]) {
      const status = await call('/api/auth/status', from(origin));
      assert.equal(status.status, 200);
      assert.deepEqual([status.json.signedIn, status.json.apiLevel], [false, 2]);
      assert.equal((await call('/api/workspace', from(origin))).status, 401);

      const wrong = await call('/api/auth/login', { body: { password: 'not it' }, ...from(origin) });
      assert.equal(wrong.status, 401);
      const res = await call('/api/auth/login', {
        body: { password: PASSWORD, device: 'Sample phone' },
        ...from(origin),
      });
      assert.equal(res.status, 200);
      assert.match(res.json.token, /^olvos_app_[A-Za-z0-9_-]{43}$/);
      assert.equal(res.cookie, undefined, 'no cookie for the app');
      const token = res.json.token;
      assert.equal(
        JSON.stringify(store.backup.snapshot(true)).includes(token.slice(10)),
        false,
        'the token is never in backups',
      );

      assert.equal((await call('/api/workspace', from(origin, token))).status, 200);
      assert.equal((await call('/api/auth/status', from(origin, token))).json.signedIn, true);
      assert.equal((await call('/api/workspace', { headers: { authorization: `Bearer ${token}` } })).status, 401);
      assert.equal((await call('/api/workspace', { cookie: `olvos_session=${token.slice(10)}` })).status, 401);
      assert.equal((await call('/api/workspace', from('https://olvos.example.com', token))).status, 401);
      assert.equal((await call('/api/workspace', from('https://elsewhere.example', token))).status, 403);

      assert.equal((await call('/api/auth/logout', { body: {}, ...from(origin, token) })).status, 200);
      assert.equal((await call('/api/workspace', from(origin, token))).status, 401);
    }
  } finally {
    await close();
  }
});

test('a browser session is no use from the app’s address, and the app is only let in where people sign in', async () => {
  const { call, close } = await server();
  try {
    const web = await call('/api/auth/login', { body: { password: PASSWORD } });
    assert.equal(web.json.token, undefined, 'a browser gets its cookie and no token');
    const cookie = web.cookie.split(';')[0];
    assert.equal((await call('/api/workspace', { cookie })).status, 200);
    assert.equal((await call('/api/workspace', { cookie, headers: { origin: IOS } })).status, 401);
    assert.equal((await call('/api/workspace', from(IOS, `olvos_app_${cookie.split('=')[1]}`))).status, 401);
  } finally {
    await close();
  }
  const open = await server({ OLVOS_PASSWORD: '', OLVOS_URL: 'http://localhost:5173' });
  try {
    assert.equal((await open.call('/api/workspace', { host: 'localhost:5173' })).status, 200);
    assert.equal((await open.call('/api/workspace', { host: 'localhost:5173', headers: { origin: IOS } })).status, 403);
    for (const origin of [IOS, ANDROID]) {
      const status = await open.call('/api/auth/status', { host: 'localhost:5173', headers: { origin } });
      assert.equal(status.status, 200);
      assert.deepEqual(status.json, { enabled: false, apiLevel: 2 }, 'never "signed in"');
      assert.equal(status.headers['access-control-allow-origin'], origin);
      const asked = await open.call('/api/auth/status', {
        host: 'localhost:5173',
        method: 'OPTIONS',
        headers: { origin },
      });
      assert.equal(asked.status, 204);
      assert.equal(
        (await open.call('/api/auth/login', { host: 'localhost:5173', body: { password: 'x' }, headers: { origin } }))
          .status,
        403,
      );
      assert.equal(
        (await open.call('/api/auth/sessions', { host: 'localhost:5173', headers: { origin } })).status,
        403,
      );
    }
    assert.equal(
      (
        await open.call('/api/auth/status', {
          host: 'localhost:5173',
          headers: { origin: 'https://elsewhere.example' },
        })
      ).status,
      403,
    );
  } finally {
    await open.close();
  }
});

test('the app’s requests are answered by name, and asked about first', async () => {
  const { call, close } = await server();
  try {
    const answered = await call('/api/auth/status', from(IOS));
    assert.equal(answered.headers['access-control-allow-origin'], IOS);
    assert.equal(
      (await call('/api/auth/status')).headers['access-control-allow-origin'],
      undefined,
      'not for the browser',
    );
    const asked = await call('/api/workspace', {
      method: 'OPTIONS',
      headers: { origin: IOS, 'access-control-request-method': 'POST' },
    });
    assert.equal(asked.status, 204);
    assert.equal(asked.headers['access-control-allow-origin'], IOS);
    assert.match(asked.headers['access-control-allow-headers'], /Authorization/);
    assert.equal(asked.headers['access-control-allow-credentials'], undefined, 'cookies are never invited');
    const other = await call('/api/workspace', { method: 'OPTIONS', headers: { origin: 'https://elsewhere.example' } });
    assert.equal(other.status, 403);
  } finally {
    await close();
  }
});

test('with an authenticator, the app carries its token through each step', async () => {
  const { call, close } = await server({ OLVOS_2FA: 'totp' });
  const code = secret => totp(secret, Math.floor(Date.now() / 30_000));
  try {
    let res = await call('/api/auth/login', { body: { password: PASSWORD, device: 'Sample phone' }, ...from(IOS) });
    assert.equal(res.json.step, 'enroll');
    let token = res.json.token;
    assert.equal((await call('/api/workspace', from(IOS, token))).status, 401, 'half signed in is not signed in');
    const setup = (await call('/api/auth/enroll', { body: {}, ...from(IOS, token) })).json;
    res = await call('/api/auth/enroll/confirm', { body: { code: code(setup.secret) }, ...from(IOS, token) });
    assert.equal(res.json.recoveryCodes.length, 10);
    assert.notEqual(res.json.token, token, 'a new token once fully signed in');
    token = res.json.token;
    assert.equal((await call('/api/workspace', from(IOS, token))).status, 200);
    const { sessions } = (await call('/api/auth/sessions', from(IOS, token))).json;
    assert.deepEqual(
      sessions.map(s => [s.device, s.app, s.current]),
      [['Sample phone', true, true]],
    );
  } finally {
    await close();
  }
});

test('where you’re signed in: each browser and phone is listed, and a lost one is signed out from another', async () => {
  const { call, close } = await server();
  try {
    const agent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0';
    const web = await call('/api/auth/login', { body: { password: PASSWORD }, headers: { 'user-agent': agent } });
    const cookie = web.cookie.split(';')[0];
    const phone = (
      await call('/api/auth/login', { body: { password: PASSWORD, device: 'Sample <b>phone</b>\n' }, ...from(ANDROID) })
    ).json.token;
    assert.equal((await call('/api/auth/sessions')).status, 401);

    const { sessions } = (await call('/api/auth/sessions', { cookie })).json;
    assert.deepEqual(
      sessions.map(s => [s.device, s.app, s.current]),
      [
        ['Firefox on macOS', false, true],
        ['Sample bphoneb', true, false],
      ],
    );
    assert.ok(sessions.every(s => /^[0-9a-f]{24}$/.test(s.id) && !Number.isNaN(Date.parse(s.usedAt))));
    assert.equal(JSON.stringify(sessions).includes(phone.slice(10)), false, 'the list never holds a token');

    const lost = sessions.find(s => s.app).id;
    assert.equal((await call('/api/auth/sessions/revoke', { body: { id: lost }, cookie })).status, 200);
    assert.equal((await call('/api/workspace', from(ANDROID, phone))).status, 401);
    assert.equal((await call('/api/auth/sessions/revoke', { body: { id: lost }, cookie })).status, 404);
    assert.equal((await call('/api/auth/sessions', { cookie })).json.sessions.length, 1);
    assert.equal((await call('/api/workspace', { cookie })).status, 200);
  } finally {
    await close();
  }
});

test('a phone stays signed in while it is used; a browser’s session ends on its day whatever the use', async () => {
  await withStore(store => {
    const DAY = 86_400_000;
    let at = Date.now();
    const auth = createAuth(store, loadConfig({ OLVOS_URL: 'https://olvos.example.com', OLVOS_PASSWORD: PASSWORD }), {
      now: () => at,
    });
    const request = headers => ({
      headers: { host: 'olvos.example.com', ...headers },
      socket: { remoteAddress: '10.0.0.2' },
    });
    const reply = () => ({
      headers: {},
      setHeader(k, v) {
        this.headers[k] = v;
      },
    });
    const { token } = auth.login(request({ origin: IOS }), reply(), { password: PASSWORD });
    const phone = request({ origin: IOS, authorization: `Bearer ${token}` });
    const res = reply();
    auth.login(request({}), res, { password: PASSWORD });
    const browser = request({ cookie: [res.headers['Set-Cookie']].flat()[0].split(';')[0] });
    const started = at;
    assert.equal(auth.allowed(phone) && auth.allowed(browser), true);
    // Within the hour nothing is written again; a day later the last use is noted for both.
    at += 60_000;
    auth.allowed(phone);
    assert.ok(store.auth.list('session:').every(row => row.value.usedAt === started));
    at += DAY;
    assert.equal(auth.allowed(phone) && auth.allowed(browser), true);
    const rows = store.auth.list('session:');
    assert.ok(rows.every(row => row.value.usedAt === at));
    // What the database keeps them until: the phone 90 days from now, the browser 30 days from when it signed in.
    const until = Object.fromEntries(rows.map(row => [Boolean(row.value.app), row.until]));
    assert.equal(until.true, at + 90 * DAY);
    assert.equal(until.false, started + 30 * DAY);
  });
});
