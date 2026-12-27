// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The watchlist holds symbols and names only, validates every write, and travels in the export and the backup.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createWatchlist, validateWatchlist, WATCHLIST_KEY } from '../../../server/markets/watchlist.mjs';
import { fullExport } from '../../../server/storage/export.mjs';
import { withStore } from '../../lib/store.mjs';

test('add, no duplicates, remove, bounds, and presence in the export and backup', async () => {
  await withStore(store => {
    const watchlist = createWatchlist(store, { today: () => '2026-11-07' });
    assert.deepEqual(watchlist.list(), { items: [] });
    const added = watchlist.add({
      symbol: 'exon.de',
      name: 'Example Overnight Rate ETF',
      kind: 'ETF',
      exchange: 'XETRA',
      currency: 'EUR',
    });
    assert.deepEqual(added.items, [
      {
        symbol: 'EXON.DE',
        name: 'Example Overnight Rate ETF',
        kind: 'ETF',
        exchange: 'XETRA',
        currency: 'EUR',
        addedOn: '2026-11-07',
      },
    ]);
    assert.equal(watchlist.add({ symbol: 'EXON.DE', name: 'again' }).items.length, 1, 'no duplicate');
    watchlist.add({ symbol: 'BTC-USD' });
    assert.deepEqual(
      watchlist.list().items.map(item => item.symbol),
      ['BTC-USD', 'EXON.DE'],
      'newest first',
    );
    assert.equal(watchlist.remove('exon.de').items.length, 1);
    for (const bad of [{ symbol: 'bad symbol' }, { symbol: '' }, { symbol: 'x'.repeat(40) }, null, 'EXON']) {
      assert.throws(
        () => watchlist.add(bad),
        error => error.status === 400,
      );
    }
    for (let i = 0; i < 49; i++) watchlist.add({ symbol: `S${i}` });
    assert.throws(() => watchlist.add({ symbol: 'ONEMORE' }), /up to 50/);
    assert.equal(fullExport(store).watchlist.items.length, 50);
    assert.ok(store.backup.snapshot(true).cache.some(row => row.id === WATCHLIST_KEY));
    assert.throws(
      () => validateWatchlist({ items: [{ symbol: 'A', name: 'a', addedOn: 'yesterday' }] }),
      /Invalid watchlist/,
    );
    assert.throws(
      () => validateWatchlist({ items: [{ symbol: 'A', name: 'a', addedOn: '2026-01-01', amount: '1' }] }),
      /Invalid watchlist/,
    );
    store.cache.put(WATCHLIST_KEY, { items: 'broken' });
    assert.deepEqual(watchlist.list(), { items: [] }, 'a corrupt row reads as empty');
  });
});
