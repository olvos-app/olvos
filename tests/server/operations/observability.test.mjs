// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Logs and metrics never carry personal data, and the metrics and health addresses keep their rules.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadConfig } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { clean, createLogger, scrub } from '../../../server/operations/log.mjs';
import { createMetrics, metricsAllowed } from '../../../server/operations/metrics.mjs';
import { createScheduler } from '../../../server/scheduler.mjs';
import { withStore } from '../../lib/store.mjs';

const lines = () => {
  const out = [];
  return { out, write: line => out.push(line) };
};

test('nothing sensitive survives: secrets, account numbers, emails, tokens in URLs', () => {
  const text = scrub(
    'Failed for XX16 0000 0000 0000 0001 2345 678 user@example.com Bearer abc.def https://x.test/a?api_key=hunter2&x=1 4111111111111111 SYNTHETICKEY0123456789ABCDEFGHIJKLMNOP',
  );
  for (const leak of ['XX16', 'user@example.com', 'abc.def', 'hunter2', '4111111111111111', 'SYNTHETICKEY']) {
    assert.ok(!text.includes(leak), leak);
  }
  assert.match(text, /x=1/);
});

test('fields: sensitive names are dropped, whatever their value, and objects never pass through', () => {
  const out = clean({
    password: 'x',
    apiKey: 'x',
    amount: '12.00',
    balance: 1,
    description: 'COFFEE',
    accountName: 'Mine',
    status: 500,
    route: '/api/x',
    data: { amount: 1 },
  });
  assert.deepEqual(out, {
    password: '[redacted]',
    apiKey: '[redacted]',
    amount: '[redacted]',
    balance: '[redacted]',
    description: '[redacted]',
    accountName: '[redacted]',
    status: 500,
    route: '/api/x',
    data: '[omitted]',
  });
});

test('errors keep what’s needed to debug, scrubbed', () => {
  const out = clean({ error: new TypeError('bad value for user@example.com') });
  assert.equal(out.error.name, 'TypeError');
  assert.equal(out.error.message, 'bad value for [email]');
  assert.ok(out.error.stack);
});

test('a request id stays readable, so a report can be matched to its log line', () => {
  const id = '3f2b8c1e-9d4a-4e6f-8b7a-1c2d3e4f5a6b';
  assert.equal(clean({ requestId: id }).requestId, id);
});

test('levels and formats', () => {
  const sink = lines();
  const now = () => new Date('2026-10-31T10:00:00Z');
  const log = createLogger({ level: 'warn', format: 'json', write: sink.write, now });
  log.info('quiet');
  log.warn('loud', { status: 500 });
  assert.equal(sink.out.length, 1);
  assert.deepEqual(JSON.parse(sink.out[0]), {
    time: '2026-10-31T10:00:00.000Z',
    level: 'warn',
    event: 'loud',
    status: 500,
  });
  const human = lines();
  createLogger({ write: human.write, now }).info('started', { version: '1.0.0' });
  assert.equal(human.out[0], '10:00:00 INFO  started version=1.0.0');
  assert.equal(log.enabled('debug'), false);
});

test('metrics: valid Prometheus text, and only fixed patterns as labels', () => {
  const metrics = createMetrics({ version: '1.2.3', now: () => 5000, started: 0 });
  metrics.request({ method: 'POST', route: '/api/cashflow', status: 200, seconds: 0.02 });
  metrics.request({ method: 'POST', route: '/api/cashflow', status: 200, seconds: 3 });
  metrics.sync({ provider: 'etoro', result: 'synced' });
  metrics.sync({ provider: 'etoro', result: 'error' });
  const text = metrics.render({ olvos_database_bytes: { help: 'Size.', value: 42 } });
  assert.match(text, /olvos_build_info\{version="1\.2\.3"\} 1/);
  assert.match(text, /olvos_uptime_seconds 5/);
  assert.match(text, /olvos_http_requests_total\{method="POST",route="\/api\/cashflow",status="200"\} 2/);
  assert.match(text, /duration_seconds_bucket\{route="\/api\/cashflow",le="0\.025"\} 1/);
  assert.match(text, /duration_seconds_bucket\{route="\/api\/cashflow",le="\+Inf"\} 2/);
  assert.match(text, /olvos_source_syncs_total\{provider="etoro",result="error"\} 1/);
  assert.match(text, /olvos_source_last_sync_timestamp_seconds\{provider="etoro"\} 5/);
  assert.match(text, /olvos_database_bytes 42/);
});

test('the metrics token: needed, exact, and at least 16 characters', () => {
  assert.equal(metricsAllowed('', 'Bearer x'), false);
  assert.equal(metricsAllowed('a-long-synthetic-token', 'Bearer wrong'), false);
  assert.equal(metricsAllowed('a-long-synthetic-token', undefined), false);
  assert.equal(metricsAllowed('a-long-synthetic-token', 'Bearer a-long-synthetic-token'), true);
  // A header of nothing but spaces is refused at once, however long.
  const started = performance.now();
  for (let i = 0; i < 5; i++) {
    assert.equal(metricsAllowed('a-long-synthetic-token', `Bearer ${'\t'.repeat(16000)}\n`), false);
  }
  assert.ok(performance.now() - started < 500);
  assert.throws(() => loadConfig({ OLVOS_METRICS_TOKEN: 'short' }), /16/);
  assert.throws(() => loadConfig({ OLVOS_LOG_LEVEL: 'loud' }), /LOG_LEVEL/);
  assert.equal(loadConfig({ OLVOS_LOG_FORMAT: 'json' }).logFormat, 'json');
});

function fake(url, headers = {}) {
  const res = { statusCode: 200, headers: {}, body: '', listeners: {} };
  res.setHeader = (k, v) => (res.headers[k.toLowerCase()] = v);
  res.writeHead = (status, h = {}) => {
    res.statusCode = status;
    for (const [k, v] of Object.entries(h)) res.setHeader(k, v);
  };
  res.once = (event, fn) => (res.listeners[event] = fn);
  res.end = text => {
    res.body = text ?? '';
    res.listeners.finish?.();
  };
  return [{ method: 'GET', url, headers: { host: '127.0.0.1:5173', ...headers }, socket: {} }, res];
}

test('health, metrics and request ids over HTTP', async () => {
  await withStore(async (store, dir) => {
    const sink = lines();
    const config = { ...loadConfig({ DATA_DIR: dir, OLVOS_METRICS_TOKEN: 'a-long-synthetic-token' }) };
    const logger = createLogger({ level: 'debug', format: 'json', write: sink.write });
    const handler = createHandler(store, null, undefined, undefined, config, {
      logger,
      metrics: createMetrics({ version: '9.9.9' }),
    });
    const get = async (url, headers) => {
      const [req, res] = fake(url, headers);
      await handler(req, res);
      return res;
    };
    assert.equal((await get('/healthz')).body, 'ok');
    assert.equal((await get('/readyz')).statusCode, 200);
    assert.equal((await get('/metrics')).statusCode, 401);
    const scrape = await get('/metrics', { authorization: 'Bearer a-long-synthetic-token' });
    assert.equal(scrape.statusCode, 200);
    assert.match(scrape.body, /olvos_build_info\{version="9\.9\.9"\} 1/);
    assert.match(scrape.body, /olvos_http_requests_total\{method="GET",route="\/healthz",status="200"\} 1/);
    assert.equal((await get('/healthz', { 'x-request-id': 'trace-12345' })).headers['x-request-id'], 'trace-12345');
    assert.notEqual((await get('/healthz', { 'x-request-id': 'bad id\n' })).headers['x-request-id'], 'bad id\n');
    // A made-up address never becomes a label of its own, also under a prefix the app answers.
    for (const path of ['/api/auth/made-up', '/api/auth/login/x', '/api/release/x', '/api/auth/__proto__']) {
      await get(path);
    }
    const { body } = await get('/metrics', { authorization: 'Bearer a-long-synthetic-token' });
    assert.ok(!/made-up|login\/x|release\/x|proto/.test(body), 'only known addresses');
    assert.match(body, /route="\/api\/other"/);
    await get('/healthz?token=hunter2');
    assert.ok(!sink.out.join('\n').includes('hunter2'), 'query strings never reach the log');
    const off = createHandler(store, null, undefined, undefined, { ...config, metricsToken: '' }, { logger });
    const [req, res] = fake('/metrics', { authorization: 'Bearer a-long-synthetic-token' });
    await off(req, res);
    assert.equal(res.statusCode, 404, 'off without a token');
  });
});

test('a slow request is logged at info with its route and duration, a quick one only at debug', async () => {
  await withStore(async (store, dir) => {
    const config = loadConfig({ DATA_DIR: dir });
    const slow = lines();
    const slowHandler = createHandler(store, null, undefined, undefined, config, {
      logger: createLogger({ level: 'info', format: 'json', write: slow.write }),
      slowMs: 0,
    });
    const [req, res] = fake('/healthz');
    await slowHandler(req, res);
    const line = slow.out.map(text => JSON.parse(text)).find(entry => entry.event === 'slow_request');
    assert.ok(line, 'a request over the threshold is logged');
    assert.equal(line.route, '/healthz');
    assert.equal(typeof line.ms, 'number');
    const quick = lines();
    const quickHandler = createHandler(store, null, undefined, undefined, config, {
      logger: createLogger({ level: 'info', format: 'json', write: quick.write }),
    });
    const [req2, res2] = fake('/healthz');
    await quickHandler(req2, res2);
    assert.ok(!quick.out.some(text => text.includes('slow_request')), 'a quick request is not a slow one');
  });
});

test('background syncs report each result', async () => {
  const seen = [];
  const store = {
    sources: { list: () => [{ id: 'c', providerId: 'etoro', status: 'ready', lastAppliedAt: '2020-01-01T00:00:00Z' }] },
    cache: { get: () => null },
  };
  const sources = { sync: async () => ({ status: 'synced' }) };
  await createScheduler({ store, sources, report: r => seen.push(r) }).tick();
  assert.deepEqual(seen, [{ provider: 'etoro', result: 'synced' }]);
});
