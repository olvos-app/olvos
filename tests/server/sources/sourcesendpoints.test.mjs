// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Sync all, source by source: a read that finds access withdrawn says the source needs signing in again.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { sourcesEndpoints } from '../../../server/endpoints/sources.mjs';

test('a source whose access was withdrawn at the bank comes back as needing sign-in, not as a fault to retry', async () => {
  const connections = [
    { id: 'bank', label: 'Bank', status: 'ready' },
    { id: 'broker', label: 'Broker', status: 'ready' },
  ];
  const sources = {
    list: () => ({ connections }),
    sync: async ({ connectionId }) => {
      if (connectionId === 'bank') {
        connections[0] = { ...connections[0], status: 'expired' };
        throw new Error('Your bank access has expired. Reconnect to approve access again.');
      }
      throw new Error('Could not read this source.');
    },
  };
  const { post } = sourcesEndpoints({
    sources,
    store: { sources: { get: () => null } },
    psu: () => undefined,
    categories: { apply: () => {} },
    autoCategory: { run: async () => {} },
    notifications: { tick: async () => {} },
  });
  const { results } = await post['/api/sources/sync-all']({}, {});
  assert.deepEqual(
    results.map(r => [r.id, r.status]),
    [
      ['bank', 'expired'],
      ['broker', 'error'],
    ],
  );
});
