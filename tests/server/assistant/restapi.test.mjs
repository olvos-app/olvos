// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// REST contracts, scoped-token migration and security boundaries use synthetic in-process workspaces only.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { test } from 'node:test';

import { createAccessTokens } from '../../../server/access/accesstokens.mjs';
import { API_MAX_BYTES, createApi } from '../../../server/assistant/api.mjs';
import { createMcp } from '../../../server/assistant/mcp.mjs';
import { createReadTools } from '../../../server/assistant/readtools.mjs';
import { loadConfig } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { fullExport } from '../../../server/storage/export.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { client } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

async function workspace(run) {
  await withStore(async (store, directory) => {
    store.save(demoWorkspace());
    await run(store, directory);
  });
}

async function request(handle, url, { secret, method = 'GET', ip = '127.0.0.1', headers = {}, body } = {}) {
  const req = Readable.from(body ? [JSON.stringify(body)] : []);
  Object.assign(req, {
    url,
    method,
    socket: { remoteAddress: ip },
    headers: { host: '127.0.0.1', ...(secret ? { authorization: `Bearer ${secret}` } : {}), ...headers },
  });
  const response = { status: 200, headers: {}, text: '' };
  await handle(req, {
    setHeader(key, value) {
      response.headers[key.toLowerCase()] = value;
    },
    writeHead(status, headers = {}) {
      response.status = status;
      for (const [key, value] of Object.entries(headers)) response.headers[key.toLowerCase()] = value;
    },
    end(text) {
      response.text = text ? String(text) : '';
    },
  });
  response.json = response.headers['content-type']?.includes('application/json') ? JSON.parse(response.text) : null;
  return response;
}

const rpc = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
const mcpRequest = (handle, secret) =>
  request(handle, '/mcp', {
    secret,
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: rpc,
  });
const config = () => loadConfig({ OLVOS_API: 'on', OLVOS_MCP: 'on' });

test('API is opt-in and needs sign-in for non-loopback binds, URLs and proxies', () => {
  assert.equal(loadConfig({}).api, false);
  assert.equal(loadConfig({ OLVOS_API: 'true' }).api, false);
  assert.equal(config().api, true);
  for (const extra of [
    { HOST: '0.0.0.0' },
    { HOST: '::' },
    { OLVOS_URL: 'https://olvos.example.com' },
    { OLVOS_TRUST_PROXY: 'true' },
  ]) {
    assert.throws(() => loadConfig({ OLVOS_API: 'on', ...extra }), /requires sign-in/);
    assert.equal(loadConfig({ OLVOS_API: 'on', OLVOS_PASSWORD: 'synthetic long password', ...extra }).api, true);
  }
});

test('legacy MCP hashes migrate in place with only mcp scope, preserving identity, rate and secret', async () =>
  workspace(async store => {
    const secret = `olvos_${'s'.repeat(43)}`;
    const legacy = {
      id: 'legacy',
      name: 'Old client',
      hash: createHash('sha256').update(secret).digest('hex'),
      createdAt: '2026-11-01T00:00:00.000Z',
      lastUsedAt: null,
    };
    store.auth.put('mcp:tokens', [legacy]);
    store.auth.put('mcp:rate:legacy', { start: Date.now(), count: 59 });
    const tokens = createAccessTokens(store);
    assert.deepEqual(tokens.list()[0].scopes, ['mcp']);
    assert.deepEqual(store.auth.get('mcp:tokens')[0], { ...legacy, scopes: ['mcp'] });
    assert.equal(tokens.authorize(`Bearer ${secret}`, 'read'), null);
    assert.equal((await mcpRequest(createMcp(store, config()).handle, secret)).status, 200);
    assert.deepEqual(createAccessTokens(store).authorize(`Bearer ${secret}`), { limited: true });
    assert.ok(!JSON.stringify(tokens.list()).includes('hash'));
    assert.ok(!JSON.stringify(store.backup.snapshot()).includes(legacy.hash));
    assert.ok(!JSON.stringify(fullExport(store)).includes(legacy.hash));
  }));

test('scopes enforce both directions, dual tokens work and revocation blocks both transports', async () =>
  workspace(async store => {
    const tokens = createAccessTokens(store);
    for (const scopes of [[], ['unknown'], ['read', 'read'], 'read', null]) {
      assert.throws(() => tokens.create({ name: 'Invalid', scopes }), /scope/);
    }
    const rest = createApi(store, config());
    const mcp = createMcp(store, config());
    for (const scopes of [['mcp'], ['read'], ['mcp', 'read']]) {
      const created = tokens.create({ name: 'Synthetic client', scopes });
      assert.equal(
        (await request(rest.handle, '/api/v1/accounts', { secret: created.secret })).status,
        scopes.includes('read') ? 200 : 401,
      );
      assert.equal((await mcpRequest(mcp.handle, created.secret)).status, scopes.includes('mcp') ? 200 : 401);
      assert.ok(!JSON.stringify(store.auth.get('mcp:tokens')).includes(created.secret));
      tokens.revoke({ id: created.token.id });
      assert.equal((await request(rest.handle, '/api/v1/accounts', { secret: created.secret })).status, 401);
      assert.equal((await mcpRequest(mcp.handle, created.secret)).status, 401);
      assert.equal(store.auth.get(`mcp:rate:${created.token.id}`), null);
    }
  }));

test('handler refuses cookies, off API, unsafe hosts/origins, remote unsigned access and all writes', async () =>
  workspace(async store => {
    const { secret } = createAccessTokens(store).create({ name: 'REST client', scopes: ['read'] });
    const off = createHandler(store, null, undefined, undefined, loadConfig({}));
    assert.equal((await request(off, '/api/v1/accounts', { secret })).json.error.code, 'disabled');
    const handler = createHandler(store, null, undefined, undefined, config());
    for (const options of [
      {},
      { headers: { authorization: 'Bearer invalid' } },
      { headers: { cookie: 'olvos-session=fake' } },
    ]) {
      assert.equal((await request(handler, '/api/v1/accounts', options)).status, 401);
    }
    for (const options of [
      { ip: '10.0.0.2' },
      { headers: { host: 'evil.example' } },
      { headers: { origin: 'https://evil.example' } },
      { headers: { origin: 'null' } },
    ]) {
      const response = await request(handler, '/api/v1/accounts', { secret, ...options });
      assert.equal(response.status, 403);
      // An unknown hostname meets the app-wide gate first (plain text, like MCP); the rest get the API's JSON error.
      if (options.headers?.host) {
        assert.equal(response.json, null);
      } else {
        assert.equal(response.json.error.code, 'forbidden');
        assert.equal(response.headers['cache-control'], 'no-store');
      }
    }
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
      const response = await request(handler, '/api/v1/accounts', { secret, method });
      assert.equal(response.status, 405);
      assert.equal(response.headers.allow, 'GET');
      assert.equal(response.headers['access-control-allow-origin'], undefined);
    }
    const allowed = await request(handler, '/api/v1/accounts', { secret, headers: { origin: 'http://127.0.0.1' } });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers['x-content-type-options'], 'nosniff');
    assert.equal(allowed.headers['x-frame-options'], 'DENY');
    const proxy = createApi(store, { ...config(), trustProxy: true });
    assert.equal((await request(proxy.handle, '/api/v1/accounts', { secret })).status, 403);
    const remote = createApi(store, { ...config(), password: 'synthetic long password' });
    assert.equal((await request(remote.handle, '/api/v1/accounts', { secret, ip: '10.0.0.2' })).status, 200);
    const oidc = createApi(store, { ...config(), oidc: { configured: true } });
    assert.equal((await request(oidc.handle, '/api/v1/accounts', { secret, ip: '10.0.0.2' })).status, 200);
  }));

test('real sessions manage access tokens but never authenticate REST, and bearer tokens cannot manage tokens', async () =>
  workspace(async store => {
    const options = {
      ...config(),
      ...loadConfig({
        OLVOS_API: 'on',
        OLVOS_URL: 'https://olvos.example.com',
        OLVOS_PASSWORD: 'synthetic long password',
      }),
    };
    const handler = createHandler(store, null, undefined, undefined, options);
    const call = client(handler);
    const login = await call('/api/auth/login', { body: { password: 'synthetic long password' } });
    const cookie = login.cookie.split(';')[0];
    const created = await call('/api/access-tokens/create', {
      cookie,
      body: { name: 'REST script', scopes: ['read'] },
    });
    assert.equal(created.status, 200);
    assert.deepEqual(created.json.token.scopes, ['read']);
    assert.equal(
      (await request(handler, '/api/v1/accounts', { headers: { host: 'olvos.example.com', cookie } })).status,
      401,
    );
    for (const [url, method, body] of [
      ['/api/access-tokens', 'GET'],
      ['/api/access-tokens/create', 'POST', { name: 'No' }],
      ['/api/access-tokens/revoke', 'POST', { id: created.json.token.id }],
    ]) {
      assert.equal(
        (
          await request(handler, url, {
            method,
            body,
            secret: created.json.secret,
            ip: '10.0.0.2',
            headers: { host: 'olvos.example.com', 'content-type': 'application/json' },
          })
        ).status,
        401,
      );
    }
    const csrf = await request(handler, '/api/access-tokens/create', {
      method: 'POST',
      body: { name: 'No' },
      headers: {
        host: 'olvos.example.com',
        origin: 'https://evil.example',
        cookie,
        'content-type': 'application/json',
      },
    });
    assert.equal(csrf.status, 403);
    assert.deepEqual((await call('/api/access-tokens', { cookie })).json.tokens, [created.json.token]);
    assert.equal(
      (await call('/api/access-tokens/revoke', { cookie, body: { id: created.json.token.id } })).json.revoked,
      true,
    );
  }));

test('every REST endpoint shares its MCP projection, never fetches or mutates finances, and audits only route/name', async () =>
  workspace(async store => {
    const { secret } = createAccessTokens(store).create({ name: 'REST reader', scopes: ['read'] });
    const rest = createApi(store, config());
    const tools = createReadTools(store);
    const before = store.backup.snapshot();
    const original = globalThis.fetch;
    globalThis.fetch = () => {
      throw Error('No network allowed');
    };
    try {
      for (const route of rest.routes) {
        const response = await request(rest.handle, `${route.path}?currency=EUR`, { secret });
        assert.equal(response.status, 200, route.name);
        const { currency, unknown, ...data } = tools.call(route.name, { currency: 'EUR' });
        assert.deepEqual(response.json.data, data);
        assert.deepEqual(response.json.unknown, unknown);
        assert.equal(response.json.meta.currency, currency);
        assert.ok(Number.isFinite(Date.parse(response.json.meta.asOf)));
        assert.equal(response.headers['cache-control'], 'no-store');
        assert.equal(response.headers['access-control-allow-origin'], undefined);
        assert.ok(!response.text.includes(secret));
        assert.ok(!response.text.includes('credentials'));
      }
    } finally {
      globalThis.fetch = original;
    }
    assert.deepEqual(store.backup.snapshot(), before);
    const activity = store.activity.list().filter(row => row.kind === 'api_read');
    assert.equal(activity.length, rest.routes.length);
    for (const entry of activity) assert.deepEqual(Object.keys(entry).sort(), ['at', 'kind', 'name', 'route']);
  }));

test('REST ownership, native currencies, debt, spending splits/refunds/transfers and unknown rates stay honest', async () =>
  workspace(async store => {
    const account = {
      id: 'cash',
      name: 'Joint cash',
      institution: 'Synthetic bank',
      kind: 'Cash',
      amount: '200.00',
      currency: 'USD',
      fx: '0.5',
      share: 50,
      asOf: '2026-11-01',
      fxDate: '2026-11-01',
    };
    const expense = {
      id: 'expense',
      accountId: 'cash',
      date: '2026-11-01',
      description: 'Synthetic shop',
      amount: '40.00',
      kind: 'Expense',
      category: 'Shopping',
      splits: [
        { category: 'Groceries', amount: '30.00' },
        { category: 'Housing', amount: '10.00' },
      ],
    };
    store.save({
      ...demoWorkspace(),
      demo: false,
      accounts: [
        account,
        {
          ...account,
          id: 'debt',
          name: 'Loan',
          kind: 'Debt',
          amount: '10.00',
          currency: 'EUR',
          fx: '1',
          share: undefined,
        },
      ],
      transactions: [
        expense,
        { ...expense, id: 'transfer', kind: 'Transfer', amount: '500.00', splits: undefined },
        {
          ...expense,
          id: 'refund',
          kind: 'Income',
          category: 'Groceries',
          amount: '4.00',
          refundOf: 'expense',
          splits: undefined,
        },
      ],
    });
    store.cache.put('fx-latest', { date: '2026-11-05', rates: { EUR: '1', USD: '2' } });
    const { secret } = createAccessTokens(store).create({ name: 'Reader', scopes: ['read'] });
    const get = async path => (await request(createApi(store, config()).handle, `/api/v1/${path}`, { secret })).json;
    assert.equal((await get('net-worth')).data.amount, '40.00');
    const projected = (await get('accounts')).data.accounts[0];
    assert.equal(projected.balance, '200.00');
    assert.equal(projected.currency, 'USD');
    assert.equal(projected.ownedBalance, '100.00');
    assert.equal(projected.reportingValue, '50.00');
    const rows = (await get('transactions?category=Housing&text=Synthetic&limit=1')).data.rows;
    assert.equal(rows[0].amount, '40.00');
    assert.equal(rows[0].reportingValue, '20.00');
    assert.deepEqual((await get('spending?from=2026-11-01&to=2026-11-05')).data.categories, [
      { category: 'Groceries', amount: '6.50', currency: 'EUR' },
      { category: 'Housing', amount: '2.50', currency: 'EUR' },
    ]);
    const unknown = await get('spending?from=2026-11-01&to=2026-11-05&currency=GBP');
    assert.ok(unknown.unknown.length);
    assert.ok(unknown.data.categories.every(item => item.amount === null));
    store.cache.put('budgets', { currency: 'GBP', limits: { Groceries: '100.00' } });
    assert.equal((await get('budgets')).data.limit, null);
    assert.ok((await get('upcoming-bills?currency=GBP')).unknown.length);
  }));

test('parameters reject unknown, duplicate, invalid dates/currencies/months/limits and prototype names', async () =>
  workspace(async store => {
    const rest = createApi(store, config());
    const { secret } = createAccessTokens(store).create({ name: 'Reader', scopes: ['read'] });
    for (const query of [
      'unknown=1',
      'constructor=x',
      '__proto__=x',
      'limit=501',
      'limit=0',
      'limit=1.5',
      'limit=1e2',
      'limit=',
      'limit=-1',
      'limit=1&limit=2',
      'from=2026-02-30',
      'from=2026-11-05&to=2026-11-01',
      'currency=invalid',
      `text=${'x'.repeat(201)}`,
      `category=${'x'.repeat(201)}`,
      'cursor=',
      'cursor=bad',
    ]) {
      const response = await request(rest.handle, `/api/v1/transactions?${query}`, { secret });
      assert.equal(response.status, 400, query);
      assert.deepEqual(response.json, { error: { code: 'invalid_parameters', message: 'Invalid query parameters.' } });
    }
    for (const path of ['/api/v1/budgets?month=2026-13', '/api/v1/accounts?from=2026-11-01']) {
      assert.equal((await request(rest.handle, path, { secret })).status, 400);
    }
    assert.equal((await request(rest.handle, '/api/v1/unknown', { secret })).json.error.code, 'not_found');
    for (const path of [
      '/api/v1/transactions?to=2020-01-31',
      '/api/v1/transactions?from=2099-01-01',
      '/api/v1/net-worth?to=2020-01-31',
    ]) {
      assert.equal((await request(rest.handle, path, { secret })).status, 200, path);
    }
  }));

test('transaction cursors traverse every row exactly once with unchanged filters and reject mismatches', async () =>
  workspace(async store => {
    const rest = createApi(store, config());
    const { secret } = createAccessTokens(store).create({ name: 'Reader', scopes: ['read'] });
    const expected = store.transactions.query({}, { limit: 500 }).map(row => row.id);
    const found = [];
    let cursor;
    let firstCursor;
    do {
      const response = await request(
        rest.handle,
        `/api/v1/transactions?limit=7${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        {
          secret,
        },
      );
      assert.equal(response.status, 200);
      assert.equal(response.json.data.total, expected.length);
      found.push(...response.json.data.rows.map(row => row.id));
      cursor = response.json.data.nextCursor;
      firstCursor ??= cursor;
    } while (cursor);
    assert.deepEqual(found, expected);
    assert.ok(firstCursor);
    for (const query of ['limit=8', 'limit=7&text=Other', 'limit=7&currency=USD']) {
      assert.equal(
        (await request(rest.handle, `/api/v1/transactions?${query}&cursor=${firstCursor}`, { secret })).status,
        400,
      );
    }
  }));

test('complete REST responses are capped and internal failures expose no details', async () =>
  workspace(async store => {
    const seed = demoWorkspace();
    seed.accounts = Array.from({ length: 500 }, (_, index) => ({
      ...seed.accounts[0],
      id: `synthetic:${index}`,
      name: 'Synthetic '.repeat(12),
    }));
    seed.transactions = [];
    store.save(seed);
    const { secret } = createAccessTokens(store).create({ name: 'Reader', scopes: ['read'] });
    const rest = createApi(store, config());
    const response = await request(rest.handle, '/api/v1/accounts', { secret });
    assert.equal(response.status, 413);
    assert.equal(response.json.error.code, 'response_too_large');
    assert.equal(response.json.data, undefined);
    assert.ok(Buffer.byteLength(response.text) < API_MAX_BYTES);
    const original = store.accounts;
    store.accounts = () => {
      throw Error('synthetic private internals');
    };
    try {
      const failed = await request(rest.handle, '/api/v1/accounts', { secret });
      assert.equal(failed.status, 500);
      assert.equal(failed.json.error.code, 'internal_error');
      assert.ok(!failed.text.includes('internals'));
    } finally {
      store.accounts = original;
    }
  }));

test('60/minute budget is shared across REST and MCP and persists across instances', async () =>
  workspace(async store => {
    const tokens = createAccessTokens(store);
    const created = tokens.create({ name: 'Dual', scopes: ['mcp', 'read'] });
    const rest = createApi(store, config());
    const mcp = createMcp(store, config());
    for (let index = 0; index < 30; index++) {
      assert.equal((await request(rest.handle, '/api/v1/accounts', { secret: created.secret })).status, 200);
      assert.equal((await mcpRequest(mcp.handle, created.secret)).status, 200);
    }
    const limited = await request(createApi(store, config()).handle, '/api/v1/accounts', { secret: created.secret });
    assert.equal(limited.status, 429);
    assert.equal(limited.headers['retry-after'], '60');
    assert.equal((await mcpRequest(createMcp(store, config()).handle, created.secret)).status, 429);
    const separate = tokens.create({ name: 'Separate', scopes: ['read'] });
    assert.equal((await request(rest.handle, '/api/v1/accounts', { secret: separate.secret })).status, 200);
    store.auth.put(`mcp:rate:${created.token.id}`, { start: Date.now() - 60_001, count: 60 });
    assert.equal((await request(rest.handle, '/api/v1/accounts', { secret: created.secret })).status, 200);
  }));

test('handwritten OpenAPI 3.1 exactly matches every server route, method and parameter schema', async () =>
  workspace(async store => {
    const document = JSON.parse(await readFile(new URL('../../../docs/api/openapi.json', import.meta.url), 'utf8'));
    const routes = createApi(store, config()).routes;
    assert.equal(document.openapi, '3.1.0');
    assert.equal(document.components.securitySchemes.accessToken.scheme, 'bearer');
    assert.deepEqual(Object.keys(document.paths).sort(), routes.map(route => route.path).sort());
    for (const route of routes) {
      assert.deepEqual(Object.keys(document.paths[route.path]), ['get']);
      const operation = document.paths[route.path].get;
      assert.equal(operation.operationId, route.name);
      const parameters = operation.parameters.map(
        parameter => document.components.parameters[parameter.$ref.split('/').at(-1)],
      );
      assert.ok(parameters.every(parameter => parameter.in === 'query' && !parameter.required));
      assert.deepEqual(
        Object.fromEntries(parameters.map(parameter => [parameter.name, parameter.schema])),
        route.inputSchema.properties,
      );
      assert.equal(parameters.length, Object.keys(route.inputSchema.properties).length);
      assert.equal(route.inputSchema.additionalProperties, false);
      assert.equal(operation.responses['200'].$ref, '#/components/responses/Read');
      assert.equal(operation.responses.default.$ref, '#/components/responses/Error');
    }
  }));
