// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Every answer carries the security headers, and an internal error says nothing of its cause.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createHandler } from '../../../server/http/handler.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { client } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const call = (handler, method, path, body) =>
  client(handler)(path, { method, body, host: '127.0.0.1:5173', ip: '127.0.0.1' });

test('responses carry security headers; internal errors are not leaked', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-hardening-'));
  const store = createStore(dir);
  const original = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);
  try {
    const handler = createHandler(store);
    const ok = await call(handler, 'GET', '/api/workspace');
    assert.equal(ok.headers['x-content-type-options'], 'nosniff');
    assert.equal(ok.headers['x-frame-options'], 'DENY');
    assert.equal(ok.headers['referrer-policy'], 'no-referrer');
    // Voice questions need the microphone on this page; `microphone=()` blocks it whatever the browser allows.
    assert.match(ok.headers['permissions-policy'], /microphone=\(self\)/);
    assert.match(ok.headers['permissions-policy'], /camera=\(\), .*geolocation=\(\)/);

    const invalid = await call(handler, 'POST', '/api/workspace/replace', {
      confirm: 'REPLACE',
      workspace: { version: 1, demo: false, accounts: 'nope' },
    });
    assert.equal(invalid.status, 400);
    assert.match(JSON.parse(invalid.text).error, /Invalid workspace/);
    store.accounts = () => {
      throw new TypeError("Cannot read properties of undefined (reading 'secretThing')");
    };
    const crashed = await call(handler, 'GET', '/api/workspace');
    assert.equal(crashed.status, 500);
    assert.doesNotMatch(crashed.text, /secretThing/);
    assert.equal(logged.length, 1);
  } finally {
    console.error = original;
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('while the assistant is awaited the connection shows signs of life, and none after the answer', () =>
  withStore(async store => {
    let finish;
    const assistant = {
      ask: async (_input, emit) => {
        await new Promise(resolve => (finish = resolve));
        emit({ type: 'text', delta: 'Done.' });
        return { threadId: 'synthetic', reply: { role: 'assistant', text: 'Done.' } };
      },
    };
    const server = createServer(createHandler(store, null, undefined, undefined, undefined, { assistant, aliveMs: 5 }));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/assistant/ask`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/x-ndjson' },
        body: JSON.stringify({ question: 'Synthetic?' }),
      });
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let text = '';
      while (text.length < 3) text += (await reader.read()).value;
      assert.match(text, /^\n+$/, 'only empty lines, which the page skips');
      finish();
      for (let part = await reader.read(); !part.done; part = await reader.read()) text += part.value;
      const events = text
        .split('\n')
        .filter(Boolean)
        .map(line => JSON.parse(line).type);
      assert.deepEqual(events, ['text', 'done']);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  }));
