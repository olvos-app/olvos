// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Closing a browser test's context stays within its deadline and never hides a failed teardown.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { closeTestContext } from '../browser/browser-lifecycle.mjs';

function context(close = async () => {}) {
  const calls = [];
  return {
    calls,
    pages: () => [{ unrouteAll: async options => calls.push(['page routes', options]) }],
    unrouteAll: async options => calls.push(['context routes', options]),
    close: async options => {
      calls.push(['close', options]);
      await close();
    },
  };
}

test('browser cleanup removes routes without waiting for handlers and closes the context', async () => {
  const browser = context();
  await closeTestContext(browser);
  assert.deepEqual(browser.calls, [
    ['page routes', { behavior: 'ignoreErrors' }],
    ['context routes', { behavior: 'ignoreErrors' }],
    ['close', { reason: 'Browser test finished; cancel requests and live streams.' }],
  ]);
});

test('browser cleanup reports a stalled close within its own deadline', async () => {
  const browser = context(() => new Promise(() => {}));
  await assert.rejects(closeTestContext(browser, 25), /Browser context cleanup exceeded 25ms during context.close/);
});

test('browser cleanup still starts closing when route removal stalls', async () => {
  const browser = context();
  browser.unrouteAll = () => new Promise(() => {});
  await assert.rejects(closeTestContext(browser, 25), /Browser context cleanup exceeded 25ms during route removal/);
  assert.equal(browser.calls.at(-1)[0], 'close');
});

test('browser cleanup closes the context even if removing routes fails', async () => {
  const browser = context();
  const failure = new Error('Synthetic route removal failure');
  browser.unrouteAll = async () => {
    throw failure;
  };
  await assert.rejects(closeTestContext(browser), failure);
  assert.equal(browser.calls.at(-1)[0], 'close');
});

test('browser cleanup surfaces close errors instead of masking a failed teardown', async () => {
  const failure = new Error('Synthetic context close failure');
  await assert.rejects(
    closeTestContext(
      context(async () => {
        throw failure;
      }),
    ),
    failure,
  );
});
