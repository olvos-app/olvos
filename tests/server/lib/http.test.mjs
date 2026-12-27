// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reading an outside answer: size limits by bytes, and errors that never quote the body.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getJSON, readText } from '../../../server/lib/http.mjs';

const streamed = (parts, headers = {}) => {
  let pulled = 0;
  const body = new ReadableStream({
    pull(controller) {
      if (pulled === parts.length) return controller.close();
      controller.enqueue(new TextEncoder().encode(parts[pulled++]));
    },
  });
  return { response: new Response(body, { headers }), pulled: () => pulled };
};

test('reads a body within its limit', async () => {
  assert.equal(await readText(new Response('{"ok":true}'), 100), '{"ok":true}');
  assert.equal(await readText(new Response('héllo'), 6), 'héllo');
});

test('refuses a declared size over the limit without reading the body', async () => {
  const { response, pulled } = streamed(['a'.repeat(10)], { 'content-length': '500' });
  await assert.rejects(readText(response, 100, 'too big'), { message: 'too big' });
  assert.equal(pulled(), 0);
});

test('stops reading once the stream passes the limit', async () => {
  const { response, pulled } = streamed(Array(50).fill('x'.repeat(10)));
  await assert.rejects(readText(response, 25), { message: 'Response too large.' });
  assert.ok(pulled() < 10, `read ${pulled()} parts`);
});

test('measures bytes, not characters', async () => {
  await assert.rejects(readText(new Response('ééé'), 5));
});

test('a stand-in with only text() is read and measured', async () => {
  assert.equal(await readText({ text: async () => 'abc' }, 3), 'abc');
  await assert.rejects(readText({ text: async () => 'abcd' }, 3, 'over'), { message: 'over' });
  assert.equal(await readText({}, 3), '');
});

test('a JSON answer is read; a refusal says why, with its status', async () => {
  const answering = (body, status) => async () => new Response(body, { status });
  const read = (body, status = 200) => getJSON(answering(body, status), 'https://api.example.com', { limit: 100 });
  assert.deepEqual(await read('{"ok":true}'), { ok: true });
  await assert.rejects(read('{}', 401), { message: 'The key was refused.', status: 401 });
  await assert.rejects(read('{}', 402), { message: 'Rate limit reached.', status: 402 });
  await assert.rejects(read('{}', 429), { message: 'Rate limit reached.', status: 429 });
  await assert.rejects(read('{}', 404), { message: 'Unavailable (404).', status: 404 });
});

test('a reply that isn’t JSON is never quoted in the error', async () => {
  const fetchImpl = async () => new Response('token-shown-by-the-service is not JSON');
  await assert.rejects(getJSON(fetchImpl, 'https://api.example.com', { limit: 100 }), {
    message: 'Unexpected answer.',
    status: 200,
  });
});
