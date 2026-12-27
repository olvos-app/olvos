// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One job for each key: shared while it runs and once it is done, started afresh after it failed.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { onceEach } from '../../src/lib/onceEach.mjs';

test('everyone asking for one key shares one job', async () => {
  const started = [];
  const image = onceEach(async key => (started.push(key), `image of ${key}`));
  assert.deepEqual(await Promise.all([image('a'), image('a'), image('b')]), ['image of a', 'image of a', 'image of b']);
  await image('a');
  assert.deepEqual(started, ['a', 'b']);
});

test('a job that failed is tried again the next time it is asked for', async () => {
  let online = false;
  const image = onceEach(async () => {
    if (!online) throw Error('offline');
    return 'image';
  });
  await assert.rejects(image('a'), /offline/);
  online = true;
  assert.equal(await image('a'), 'image');
});
