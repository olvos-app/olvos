// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Synthetic loopback identity provider: no real identities, credentials or outside requests.
import assert from 'node:assert/strict';
import { constants, createHash, createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';

import { createAuth } from '../../../server/access/auth.mjs';
import { createOidc } from '../../../server/access/oidc.mjs';
import { loadConfig, signInConfigured } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { createStore } from '../../../server/storage/store.mjs';

const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const rotatedRsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const encoded = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const hash = value => createHash('sha256').update(value).digest('base64url');
const environment = issuer => ({
  OLVOS_URL: 'https://olvos.example.com',
  OLVOS_OIDC_ISSUER: issuer,
  OLVOS_OIDC_CLIENT_ID: 'synthetic-client',
  OLVOS_OIDC_CLIENT_SECRET: 'synthetic-oidc-secret',
  OLVOS_OIDC_ALLOWED: 'reader@example.test',
});
const response = () => ({
  headers: {},
  status: 200,
  setHeader(name, value) {
    this.headers[name.toLowerCase()] = value;
  },
  getHeader(name) {
    return this.headers[name.toLowerCase()];
  },
  writeHead(status, headers = {}) {
    this.status = status;
    for (const [name, value] of Object.entries(headers)) this.setHeader(name, value);
  },
  end(value = '') {
    this.text = String(value);
  },
});
const request = (path, cookie = '', extra = {}) => ({
  url: path,
  method: 'GET',
  headers: { host: 'olvos.example.com', cookie },
  socket: { remoteAddress: '127.0.0.1' },
  ...extra,
});

async function fixture(context, overrides = {}, env = {}) {
  const settings = { alg: 'RS256', kid: 'rsa-one', claims: {}, ...overrides };
  const codes = new Map();
  const counts = { discovery: 0, jwks: 0, tokens: 0 };
  let issuer;
  const serve = async (req, res) => {
    res.setHeader('content-type', 'application/json');
    const path = req.url;
    if (path.endsWith('/.well-known/openid-configuration')) {
      counts.discovery++;
      if (settings.oversize === 'discovery') {
        res.end(' '.repeat(300_000));
        return;
      }
      res.end(
        JSON.stringify({
          issuer: settings.discoveryIssuer || issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          response_types_supported: ['code'],
          code_challenge_methods_supported: ['S256'],
          id_token_signing_alg_values_supported: ['RS256', 'ES256', 'PS256'],
          token_endpoint_auth_methods_supported: settings.post ? ['client_secret_post'] : ['client_secret_basic'],
        }),
      );
    } else if (path === '/jwks') {
      counts.jwks++;
      if (settings.oversize === 'jwks') {
        res.end(' '.repeat(300_000));
        return;
      }
      res.end(
        JSON.stringify({
          keys: [
            {
              ...(settings.rotated ? rotatedRsa : rsa).publicKey.export({ format: 'jwk' }),
              kid: settings.publishedKid || settings.kid,
              use: 'sig',
            },
            { ...ec.publicKey.export({ format: 'jwk' }), kid: 'ec-one', use: 'sig' },
          ],
        }),
      );
    } else if (path === '/token') {
      counts.tokens++;
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const form = new URLSearchParams(raw);
      const authorization = codes.get(form.get('code'));
      codes.delete(form.get('code'));
      const credentials = settings.post
        ? form.get('client_id') === 'synthetic-client' && form.get('client_secret') === 'synthetic-oidc-secret'
        : req.headers.authorization ===
          `Basic ${Buffer.from('synthetic-client:synthetic-oidc-secret').toString('base64')}`;
      if (
        !authorization ||
        !credentials ||
        !form.get('code_verifier') ||
        hash(form.get('code_verifier')) !== authorization.searchParams.get('code_challenge') ||
        form.get('redirect_uri') !== 'https://olvos.example.com/api/auth/oidc/callback' ||
        form.get('grant_type') !== 'authorization_code'
      ) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: 'invalid_grant' }));
        return;
      }
      if (settings.oversize === 'token') {
        res.end(' '.repeat(300_000));
        return;
      }
      const seconds = Math.floor(Date.now() / 1000);
      const claims = {
        iss: issuer,
        sub: 'synthetic-subject',
        aud: 'synthetic-client',
        exp: seconds + 300,
        iat: seconds,
        nonce: authorization.searchParams.get('nonce'),
        email: 'reader@example.test',
        email_verified: true,
        ...settings.claims,
      };
      const input = `${encoded({ alg: settings.alg, kid: settings.alg === 'ES256' ? 'ec-one' : settings.kid })}.${encoded(claims)}`;
      let signature;
      if (settings.alg === 'none') {
        signature = Buffer.from('unsigned');
      } else if (settings.alg === 'HS256') {
        signature = createHmac('sha256', 'synthetic-oidc-secret').update(input).digest();
      } else {
        signature = sign(
          'sha256',
          Buffer.from(input),
          settings.alg === 'ES256'
            ? { key: ec.privateKey, dsaEncoding: 'ieee-p1363' }
            : {
                key: (settings.rotated ? rotatedRsa : rsa).privateKey,
                padding: settings.alg === 'PS256' ? constants.RSA_PKCS1_PSS_PADDING : constants.RSA_PKCS1_PADDING,
                saltLength: 32,
              },
        );
      }
      if (settings.badSignature) signature[0] ^= 1;
      res.end(
        JSON.stringify({
          id_token: `${input}.${signature.toString('base64url')}`,
          access_token: 'synthetic-unused-token',
        }),
      );
    } else {
      res.writeHead(404);
      res.end('{}');
    }
  };
  const server = createServer(serve);
  server.listen(0, '127.0.0.1');
  let inProcess = false;
  try {
    await once(server, 'listening');
    issuer = `http://127.0.0.1:${server.address().port}`;
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    inProcess = true;
    issuer = 'http://127.0.0.1:1';
    context.diagnostic(
      'Loopback listen is sandbox-blocked; exercising the identical provider handler through an in-process fetch transport.',
    );
  }
  const dir = await mkdtemp(join(tmpdir(), 'olvos-oidc-'));
  const store = createStore(dir);
  context.after(async () => {
    store.close();
    if (server.listening) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    await rm(dir, { recursive: true, force: true });
  });
  const config = loadConfig({ ...environment(issuer), ...env });
  const auth = createAuth(store, config);
  const logs = [];
  const logger = {
    info: (event, fields) => logs.push({ event, ...fields }),
    warn: (event, fields) => logs.push({ event, ...fields }),
  };
  const fetcher = async (url, init) => {
    if (settings.stripVerifier && init?.body) init.body.delete('code_verifier');
    if (inProcess) {
      const req = Readable.from(init?.body ? [String(init.body)] : []);
      Object.assign(req, { url: new URL(url).pathname, headers: init?.headers || {} });
      const res = response();
      await serve(req, res);
      return new Response(res.text, { status: res.status, headers: res.headers });
    }
    return fetch(url, init);
  };
  let clock = Date.now();
  const oidc = createOidc(config, auth, logger, { fetch: fetcher, now: () => clock });
  const invoke = async (path, cookie = '', address = '127.0.0.1') => {
    const res = response();
    await oidc.handle(request(path, cookie, { socket: { remoteAddress: address } }), res, new URL(path, config.appUrl));
    return res;
  };
  const start = async () => {
    const res = await invoke('/api/auth/oidc/start');
    if (res.headers.location === '/?oidc=failed') return { res };
    const target = new URL(res.headers.location);
    const code = `synthetic-code-${codes.size}-${counts.tokens}`;
    codes.set(code, target);
    return {
      res,
      target,
      code,
      cookie: res.headers['set-cookie'].split(';')[0],
      path: `/api/auth/oidc/callback?code=${code}&state=${target.searchParams.get('state')}`,
    };
  };
  const finish = flow => invoke(flow.path, flow.cookie);
  return {
    settings,
    counts,
    config,
    auth,
    oidc,
    invoke,
    start,
    finish,
    store,
    logs,
    fetcher,
    codes,
    advance: ms => {
      clock += ms;
    },
  };
}

test('OIDC configuration fails closed and supports secret files', async context => {
  const base = environment('https://identity.example.test/realm');
  assert.equal(signInConfigured(loadConfig(base)), true);
  assert.equal(loadConfig(base).oidc.label, 'Sign in with SSO');
  for (const [name, value, pattern] of [
    ['OLVOS_OIDC_ALLOWED', '', /ALLOWED/],
    ['OLVOS_OIDC_ALLOWED', ' , ', /ALLOWED/],
    ['OLVOS_URL', '', /explicit OLVOS_URL/],
    ['OLVOS_URL', 'http://olvos.example.test', /https/],
    ['OLVOS_OIDC_ISSUER', 'http://identity.example.test', /https/],
    ['OLVOS_OIDC_CLIENT_ID', '', /CLIENT_ID/],
    ['OLVOS_OIDC_CLIENT_SECRET', '', /CLIENT_SECRET/],
    ['OLVOS_OIDC_ISSUER', 'https://user:secret@identity.example.test', /credentials/],
  ]) {
    assert.throws(() => loadConfig({ ...base, [name]: value }), pattern);
  }
  const dir = await mkdtemp(join(tmpdir(), 'olvos-oidc-config-'));
  context.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'secret'), 'synthetic-file-secret\n');
  assert.equal(
    loadConfig({ ...base, OLVOS_OIDC_CLIENT_SECRET_FILE: join(dir, 'secret') }).oidc.clientSecret,
    'synthetic-file-secret',
  );
});

for (const alg of ['RS256', 'ES256', 'PS256']) {
  test(`OIDC ${alg} signs in with PKCE and the existing session, without TOTP`, async context => {
    const fixtureValue = await fixture(
      context,
      { alg, post: alg === 'ES256' },
      { OLVOS_PASSWORD: 'synthetic long password', OLVOS_2FA: 'totp' },
    );
    const { start, finish, auth, store, logs } = fixtureValue;
    const flow = await start();
    assert.equal(flow.target.searchParams.get('code_challenge_method'), 'S256');
    assert.match(flow.res.headers['set-cookie'], /HttpOnly; SameSite=Lax; Max-Age=600; Secure/);
    const result = await finish(flow);
    assert.equal(result.headers.location, '/');
    const cookies = result.headers['set-cookie'];
    // The state cookie cleared, the session, and this browser known from now on.
    assert.equal(cookies.length, 3);
    const session = cookies.find(cookie => cookie.startsWith('olvos_session='));
    assert.match(session, /HttpOnly; SameSite=Lax; Max-Age=2592000; Secure/);
    assert.equal(auth.allowed(request('/', session)), true);
    assert.equal(auth.status(request('/', session)).oidc.issuerHost, new URL(fixtureValue.config.oidc.issuer).host);
    assert.equal(auth.status(request('/')).oidc.allowed, undefined);
    assert.equal(store.activity.list()[0].method, 'oidc');
    assert.equal(store.activity.list()[0].kind, 'sign-in');
    assert.ok(logs.some(entry => entry.event === 'signed_in' && entry.method === 'oidc'));
    assert.equal(JSON.stringify(store.backup.snapshot(true)).includes('synthetic-unused-token'), false);
    auth.logoutEverywhere(request('/', session), response());
    assert.equal(auth.allowed(request('/', session)), false);
  });
}

for (const [name, settings] of [
  ['wrong nonce', { claims: { nonce: 'wrong' } }],
  ['wrong issuer', { claims: { iss: 'https://wrong.example.test' } }],
  ['wrong audience', { claims: { aud: 'wrong' } }],
  ['missing authorized party', { claims: { aud: ['synthetic-client', 'another'] } }],
  ['wrong authorized party', { claims: { azp: 'another' } }],
  ['expired token', { claims: { exp: 1 } }],
  ['future issue time', { claims: { iat: 99_999_999_999 } }],
  ['future not-before', { claims: { nbf: 99_999_999_999 } }],
  ['missing issue time', { claims: { iat: null } }],
  ['missing subject', { claims: { sub: '' } }],
  ['none algorithm', { alg: 'none' }],
  ['HS256 with client secret', { alg: 'HS256' }],
  ['bad signature', { badSignature: true }],
  ['unknown signing key', { publishedKid: 'other-key' }],
  ['unverified email', { claims: { email_verified: false } }],
  ['string email verification', { claims: { email_verified: 'true' } }],
  ['identity outside allowlist', { claims: { email: 'someone@example.test' } }],
  ['missing PKCE verifier at provider', { stripVerifier: true }],
  ['discovery issuer mismatch', { discoveryIssuer: 'https://wrong.example.test' }],
  ['oversize discovery', { oversize: 'discovery' }],
  ['oversize JWKS', { oversize: 'jwks' }],
  ['oversize token response', { oversize: 'token' }],
]) {
  test(`OIDC rejects ${name} with a generic redirect and no session`, async context => {
    const value = await fixture(context, settings);
    const flow = await value.start();
    const result = flow.path ? await value.finish(flow) : flow.res;
    assert.equal(result.headers.location, '/?oidc=failed');
    assert.equal(value.auth.allowed(request('/', result.headers['set-cookie'])), false);
    assert.ok(value.logs.some(entry => entry.event === 'oidc_failed'));
    assert.equal(JSON.stringify(value.logs).includes('synthetic-oidc-secret'), false);
    assert.equal(JSON.stringify(value.logs).includes('synthetic-code-'), false);
  });
}

test('OIDC state is cookie-bound, single-use and expires after ten minutes', async context => {
  const value = await fixture(context);
  const first = await value.start();
  assert.equal((await value.invoke(first.path, '')).headers.location, '/?oidc=failed');
  assert.equal((await value.invoke(`${first.path}wrong`, first.cookie)).headers.location, '/?oidc=failed');
  assert.equal((await value.finish(first)).headers.location, '/?oidc=failed');
  const second = await value.start();
  assert.equal((await value.finish(second)).headers.location, '/');
  assert.equal((await value.finish(second)).headers.location, '/?oidc=failed');
  const expired = await value.start();
  value.advance(600_001);
  assert.equal((await value.finish(expired)).headers.location, '/?oidc=failed');
});

test('OIDC caches discovery and keys, then refetches once for a rotated kid', async context => {
  const value = await fixture(context);
  assert.equal((await value.finish(await value.start())).headers.location, '/');
  value.settings.kid = 'rsa-two';
  value.settings.rotated = true;
  assert.equal((await value.finish(await value.start())).headers.location, '/');
  assert.equal(value.counts.discovery, 1);
  assert.equal(value.counts.jwks, 2);
});

test('OIDC permits an allowlisted subject without a verified email and validates multi-audience azp', async context => {
  const value = await fixture(
    context,
    { claims: { email_verified: false, aud: ['synthetic-client', 'other'], azp: 'synthetic-client' } },
    { OLVOS_OIDC_ALLOWED: 'synthetic-subject', OLVOS_OIDC_ONLY: 'true', OLVOS_PASSWORD: 'synthetic long password' },
  );
  assert.equal((await value.finish(await value.start())).headers.location, '/');
  assert.equal(value.auth.status(request('/')).password, false);
  assert.throws(
    () => value.auth.login(request('/'), response(), { password: 'synthetic long password' }),
    /not enabled/,
  );
});

test('OIDC start and callback both have bounded attempt rates', async context => {
  const value = await fixture(context);
  for (let attempt = 0; attempt < 10; attempt++) {
    assert.notEqual((await value.start()).res.headers.location, '/?oidc=failed');
  }
  assert.equal((await value.start()).res.headers.location, '/?oidc=failed');
  value.logs.length = 0;
  assert.equal((await value.invoke('/api/auth/oidc/callback')).headers.location, '/?oidc=failed');
  assert.ok(value.logs.some(entry => entry.reason === 'rate_limited'));
});

test('a flood of strangers never stops a browser that signed in here, or one on its way back', async context => {
  const value = await fixture(context);
  const signedIn = await value.finish(await value.start());
  const device = [signedIn.headers['set-cookie']]
    .flat()
    .find(c => c.startsWith('olvos_device='))
    .split(';')[0];
  const begun = await value.start();
  const startFrom = (address, cookie) => value.invoke('/api/auth/oidc/start', cookie, address);
  for (let i = 0; i < 80; i++) await startFrom(`198.51.100.${i}`);
  assert.equal((await startFrom('203.0.113.9')).headers.location, '/?oidc=failed', 'a stranger waits');
  assert.notEqual((await startFrom('203.0.113.9', device)).headers.location, '/?oidc=failed');
  assert.equal((await value.finish(begun)).headers.location, '/');
});

test('one IPv6 network counts as one address, and a page elsewhere can’t fail sign-ins for its visitor', async context => {
  const value = await fixture(context);
  const startFrom = address => value.invoke('/api/auth/oidc/start', '', address);
  for (let i = 1; i <= 10; i++) await startFrom(`2001:db8:1:1::${i}`);
  assert.equal((await startFrom('2001:db8:1:1::99')).headers.location, '/?oidc=failed');
  assert.notEqual((await startFrom('2001:db8:1:2::1')).headers.location, '/?oidc=failed');
  for (let i = 0; i < 6; i++) await value.invoke('/api/auth/oidc/callback?state=x&code=y', '', '192.0.2.7');
  assert.notEqual((await startFrom('192.0.2.7')).headers.location, '/?oidc=failed');
});

test('a provider that answers badly is nobody’s failed try; a wrong identity is', async context => {
  const down = await fixture(context, { oversize: 'token' });
  const failures = [];
  const counted = value => {
    const { oidcFailure } = value.auth;
    value.auth.oidcFailure = req => (failures.push(1), oidcFailure(req));
  };
  counted(down);
  await down.finish(await down.start());
  assert.equal(failures.length, 0);
  const other = await fixture(context, { claims: { email: 'someone@example.test' } });
  counted(other);
  await other.finish(await other.start());
  assert.equal(failures.length, 1);
});

test('OIDC API keeps host/origin checks, protects financial endpoints and never exposes the secret', async context => {
  const value = await fixture(context);
  const fx = createFX(value.store);
  const handler = createHandler(value.store, null, createSources(value.store, { fx }), fx, value.config, {
    oidc: { fetch: value.fetcher },
  });
  const call = async (path, headers = {}, body) => {
    const req = Readable.from(body ? [JSON.stringify(body)] : []);
    Object.assign(req, request(path), {
      headers: { ...request(path).headers, ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      method: body ? 'POST' : 'GET',
    });
    const res = response();
    await handler(req, res);
    return res;
  };
  assert.equal((await call('/api/workspace')).status, 401);
  assert.equal((await call('/api/auth/oidc/start', { host: 'attacker.example.test' })).status, 403);
  assert.equal((await call('/api/auth/oidc/start', { origin: 'https://attacker.example.test' })).status, 403);
  const status = await call('/api/auth/status');
  assert.equal(status.text.includes('synthetic-oidc-secret'), false);
  assert.equal(status.text.includes('reader@example.test'), false);
  const start = await call('/api/auth/oidc/start');
  assert.equal(start.status, 302);
  assert.equal(start.headers['cache-control'], 'no-store');
  const authorization = new URL(start.headers.location);
  value.codes.set('synthetic-api-code', authorization);
  const success = await call(
    `/api/auth/oidc/callback?code=synthetic-api-code&state=${authorization.searchParams.get('state')}`,
    {
      cookie: start.headers['set-cookie'].split(';')[0],
    },
  );
  assert.equal(success.headers.location, '/');
  assert.equal(success.headers['cache-control'], 'no-store');
  const cookie = success.headers['set-cookie'].find(value => value.startsWith('olvos_session=')).split(';')[0];
  assert.equal((await call('/api/workspace', { cookie })).status, 200);
  assert.deepEqual(JSON.parse((await call('/api/auth/status', { cookie })).text).oidc.allowed, ['reader@example.test']);
  assert.equal((await call('/api/auth/logout-everywhere', { cookie }, {})).status, 200);
  assert.equal((await call('/api/workspace', { cookie })).status, 401);
  const failure = await call('/api/auth/oidc/callback?code=synthetic&state=wrong');
  assert.equal(failure.headers.location, '/?oidc=failed');
});
