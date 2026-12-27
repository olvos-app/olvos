// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Mono: a read stops at its page limit and says so.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { default as mono } from '../../server/connectors/mono/index.mjs';
import * as fixture from './mono.fixture.mjs';

test('a source that stops at its page limit says so', async () => {
  let pages = 0;
  const read = await mono.read({
    credentials: { ...fixture.fields, accounts: ['mono-acc-1'] },
    now: () => new Date('2026-10-28T12:00:00Z'),
    fetch: async (url, options) => {
      if (!new URL(url).pathname.endsWith('/transactions')) return fixture.fetch(url, options);
      pages++;
      const next = 'https://api.withmono.com/v2/accounts/mono-acc-1/transactions?page=2';
      return new Response(JSON.stringify({ data: [], meta: { paging: { next } } }));
    },
  });
  assert.equal(pages, 20);
  assert.match(read.warnings.join(' '), /more transactions than one sync reads: some may be missing/);
});
