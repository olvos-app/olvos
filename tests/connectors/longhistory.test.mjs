// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Histories longer than one sync reads: each sync goes on from where the last one stopped, through the same engine a
// person's sync uses, until everything is kept.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { readInParts } from '../../server/connectors/lib/broker.mjs';
import { createSources } from '../../server/sources/sources.mjs';
import { createStore } from '../../server/storage/store.mjs';

const fx = { toEUR: async () => ({ fx: '1', fxDate: '2026-10-28', fxProvider: 'test' }) };
const json = body => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
const HOUR = 3_600_000;

/** Syncs `times` times, an hour apart, and says how many movements are kept after each. */
async function syncs({ providerId, credentials, respond, times }) {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-long-'));
  const store = createStore(dir);
  const real = Date.now;
  let at = Date.parse('2026-10-28T12:00:00Z');
  try {
    store.save({ version: 1, demo: false, accounts: [], transactions: [] });
    const sources = createSources(store, {
      fx,
      now: () => new Date(at),
      fetchImpl: async (url, options) => json(respond(new URL(url), options, at)),
    });
    // The connectors share one read between balances and history for a minute, by the real clock.
    Date.now = () => at;
    const { id } = sources.connect({ providerId, label: 'Long', credentials });
    const kept = [];
    for (let i = 0; i < times; i++) {
      const { status, preview } = await sources.sync({ connectionId: id });
      if (status === 'review') {
        await sources.apply({
          connectionId: id,
          previewId: preview.id,
          fxMode: 'auto',
          mappings: preview.snapshot.accounts.map(a => ({ externalAccountId: a.externalId, accountId: 'new' })),
        });
        await sources.details({ connectionId: id, refresh: true });
      }
      kept.push(store.history.records(store.sources.get(id).archiveId, 'activity').length);
      at += HOUR;
    }
    return { kept, coverage: store.sources.details(id).coverage };
  } finally {
    Date.now = real;
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test('Trading 212: a history of 1,500 deposits is kept whole after a few syncs', async () => {
  const deposits = Array.from({ length: 1500 }, (_, i) => ({
    reference: `d${i}`,
    type: 'DEPOSIT',
    dateTime: new Date(Date.parse('2026-10-01T00:00:00Z') - i * 6 * HOUR).toISOString(),
    amount: 10,
    currency: 'EUR',
  }));
  const { kept, coverage } = await syncs({
    providerId: 'trading212',
    credentials: { apiKey: 'synthetic-key-000001', apiSecret: 'synthetic-secret-000001' },
    times: 4,
    respond: url => {
      const path = url.pathname.replace('/api/v0/equity/', '');
      if (path === 'account/info') return { id: 1, currencyCode: 'EUR' };
      if (path === 'account/cash') return { total: 100, free: 100 };
      if (path === 'history/transactions') {
        const from = Number(url.searchParams.get('cursor') ?? 0);
        const more = from + 50 < deposits.length;
        return {
          items: deposits.slice(from, from + 50),
          nextPagePath: more ? `/api/v0/equity/history/transactions?limit=50&cursor=${from + 50}` : null,
        };
      }
      return path.startsWith('history/') ? { items: [], nextPagePath: null } : [];
    },
  });
  assert.deepEqual(kept, [600, 1150, 1500, 1500]);
  assert.equal(coverage.activityFrom, deposits.at(-1).dateTime.slice(0, 10));
});

test('Kraken: a ledger longer than one sync reads is finished by the next ones', async () => {
  const ledger = Array.from({ length: 700 }, (_, i) => [
    `L${i}`,
    {
      type: 'deposit',
      asset: 'ZUSD',
      amount: '10',
      fee: '0',
      time: Date.parse('2026-10-01T00:00:00Z') / 1000 - i * 3600,
    },
  ]);
  const { kept, coverage } = await syncs({
    providerId: 'kraken',
    credentials: { apiKey: 'synthetic-key-000001', apiSecret: Buffer.from('synthetic').toString('base64') },
    times: 4,
    respond: (url, options) => {
      if (url.pathname.endsWith('BalanceEx')) return { error: [], result: { ZUSD: { balance: '7000' } } };
      if (url.pathname.endsWith('Ticker')) return { error: [], result: { XXBTZUSD: { c: ['100000', '1'] } } };
      const form = new URLSearchParams(options.body);
      const end = Number(form.get('end') ?? Infinity);
      const rows = ledger.filter(([, e]) => e.time <= end);
      const from = Number(form.get('cursor') ?? 0);
      return {
        error: [],
        result: {
          ledger: Object.fromEntries(rows.slice(from, from + 50)),
          cursor: from + 50 < rows.length ? { next: String(from + 50) } : {},
        },
      };
    },
  });
  assert.equal(kept.at(-1), 700, kept.join(' '));
  assert.equal(coverage.historyComplete, true);
});

test('a read cut short keeps what it got, new rows never leave a hole, and the end is remembered', async () => {
  let rows = Array.from({ length: 10 }, (_, i) => 100 - i);
  const saved = new Set();
  let failAt = null;
  const page = async cursor => {
    if (cursor === failAt) throw Error('Too many requests');
    const list = rows.filter(id => cursor === undefined || id < cursor);
    return { rows: list.slice(0, 2), next: list.length > 2 ? list[1] : null };
  };
  let state = { resume: null, complete: false };
  const sync = async left => {
    const read = await readInParts({ page, isSaved: id => saved.has(id), ...state, budget: { left } });
    for (const id of read.items) saved.add(id);
    state = { resume: read.next ?? null, complete: read.next === null };
    return read;
  };
  failAt = 97;
  assert.equal((await sync(9)).error.message, 'Too many requests');
  assert.equal(saved.size, 4);
  failAt = null;
  // More new rows than one sync reads: the hole between them and the saved ones is read next.
  rows = [...Array.from({ length: 8 }, (_, i) => 108 - i), ...rows];
  await sync(2);
  for (let i = 0; i < 4; i++) await sync(4);
  assert.deepEqual(
    [...saved].sort((a, b) => b - a),
    rows,
  );
  assert.equal(state.complete, true);
  const { items } = await sync(4);
  assert.equal(items.length, 2, 'nothing new: one page');
});
