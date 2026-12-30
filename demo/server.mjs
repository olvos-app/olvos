// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The demo's server: Olvos's own request handler and store, over SQLite in memory, answering messages from the page
// (demo/main.ts) instead of HTTP.
import './node/globals.mjs';

import init from '@sqlite.org/sqlite-wasm';

import { useSqlite } from './node/sqlite.mjs';

/** What the app's own sample leaves for a person to set, so no card of the demo is empty. */
const inYears = years => `${new Date().getFullYear() + years}-06-30`;
const STARTING = [
  [
    'budgets/save',
    { currency: 'EUR', limits: { Groceries: '320', Travel: '180', 'Food & drink': '120', Utilities: '130' } },
  ],
  [
    'goals/save',
    { name: 'Six months of spending', target: '10000', currency: 'EUR', date: inYears(1), accountIds: ['cash'] },
  ],
  ['goals/save', { name: 'New kitchen', target: '15000', currency: 'EUR', date: inYears(2), accountIds: ['rev'] }],
];

const started = (async () => {
  useSqlite(await init());
  const [{ createStore }, { createHandler, DEFAULT_CONFIG }] = await Promise.all([
    import('../server/storage/store.mjs'),
    import('../server/http/handler.mjs'),
  ]);
  const handler = createHandler(createStore('/demo'), undefined, undefined, undefined, {
    ...DEFAULT_CONFIG,
    logos: true,
  });
  for (const [path, body] of STARTING) {
    const saved = await send(handler, {
      method: 'POST',
      url: `/api/${path}`,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (saved.status !== 200) throw Error(`The demo's own ${path} was refused.`);
  }
  return handler;
})();

/** What would take a visitor's own data, keys or addresses: refused here too, whatever the page offers. */
const CLOSED =
  /^\/api\/(access-tokens|assistant\/(ask|configure|models|signal)|backups|erase|household|import|market-providers|mcp\/tokens|notifications|receipts\/(allow|read)|sources\/(?!details$)|statements|workspace\/reset)/;
const REFUSAL = 'The live demo leaves this out. To use it with your own data, install Olvos.';

async function answer(asked) {
  if (asked.method === 'POST' && CLOSED.test(asked.url.split('?')[0])) {
    const refused = new Blob([JSON.stringify({ error: REFUSAL })]);
    return { status: 403, headers: { 'content-type': 'application/json' }, body: refused };
  }
  return send(await started, asked);
}

/** One request as Node would give it, and the answer the handler writes, whole. */
async function send(handler, { method, url, headers, body }) {
  const kept = {};
  const chunks = [];
  let ended;
  const done = new Promise(resolve => (ended = resolve));
  const request = {
    method,
    url,
    headers: { ...headers, host: 'localhost' },
    socket: { remoteAddress: '127.0.0.1' },
    on() {},
    async *[Symbol.asyncIterator]() {
      if (body) yield body;
    },
  };
  const response = {
    statusCode: 200,
    setHeader: (name, value) => (kept[name.toLowerCase()] = String(value)),
    getHeader: name => kept[name.toLowerCase()],
    removeHeader: name => delete kept[name.toLowerCase()],
    writeHead(status, more = {}) {
      this.statusCode = status;
      for (const [name, value] of Object.entries(more)) this.setHeader(name, value);
      return this;
    },
    write: chunk => chunks.push(chunk) > 0,
    end(chunk) {
      if (chunk !== undefined) chunks.push(chunk);
      ended();
    },
    on() {},
  };
  await handler(request, response);
  await done;
  return { status: response.statusCode, headers: kept, body: new Blob(chunks) };
}

self.onmessage = async ({ data }) => {
  try {
    self.postMessage({ id: data.id, ...(await answer(data)) });
  } catch {
    const body = new Blob([JSON.stringify({ error: 'The demo couldn’t start in this browser.' })]);
    self.postMessage({ id: data.id, status: 500, headers: { 'content-type': 'application/json' }, body });
  }
};
