// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The check for a newer release: off by default, once a day, and small answers only.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createUpdateCheck, isNewer } from '../../../server/operations/updates.mjs';
import { createStore } from '../../../server/storage/store.mjs';

test('versions compare as numbers; anything unusual is never newer', () => {
  assert.equal(isNewer('0.2.0', '0.1.0'), true);
  assert.equal(isNewer('v0.10.0', '0.9.9'), true);
  assert.equal(isNewer('0.1.0', '0.1.0'), false);
  assert.equal(isNewer('0.0.9', '0.1.0'), false);
  assert.equal(isNewer('1.0.0-beta', '0.1.0'), false);
  assert.equal(isNewer(null, '0.1.0'), false);
});

test('off by default: nothing is asked; on: at most once a day, and only a newer release is shown', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'olvos-updates-'));
  const store = createStore(dir);
  try {
    let calls = 0;
    const fetchImpl = async () => {
      calls++;
      return Response.json({ tag_name: 'v0.2.0', html_url: 'https://github.com/olvos-app/olvos/releases/tag/v0.2.0' });
    };
    const off = createUpdateCheck(store, { current: '0.1.0', fetchImpl });
    await off.check();
    assert.equal(calls, 0);
    assert.deepEqual(off.status(), { current: '0.1.0', enabled: false, checkedAt: null });

    let time = Date.parse('2026-11-09T10:00:00Z');
    const on = createUpdateCheck(store, { enabled: true, current: '0.1.0', fetchImpl, now: () => new Date(time) });
    await on.check();
    await on.check();
    assert.equal(calls, 1, 'once a day');
    assert.equal(on.status().latest, '0.2.0');
    assert.match(on.status().url, /releases\/tag\/v0\.2\.0$/);
    time += 25 * 3600_000;
    await on.check();
    assert.equal(calls, 2);
    // Already on the latest: nothing to say.
    assert.equal(createUpdateCheck(store, { enabled: true, current: '0.2.0', fetchImpl }).status().latest, undefined);
    // No answer is said as such, never as "up to date".
    const offline = createUpdateCheck(store, {
      enabled: true,
      current: '0.2.0',
      fetchImpl: async () => {
        throw Error('offline');
      },
      now: () => new Date(time + 86_400_000 + 1),
    });
    await offline.check();
    assert.equal(offline.status().failed, true);
    // Refusals, rate limits and server errors are failed looks too; 404 just means no release yet.
    let day = 2;
    for (const [status, failed] of [
      [403, true],
      [429, true],
      [500, true],
      [404, undefined],
    ]) {
      const answer = createUpdateCheck(store, {
        enabled: true,
        current: '0.2.0',
        fetchImpl: async () => new Response('{}', { status }),
        now: () => new Date(time + day++ * 86_400_000 + 2),
      });
      await answer.check();
      assert.equal(answer.status().failed, failed, String(status));
    }
    // A successful answer without a usable release version is a failed look as well.
    for (const body of [
      JSON.stringify({}),
      JSON.stringify({ tag_name: 'release-1' }),
      JSON.stringify({ tag_name: 5 }),
      'not json',
    ]) {
      const answer = createUpdateCheck(store, {
        enabled: true,
        current: '0.2.0',
        fetchImpl: async () => new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } }),
        now: () => new Date(time + day++ * 86_400_000 + 2),
      });
      await answer.check();
      assert.equal(answer.status().failed, true, body);
    }
    time += day * 86_400_000;
    // A link anywhere else is not passed on.
    const elsewhere = createUpdateCheck(store, {
      enabled: true,
      current: '0.1.0',
      fetchImpl: async () => Response.json({ tag_name: 'v0.3.0', html_url: 'https://example.com/olvos' }),
      now: () => new Date(time + 3 * 86_400_000),
    });
    await elsewhere.check();
    assert.equal(elsewhere.status().url, null);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an answer far larger than a release note is not read', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'olvos-updates-'));
  const store = createStore(dir);
  try {
    const fetchImpl = async () => Response.json({ tag_name: 'v9.0.0', body: 'x'.repeat(2_000_000) });
    const check = createUpdateCheck(store, { enabled: true, current: '0.1.0', fetchImpl });
    await check.check();
    assert.equal(check.status().latest, undefined);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
