// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The figures are wired once: the pages, MCP, REST and the assistant answer from the same services, and what answers
// outside the pages holds only the read tools.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { test } from 'node:test';

import { createAccessTokens } from '../../../server/access/accesstokens.mjs';
import { createReadTools } from '../../../server/assistant/readtools.mjs';
import { loadConfig } from '../../../server/config.mjs';
import { createLogger } from '../../../server/operations/log.mjs';
import { createMetrics } from '../../../server/operations/metrics.mjs';
import { createServices } from '../../../server/services.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { withStore } from '../../lib/store.mjs';

const TOOLS = [
  'accounts',
  'budgets',
  'cash_flow',
  'cash_forecast',
  'contribution_limits',
  'fund_overlap',
  'goals',
  'holdings',
  'investment_fees',
  'investment_income',
  'investment_performance',
  'market_signals',
  'monthly_plan',
  'net_worth',
  'net_worth_changes',
  'portfolio_mix',
  'recurring_payments',
  'spending',
  'spending_changes',
  'spending_events',
  'transactions',
  'upcoming_bills',
];

const send = async (handle, { url, method, secret, body }) => {
  const req = Object.assign(Readable.from(body ? [JSON.stringify(body)] : []), {
    url,
    method,
    socket: { remoteAddress: '127.0.0.1' },
    headers: {
      host: '127.0.0.1',
      authorization: `Bearer ${secret}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
  });
  let text = '';
  await handle(req, { setHeader() {}, writeHead() {}, end: value => (text = String(value ?? '')) });
  return JSON.parse(text);
};

/** The server's services over the sample, with a stand-in model that asks for the tool in `model.name`. */
async function withServices(run) {
  const original = globalThis.fetch;
  const model = { name: null, told: null };
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), 'http://127.0.0.1:11434/v1/chat/completions', 'only the stand-in model is asked');
    const last = JSON.parse(init.body).messages.at(-1);
    if (last.role === 'tool') {
      model.told = JSON.parse(last.content);
      return Response.json({ choices: [{ message: { content: 'Done.' } }] });
    }
    const call = { id: 'c1', type: 'function', function: { name: model.name, arguments: '{"currency":"EUR"}' } };
    return Response.json({ choices: [{ message: { content: null, tool_calls: [call] } }] });
  };
  try {
    await withStore(async store => {
      store.save(demoWorkspace());
      const services = createServices(store, {
        sources: null,
        fx: {},
        config: loadConfig({ OLVOS_API: 'on', OLVOS_MCP: 'on', OLVOS_PRICES: 'off', OLVOS_LOGOS: 'off' }),
        logger: createLogger({ level: 'error', write() {} }),
        meter: createMetrics(),
      });
      services.assistant.configure({ id: 'ollama', model: 'synthetic', active: true });
      const { secret } = createAccessTokens(store).create({ name: 'Reader', scopes: ['mcp', 'read'] });
      const ask = {
        async rest(name) {
          const url = `/api/v1/${name.replaceAll('_', '-')}?currency=EUR`;
          const { data, unknown, meta } = await send(services.rest.handle, { url, method: 'GET', secret });
          return { currency: meta.currency, ...data, unknown };
        },
        async mcp(name) {
          const params = { name, arguments: { currency: 'EUR' } };
          const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params };
          return (await send(services.mcp.handle, { url: '/mcp', method: 'POST', secret, body })).result
            .structuredContent;
        },
        async assistant(name) {
          Object.assign(model, { name, told: null });
          await services.assistant.ask({ question: 'What do my figures say?' });
          return model.told;
        },
      };
      await run({ services, ask });
    });
  } finally {
    globalThis.fetch = original;
  }
}

test('MCP, REST and the assistant give the same answer for every read tool, and ask no provider', () =>
  withServices(async ({ services, ask }) => {
    assert.deepEqual(services.readTools.list.map(tool => tool.name).sort(), TOOLS);
    for (const name of TOOLS) {
      const expected = JSON.parse(JSON.stringify(services.readTools.call(name, { currency: 'EUR' })));
      for (const [who, read] of Object.entries(ask)) assert.deepEqual(await read(name), expected, `${who}: ${name}`);
    }
  }));

test('all three answer from the services the pages use, not from copies of them', () =>
  withServices(async ({ services, ask }) => {
    const list = services.goals.list;
    let asked = 0;
    services.goals.list = (...args) => {
      asked++;
      return list(...args);
    };
    for (const read of Object.values(ask)) await read('goals');
    assert.equal(asked, 3);
  }));

test('the read tools hold a list and a way to call one of it, nothing else', () =>
  withStore(async store => {
    const tools = createReadTools(store);
    assert.deepEqual(Object.keys(tools).sort(), ['call', 'list']);
    assert.ok(Object.isFrozen(tools));
    assert.throws(() => tools.call('analytics', {}));
  }));

test('only figures.mjs builds the services that work out figures', async () => {
  const folder = new URL('../../../server/', import.meta.url);
  const built =
    /(?<!function )\bcreate(?:Analytics|Allocation|Budgets|Events|Goals|Limits|NetWorthChanges|PlannedTransfers|Recurring|Snapshots)\(/;
  const found = [];
  for (const file of await readdir(folder, { recursive: true })) {
    if (file.endsWith('.mjs') && built.test(await readFile(new URL(file, folder), 'utf8'))) found.push(file);
  }
  assert.deepEqual(found, ['figures.mjs']);
});
