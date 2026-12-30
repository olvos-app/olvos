// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Read-only MCP boundaries, wire contracts and money projections use temporary synthetic workspaces only.
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { test } from 'node:test';

import { createAccessTokens } from '../../../server/access/accesstokens.mjs';
import { createMcp, MCP_MAX_BYTES } from '../../../server/assistant/mcp.mjs';
import { createReadTools } from '../../../server/assistant/readtools.mjs';
import { loadConfig } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { VERSION } from '../../../server/operations/useragent.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { client } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

async function workspace(run) {
  await withStore(async store => {
    store.save(demoWorkspace());
    await run(store);
  });
}

async function request(
  handle,
  body,
  { secret, method = 'POST', ip = '127.0.0.1', headers = {}, raw, url = '/mcp' } = {},
) {
  const req = Readable.from([raw ?? JSON.stringify(body)]);
  Object.assign(req, {
    method,
    url,
    socket: { remoteAddress: ip, localPort: 5173 },
    headers: {
      host: '127.0.0.1:5173',
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(secret ? { authorization: `Bearer ${secret}` } : {}),
      ...headers,
    },
  });
  const response = { status: 200, headers: {}, text: '' };
  await handle(req, {
    headersSent: false,
    setHeader(key, value) {
      response.headers[key.toLowerCase()] = value;
    },
    writeHead(status, values = {}) {
      response.status = status;
      for (const [key, value] of Object.entries(values)) response.headers[key.toLowerCase()] = value;
    },
    end(text) {
      response.text = text ? String(text) : '';
    },
  });
  response.json =
    response.headers['content-type']?.includes('application/json') && response.text ? JSON.parse(response.text) : null;
  return response;
}
const rpc = (method, params = {}) => ({ jsonrpc: '2.0', id: 1, method, params });
const modern = (method, params = {}) =>
  rpc(method, {
    ...params,
    _meta: {
      'io.modelcontextprotocol/protocolVersion': '2026-07-28',
      'io.modelcontextprotocol/clientCapabilities': {},
    },
  });

test('MCP configuration is strictly opt-in and requires sign-in beyond loopback', () => {
  assert.equal(loadConfig({}).mcp, false);
  assert.equal(loadConfig({ OLVOS_MCP: 'true' }).mcp, false);
  assert.equal(loadConfig({ OLVOS_MCP: 'on' }).mcp, true);
  assert.equal(loadConfig({ HOST: '::1', OLVOS_MCP: 'on' }).mcp, true);
  for (const extra of [
    { HOST: '0.0.0.0' },
    { HOST: '::' },
    { OLVOS_URL: 'https://olvos.example.com' },
    { OLVOS_TRUST_PROXY: 'true' },
  ]) {
    assert.throws(() => loadConfig({ OLVOS_MCP: 'on', ...extra }), /OLVOS_PASSWORD/);
    assert.equal(loadConfig({ OLVOS_MCP: 'on', OLVOS_PASSWORD: 'synthetic long password', ...extra }).mcp, true);
  }
});

test('tokens are shown once, hashed, revocable, persistent and excluded from backups and audit', async () =>
  workspace(async store => {
    const tokens = createAccessTokens(store);
    assert.throws(() => tokens.create({ name: '<script>' }), /token name/);
    assert.throws(() => tokens.create({ name: ' ' }), /token name/);
    const created = tokens.create({ name: 'My AI client' });
    assert.equal(created.token.lastUsedAt, null);
    assert.ok(!JSON.stringify(store.auth.get('mcp:tokens')).includes(created.secret));
    assert.match(store.auth.get('mcp:tokens')[0].hash, /^[a-f0-9]{64}$/);
    assert.equal(tokens.authorize(`Bearer ${created.secret}`).name, 'My AI client');
    assert.ok(createAccessTokens(store).list()[0].lastUsedAt);
    assert.ok(!JSON.stringify(tokens.list()).includes('hash'));
    assert.ok(!JSON.stringify(store.backup.snapshot()).includes('mcp:tokens'));
    assert.ok(!JSON.stringify(store.activity.list()).includes(created.secret));
    assert.equal(tokens.authorize('Bearer bad'), null);
    assert.equal(tokens.authorize(`Basic ${created.secret}`), null);
    tokens.revoke({ id: created.token.id });
    assert.equal(tokens.authorize(`Bearer ${created.secret}`), null);
    assert.deepEqual(tokens.list(), []);
    assert.deepEqual(
      store.activity.list().map(row => row.kind),
      ['mcp_token_revoked', 'mcp_token_created'],
    );
  }));

test('per-token rate windows survive engine recreation, isolate clients and reset', async () =>
  workspace(async store => {
    let now = Date.now();
    const tokens = createAccessTokens(store, { now: () => now });
    const first = tokens.create({ name: 'First' });
    const second = tokens.create({ name: 'Second' });
    for (let index = 0; index < 60; index++) assert.equal(tokens.authorize(`Bearer ${first.secret}`).name, 'First');
    assert.deepEqual(createAccessTokens(store).authorize(`Bearer ${first.secret}`), { limited: true });
    assert.equal(tokens.authorize(`Bearer ${second.secret}`).name, 'Second');
    now += 60_001;
    assert.equal(tokens.authorize(`Bearer ${first.secret}`).name, 'First');
  }));

test('off, bad/revoked tokens, remote address, origins, host and cookie boundaries', async () =>
  workspace(async store => {
    const off = createMcp(store, loadConfig({}));
    const { secret, token } = off.tokens.create({ name: 'Client' });
    assert.equal((await request(off.handle, rpc('tools/list'), { secret })).status, 404);
    const on = createMcp(store, loadConfig({ OLVOS_MCP: 'on' }));
    for (const headers of [{}, { authorization: 'Bearer bad' }, { cookie: 'olvos-session=not-a-bearer' }]) {
      assert.equal((await request(on.handle, rpc('tools/list'), { headers })).status, 401);
    }
    assert.equal((await request(on.handle, rpc('tools/list'), { secret, ip: '10.0.0.2' })).status, 403);
    assert.equal(
      (await request(on.handle, rpc('tools/list'), { secret, headers: { origin: 'https://evil.example' } })).status,
      403,
    );
    assert.equal((await request(on.handle, rpc('tools/list'), { secret, ip: '::1' })).status, 200);
    assert.equal(
      (
        await request(on.handle, rpc('tools/list'), {
          secret,
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
        })
      ).status,
      200,
    );
    assert.equal(
      (await request(on.handle, rpc('tools/list'), { secret, headers: { host: 'evil.example' } })).status,
      403,
    );
    assert.equal((await request(on.handle, rpc('tools/list'), { secret, headers: { host: '' } })).status, 403);
    const remote = createMcp(store, loadConfig({ OLVOS_MCP: 'on', OLVOS_PASSWORD: 'synthetic long password' }));
    assert.equal((await request(remote.handle, rpc('tools/list'), { secret, ip: '10.0.0.2' })).status, 200);
    const handler = createHandler(store, null, undefined, undefined, loadConfig({ OLVOS_MCP: 'on' }));
    assert.equal(
      (await request(handler, rpc('tools/list'), { secret, headers: { host: 'evil.example' } })).status,
      403,
    );
    on.tokens.revoke({ id: token.id });
    assert.equal((await request(on.handle, rpc('tools/list'), { secret })).status, 401);
  }));

test('Settings token management requires the signed-in session, never an MCP bearer', async () =>
  workspace(async store => {
    const config = loadConfig({ OLVOS_URL: 'https://olvos.example.com', OLVOS_PASSWORD: 'synthetic long password' });
    const handler = createHandler(store, null, undefined, undefined, config);
    const call = client(handler);
    assert.equal((await call('/api/mcp/tokens')).status, 401);
    assert.equal((await call('/api/mcp/tokens/create', { body: { name: 'Client' } })).status, 401);
    const login = await call('/api/auth/login', { body: { password: 'synthetic long password' } });
    assert.equal(login.status, 200);
    const cookie = login.cookie.split(';')[0];
    const created = await call('/api/mcp/tokens/create', { cookie, body: { name: 'Client' } });
    assert.equal(created.status, 200);
    assert.ok(created.json.secret);
    assert.equal(
      (await request(handler, rpc('tools/list'), { headers: { host: 'olvos.example.com', cookie } })).status,
      404,
    );
    const enabled = createHandler(store, null, undefined, undefined, { ...config, mcp: true });
    assert.equal(
      (await request(enabled, rpc('tools/list'), { headers: { host: 'olvos.example.com', cookie } })).status,
      401,
    );
    assert.equal(
      (await request(enabled, {}, { url: '/api/mcp/tokens', method: 'GET', secret: created.json.secret })).status,
      401,
    );
    assert.equal(
      (await request(enabled, { name: 'Bearer only' }, { url: '/api/mcp/tokens/create', secret: created.json.secret }))
        .status,
      401,
    );
    assert.equal(
      (
        await request(
          enabled,
          { id: created.json.token.id },
          { url: '/api/mcp/tokens/revoke', secret: created.json.secret },
        )
      ).status,
      401,
    );
    const listed = await call('/api/mcp/tokens', { cookie });
    assert.equal(listed.json.enabled, false);
    assert.deepEqual(listed.json.tokens, [created.json.token]);
    assert.equal(
      (
        await request(handler, rpc('tools/list'), {
          secret: created.json.secret,
          headers: { host: 'olvos.example.com' },
        })
      ).status,
      404,
    );
    const csrf = await request(
      handler,
      { name: 'Evil' },
      { url: '/api/mcp/tokens/create', headers: { host: 'olvos.example.com', cookie, origin: 'https://evil.example' } },
    );
    assert.equal(csrf.status, 403);
    assert.equal(
      (await call('/api/mcp/tokens/revoke', { cookie, body: { id: created.json.token.id } })).json.revoked,
      true,
    );
    assert.deepEqual((await call('/api/mcp/tokens', { cookie })).json.tokens, []);
  }));

test('Streamable HTTP discovery, older initialization, schemas, notifications and protocol errors', async () =>
  workspace(async store => {
    const mcp = createMcp(store, loadConfig({ OLVOS_MCP: 'on' }));
    const { secret } = mcp.tokens.create({ name: 'Client' });
    const call = (body, options = {}) => request(mcp.handle, body, { secret, ...options });
    for (const version of ['2025-03-26', '2025-06-18', '2025-11-25']) {
      const result = await call(
        rpc('initialize', {
          protocolVersion: version,
          capabilities: {},
          clientInfo: { name: 'Synthetic', version: '1' },
        }),
      );
      assert.equal(result.json.result.protocolVersion, version);
      assert.deepEqual(result.json.result.capabilities, { tools: {} });
      assert.equal(result.json.result.serverInfo.version, VERSION);
    }
    const headers = { 'mcp-protocol-version': '2026-07-28' };
    const discovery = await call(modern('server/discover'), { headers });
    assert.equal(discovery.json.result.resultType, 'complete');
    assert.ok(discovery.json.result.supportedVersions.includes('2026-07-28'));
    const list = await call(modern('tools/list'), { headers });
    assert.deepEqual(
      list.json.result.tools.map(tool => tool.name),
      createReadTools(store).list.map(tool => tool.name),
    );
    for (const tool of list.json.result.tools) {
      assert.ok(tool.description);
      assert.equal(tool.inputSchema.additionalProperties, false);
      assert.equal(tool.annotations.readOnlyHint, true);
      assert.equal(tool.annotations.openWorldHint, false);
    }
    assert.equal((await call(rpc('tools/list'), { headers })).json.error.code, -32020);
    assert.equal(
      (await call(rpc('tools/list'), { headers: { 'mcp-protocol-version': '2099-01-01' } })).json.error.code,
      -32022,
    );
    assert.equal((await call({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
    assert.equal((await call(rpc('tools/list'), { method: 'GET' })).status, 405);
    assert.equal((await call(rpc('tools/list'), { method: 'DELETE' })).status, 405);
    assert.equal((await call(rpc('tools/list'), { headers: { accept: 'application/json' } })).status, 406);
    assert.equal((await call(rpc('tools/list'), { headers: { 'content-type': 'text/plain' } })).status, 415);
    assert.equal((await call(rpc('tools/list'), { raw: '{broken' })).json.error.code, -32700);
    assert.equal((await call([rpc('tools/list')])).json.error.code, -32600);
    assert.equal((await call(rpc('workspace/save'))).json.error.code, -32601);
    assert.equal((await call(rpc('tools/call', { name: 'sync' }))).json.error.code, -32602);
  }));

test('every tool has a safe synthetic response without provider calls or financial writes', async () =>
  workspace(async store => {
    store.cache.put('fx-latest', { date: '2026-11-05', rates: { EUR: '1', USD: '1.10' } });
    const before = store.backup.snapshot();
    const mcp = createMcp(store, loadConfig({ OLVOS_MCP: 'on' }));
    const { secret } = mcp.tokens.create({ name: 'Client' });
    const fields = {
      net_worth: 'history',
      accounts: 'accounts',
      holdings: 'holdings',
      transactions: 'rows',
      spending: 'categories',
      budgets: 'items',
      upcoming_bills: 'items',
      goals: 'goals',
      contribution_limits: 'limits',
      spending_events: 'events',
      market_signals: 'listings',
      cash_flow: 'months',
      spending_changes: 'categories',
      recurring_payments: 'items',
      cash_forecast: null,
      monthly_plan: null,
      net_worth_changes: 'incomplete',
      investment_performance: 'drivers',
      investment_income: 'largestPayers',
      investment_fees: 'bySource',
      portfolio_mix: 'assetClasses',
      fund_overlap: 'pairs',
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = () => {
      throw Error('MCP must not use the network');
    };
    try {
      for (const [name, field] of Object.entries(fields)) {
        const response = await request(mcp.handle, rpc('tools/call', { name, arguments: { currency: 'EUR' } }), {
          secret,
        });
        assert.equal(response.status, 200);
        assert.equal(response.json.result.isError, false, `${name}: ${response.text}`);
        const data = response.json.result.structuredContent;
        assert.equal(data.currency, 'EUR');
        if (field) assert.ok(Array.isArray(data[field]), name);
        assert.ok(Array.isArray(data.unknown));
        assert.deepEqual(JSON.parse(response.json.result.content[0].text), data);
        assert.ok(!response.text.includes(secret));
        assert.ok(!response.text.includes('credentials'));
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
    assert.deepEqual(store.backup.snapshot(), before);
    const calls = store.activity.list().filter(row => row.kind === 'mcp_tool_called');
    assert.equal(calls.length, Object.keys(fields).length);
    for (const entry of calls) assert.deepEqual(Object.keys(entry).sort(), ['at', 'kind', 'name', 'tool']);
    // A wrong argument is said in words a client can act on, without repeating what it sent.
    const wrong = await request(
      mcp.handle,
      rpc('tools/call', { name: 'cash_flow', arguments: { from: 'last SECRET' } }),
      { secret },
    );
    assert.equal(wrong.json.result.isError, true);
    assert.match(wrong.json.result.content[0].text, /from is a real day written YYYY-MM-DD/);
    assert.ok(!wrong.text.includes('SECRET'));
  }));

test('money respects ownership, debt, currency, splits, refunds and transfers, with explicit unknowns', async () =>
  workspace(async store => {
    const accounts = [
      { id: 'cash', name: 'Joint cash', kind: 'Cash', amount: '200.00', currency: 'USD', fx: '0.5', share: 50 },
      { id: 'debt', name: 'Loan', kind: 'Debt', amount: '10.00', currency: 'EUR', fx: '1' },
    ].map(account => ({ institution: 'Synthetic institution', asOf: '2026-11-01', fxDate: '2026-11-01', ...account }));
    const row = {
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
      accounts,
      transactions: [
        row,
        { ...row, id: 'transfer', splits: undefined, kind: 'Transfer', amount: '500.00' },
        {
          ...row,
          id: 'refund',
          splits: undefined,
          kind: 'Income',
          category: 'Groceries',
          amount: '4.00',
          refundOf: 'expense',
        },
      ],
    });
    store.cache.put('fx-latest', { date: '2026-11-05', rates: { EUR: '1', USD: '2' } });
    store.cache.put('snapshots', [{ date: '2026-10-31', month: '2026-10', accounts }]);
    const tools = createReadTools(store);
    assert.equal(tools.call('net_worth', {}).amount, '40.00');
    assert.equal(tools.call('net_worth', { from: '2026-10-01' }).history[0].amount, '40.00');
    // Month ends as the Overview reports them: October from its snapshot, later months rebuilt, nothing guessed.
    const worth = tools.call('net_worth', { from: '2026-10-01' });
    const october = worth.months.find(month => month.month === '2026-10');
    assert.deepEqual([october.amount, october.rebuilt, october.date], ['40.00', false, '2026-10-31']);
    assert.ok(worth.months.every(month => typeof month.amount === 'string'));
    assert.ok(!worth.unknown.some(note => /No net-worth history/.test(note)));
    assert.ok(
      tools
        .call('net_worth', { from: '2020-01-01', to: '2020-12-31' })
        .unknown.some(note => /No net-worth history/.test(note)),
    );
    // In pounds, with no rate for the pound: the months would leave every account out, so none has an amount.
    const pounds = tools.call('net_worth', { from: '2026-10-01', currency: 'GBP' });
    assert.ok(pounds.months.every(month => month.amount === null));
    assert.ok(pounds.unknown.some(note => /Monthly net worth is unknown: no exchange rate for/.test(note)));
    const account = tools.call('accounts', {}).accounts[0];
    assert.equal(account.balance, '200.00');
    assert.equal(account.ownedBalance, '100.00');
    assert.equal(account.reportingValue, '50.00');
    // Spending on the joint account counts at your half, as its balance does.
    const spending = tools.call('spending', { from: '2026-11-01', to: '2026-11-05' });
    assert.deepEqual(spending.categories, [
      { category: 'Groceries', amount: '6.50', currency: 'EUR' },
      { category: 'Housing', amount: '2.50', currency: 'EUR' },
    ]);
    const search = tools.call('transactions', { category: 'Housing', text: 'Synthetic', limit: 1 });
    assert.equal(search.total, 1);
    assert.equal(search.rows[0].amount, '40.00');
    assert.equal(search.rows[0].reportingValue, '20.00');
    const unknown = tools.call('net_worth', { currency: 'GBP' });
    assert.equal(unknown.amount, null);
    assert.ok(unknown.unknown.length);
    assert.equal(tools.call('budgets', { currency: 'GBP' }).spent, null);
    // Signals and tone: only what is already kept, for what is watched or held; nothing asked of anyone.
    const day = back => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
    assert.deepEqual(
      (({ listings, followed, notWorkedOut }) => ({ listings, followed, notWorkedOut }))(
        tools.call('market_signals', {}),
      ),
      {
        listings: [],
        followed: 0,
        notWorkedOut: 0,
      },
    );
    store.cache.put('watchlist-v1', {
      items: [
        { symbol: 'SYN', name: 'Synthetic Corp', addedOn: day(30) },
        { symbol: 'OLD', name: 'Old Synthetic', addedOn: day(30) },
        { symbol: 'NEW', name: 'Not worked out', addedOn: day(1) },
        { symbol: 'TONE', name: 'News only', addedOn: day(1) },
      ],
    });
    const side = (which, distance, since, settled = true) => ({ side: which, distance, since, settled });
    store.cache.put('listing-signals-v3', {
      SYN: {
        at: new Date().toISOString(),
        asOf: day(1),
        long: side('below', -3.4, day(3)),
        short: side('below', -6.1, day(20)),
        below: -21.4,
        fall: { depth: 20, reached: day(2) },
        reading: { label: 'sell', score: -0.6, buy: 1, sell: 4, neutral: 0 },
        month: -8.4,
      },
      OLD: {
        at: new Date().toISOString(),
        asOf: day(20),
        long: side('above', 4, day(21)),
        short: null,
        below: 0,
        fall: null,
      },
      STRANGER: {
        at: new Date().toISOString(),
        asOf: day(1),
        long: side('above', 9, day(2)),
        short: null,
        below: 0,
        fall: null,
      },
    });
    store.cache.put('news-tones-v1', {
      SYN: { lean: 'negative', score: -0.4, count: 4, date: day(1), at: new Date().toISOString() },
      OLD: { lean: 'positive', score: 0.5, count: 3, date: day(9), at: new Date().toISOString() },
      TONE: { lean: 'positive', score: 0.3, count: 5, date: day(0), at: new Date().toISOString() },
      STRANGER: { lean: 'positive', score: 0.9, count: 9, date: day(0), at: new Date().toISOString() },
    });
    const market = tools.call('market_signals', {});
    assert.deepEqual([market.followed, market.notWorkedOut], [4, 2]);
    // What changed this week first, then by name; no buy or sell verdict is passed on.
    assert.ok(market.listings.every(listing => !('technicalReading' in listing)));
    assert.deepEqual(market.listings, [
      {
        symbol: 'SYN',
        name: 'Synthetic Corp',
        asOf: day(1),
        stale: false,
        longTerm: { side: 'below', distancePercent: -3.4, since: day(3), settledCrossing: true },
        shortTerm: { side: 'below', distancePercent: -6.1, since: day(20), settledCrossing: true },
        belowYearHighPercent: -21.4,
        fallDepthPercent: 20,
        lastMonthPercent: -8.4,
        changedThisWeek: ['long', 'fall'],
        newsTone: { lean: 'negative', score: -0.4, headlines: 4, date: day(1) },
      },
      {
        // News read, signals not worked out yet: its tone is there, its signals are unknown (null), not left out.
        symbol: 'TONE',
        name: 'News only',
        asOf: null,
        stale: null,
        longTerm: null,
        shortTerm: null,
        belowYearHighPercent: null,
        fallDepthPercent: null,
        lastMonthPercent: null,
        changedThisWeek: [],
        newsTone: { lean: 'positive', score: 0.3, headlines: 5, date: day(0) },
      },
      {
        // Closes and a tone from weeks ago: shown as old, with nothing "this week" and no tone passed off as current.
        symbol: 'OLD',
        name: 'Old Synthetic',
        asOf: day(20),
        stale: true,
        longTerm: { side: 'above', distancePercent: 4, since: day(21), settledCrossing: true },
        shortTerm: null,
        belowYearHighPercent: 0,
        fallDepthPercent: null,
        lastMonthPercent: null,
        changedThisWeek: [],
        newsTone: null,
      },
    ]);
    // A saved spending event: its cost in the reporting currency, decimal strings, an unknown usual day as null.
    store.cache.put('events', {
      events: [{ id: 'e1', name: 'Synthetic trip', start: '2026-11-01', end: '2026-11-05', accountIds: [] }],
    });
    const trip = tools.call('spending_events', {}).events[0];
    assert.equal(trip.name, 'Synthetic trip');
    assert.equal(trip.spent, '9.00'); // your half of the split expense in EUR, less the confirmed refund
    assert.equal(trip.usualPerDay, null);
    assert.deepEqual(trip.categories, [
      { category: 'Groceries', amount: '6.50' },
      { category: 'Housing', amount: '2.50' },
    ]);
    const bills = tools.call('upcoming_bills', { currency: 'GBP' });
    assert.equal(bills.total, null);
    assert.ok(bills.unknown.length);
    store.cache.put('budgets', { currency: 'GBP', limits: { Groceries: '100.00' } });
    const budget = tools.call('budgets', { currency: 'EUR' });
    assert.equal(budget.limit, null);
    assert.ok(budget.unknown.length);
    for (const arguments_ of [
      { limit: 501 },
      { limit: 0 },
      { limit: 1.5 },
      { from: '2026-02-30' },
      { from: '2026-11-05', to: '2026-11-01' },
      { currency: 'invalid' },
      { text: null },
      { write: true },
    ]) {
      assert.throws(() => tools.call('transactions', arguments_));
    }
  }));

test('HTTP caps requests and complete responses, with no partial financial payload and a bounded rate', async () =>
  workspace(async store => {
    const seed = demoWorkspace();
    seed.accounts = Array.from({ length: 500 }, (_, index) => ({
      ...seed.accounts[0],
      id: `synthetic:${index}`,
      name: 'Synthetic '.repeat(12),
    }));
    seed.transactions = [];
    store.save(seed);
    const mcp = createMcp(store, loadConfig({ OLVOS_MCP: 'on' }));
    const { secret } = mcp.tokens.create({ name: 'Client' });
    const tooLarge = await request(mcp.handle, rpc('tools/call', { name: 'accounts' }), { secret });
    assert.ok(Buffer.byteLength(tooLarge.text) <= MCP_MAX_BYTES);
    assert.match(tooLarge.json.error.message, /size limit/);
    assert.ok(!tooLarge.json.result);
    const requestCap = await request(mcp.handle, rpc('tools/list'), { secret, raw: ' '.repeat(16 * 1024 + 1) });
    assert.equal(requestCap.status, 413);
    for (let index = 0; index < 58; index++) await request(mcp.handle, rpc('ping'), { secret });
    const limited = await request(mcp.handle, rpc('ping'), { secret });
    assert.equal(limited.status, 429);
    assert.equal(limited.headers['retry-after'], '60');
  }));
