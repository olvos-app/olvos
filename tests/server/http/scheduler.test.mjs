// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Background sync: global default, per-source override, off, cooldowns, and failures that don't stop others.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createHttp, defineConnector } from '../../../server/connectors/sdk.mjs';
import { createScheduler } from '../../../server/scheduler.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

const HOUR = 3_600_000;
const now = Date.parse('2026-10-29T12:00:00Z');
const ago = hours => new Date(now - hours * HOUR).toISOString();

function setup(connections, settings = {}) {
  const synced = [];
  const store = { sources: { list: () => connections }, cache: { get: () => settings } };
  const sources = {
    async sync({ connectionId }) {
      synced.push(connectionId);
      if (connectionId === 'broken') throw new Error('provider down');
      return { status: connectionId === 'unmapped' ? 'review' : 'synced' };
    },
  };
  let after = 0;
  const scheduler = createScheduler({ store, sources, now: () => now, afterSync: () => after++ });
  return { scheduler, synced, after: () => after };
}

test('sources sync when due: global default, own interval, off, not ready, cooling down', async () => {
  const { scheduler, synced, after } = setup([
    { id: 'due-daily', status: 'ready', lastAppliedAt: ago(25) },
    { id: 'fresh', status: 'ready', lastAppliedAt: ago(2) },
    { id: 'own-6h', status: 'ready', syncEvery: '6h', lastAppliedAt: ago(7) },
    { id: 'off', status: 'ready', syncEvery: 'off', lastAppliedAt: ago(100) },
    { id: 'expired', status: 'expired', lastAppliedAt: ago(100) },
    { id: 'cooling', status: 'ready', lastAppliedAt: ago(30), retryAfter: new Date(now + HOUR).toISOString() },
    { id: 'broken', status: 'ready', lastAppliedAt: ago(30) },
    { id: 'unmapped', status: 'ready', lastAppliedAt: ago(30) },
  ]);
  const results = await scheduler.tick();
  assert.deepEqual(synced.sort(), ['broken', 'due-daily', 'own-6h', 'unmapped']);
  assert.deepEqual(Object.fromEntries(results.map(r => [r.id, r.status])), {
    'due-daily': 'synced',
    'own-6h': 'synced',
    broken: 'error',
    unmapped: 'review',
  });
  assert.equal(after(), 1, 'categories are refreshed once after a pass with new data');
});

test('the global setting applies unless a source has its own; weekly and off', async () => {
  const { scheduler } = setup(
    [
      { id: 'a', status: 'ready', lastAppliedAt: ago(30) },
      { id: 'b', status: 'ready', syncEvery: 'daily', lastAppliedAt: ago(30) },
    ],
    { syncEvery: 'weekly' },
  );
  assert.equal(
    scheduler.nextSync({ id: 'a', status: 'ready', lastAppliedAt: ago(30) }),
    new Date(now - 30 * HOUR + 7 * 24 * HOUR).toISOString(),
  );
  assert.deepEqual(
    (await scheduler.tick()).map(r => r.id),
    ['b'],
  );
  assert.equal(setup([], { syncEvery: 'off' }).scheduler.nextSync({ status: 'ready', lastAppliedAt: ago(500) }), null);
});

test('work after the syncs that fails, as on a full disk, is logged and never ends the server', async () => {
  const logged = [];
  let ran = 0;
  const scheduler = createScheduler({
    store: {
      sources: { list: () => [{ id: 'a', status: 'ready', lastAppliedAt: ago(30) }] },
      cache: { get: () => ({}) },
    },
    sources: { sync: async () => ({ status: 'synced' }) },
    now: () => now,
    afterSync: () => {
      throw Error('database or disk is full');
    },
    afterTick: async () => {
      ran++;
      throw Error('database or disk is full');
    },
    log: event => logged.push(event),
  });
  assert.equal((await scheduler.tick()).length, 1);
  assert.equal((await scheduler.tick()).length, 1, 'and the next pass runs');
  assert.equal(ran, 2, 'one failure doesn’t skip the rest');
  assert.deepEqual(new Set(logged), new Set(['background_work_failed']));
});

/** The real source engine and scheduler over one synthetic provider, whose answer and clock the test sets. */
async function withProvider(fn, reach = undefined) {
  return withStore(async store => {
    let clock = now;
    const provider = { reads: 0, answer: () => Response.json({ accounts: ['one'] }) };
    const connector = defineConnector({
      id: 'synthetic',
      version: 1,
      name: 'Synthetic',
      category: 'bank',
      description: 'A synthetic provider.',
      provides: ['balances'],
      auth: { type: 'api-keys', fields: [{ name: 'key', label: 'Key', type: 'secret' }] },
      ...(reach ? { reach } : {}),
      async read(ctx) {
        provider.reads++;
        const http = createHttp({ provider: 'Synthetic', fetchImpl: ctx.fetch });
        const { accounts } = await http.json('https://synthetic.example/accounts');
        return {
          version: 1,
          fetchedAt: ctx.now().toISOString(),
          accounts: accounts.map(externalId => ({
            externalId,
            name: externalId,
            institution: 'Synthetic',
            kind: 'Cash',
            currency: 'EUR',
            amount: '10.00',
            asOf: ctx.now().toISOString().slice(0, 10),
          })),
          warnings: [],
        };
      },
    });
    store.save(emptyWorkspace());
    const sources = createSources(store, {
      connectors: new Map([['synthetic', connector]]),
      now: () => new Date(clock),
      fetchImpl: async () => provider.answer(),
    });
    const { id } = sources.connect({ providerId: 'synthetic', label: 'Synthetic', credentials: { key: 'synthetic' } });
    const preview = await sources.preview({ connectionId: id });
    await sources.apply({
      connectionId: id,
      previewId: preview.id,
      fxMode: 'auto',
      mappings: [{ externalAccountId: 'one', accountId: 'new' }],
    });
    provider.reads = 0;
    const scheduler = createScheduler({ store, sources, now: () => clock });
    /** Runs the passes of these hours, one every five minutes, and says at which minute each read came. */
    const run = async hours => {
      const from = clock;
      const at = [];
      for (; clock < from + hours * HOUR; clock += 5 * 60_000) {
        const before = provider.reads;
        await scheduler.tick();
        if (provider.reads > before) at.push((clock - from) / 60_000);
      }
      return at;
    };
    await fn({ store, sources, scheduler, provider, id, run, connection: () => store.sources.get(id) });
  });
}
const refuse = status => () => new Response('{}', { status });

test('a source that could not be reached is read again by itself, later each time, and then syncs as before', async () => {
  for (const fault of [refuse(503), refuse(429), () => Promise.reject(new TypeError('fetch failed'))]) {
    await withProvider(async ({ provider, run, connection, scheduler }) => {
      assert.deepEqual(await run(24), []);
      provider.answer = fault;
      assert.deepEqual(await run(24), [0, 15, 75, 315, 675, 1035, 1395]);
      assert.equal(connection().status, 'error');
      provider.answer = () => Response.json({ accounts: ['one'] });
      assert.deepEqual(await run(24), [315]);
      assert.deepEqual([connection().status, connection().lastError, connection().failedReads], ['ready', null, 0]);
      const last = Date.parse(connection().lastAppliedAt);
      assert.equal(Date.parse(scheduler.nextSync(connection())), last + 24 * HOUR);
    });
  }
});

test('a bank that allows four reads a day is never asked more often by the retries', async () =>
  withProvider(
    async ({ provider, run }) => {
      await run(24);
      provider.answer = refuse(502);
      assert.deepEqual(await run(24), [0, 360, 720, 1080]);
    },
    { days: 90, perDay: 4 },
  ));

test('refused keys, an answer nobody can read, an ended consent and a new account wait for a person', async () => {
  for (const [fault, status] of [
    [refuse(401), 'error'],
    [refuse(403), 'error'],
    [refuse(404), 'error'],
    [() => new Response('not json'), 'error'],
    [() => Response.json({ accounts: ['one', 'two'] }), 'ready'],
  ]) {
    await withProvider(async ({ provider, run, connection, scheduler }) => {
      await run(24);
      provider.answer = fault;
      assert.deepEqual(await run(72), [0]);
      assert.deepEqual([connection().status, scheduler.nextSync(connection())], [status, null]);
    });
  }
  await withProvider(async ({ store, provider, run, connection, scheduler }) => {
    store.sources.put({ ...connection(), consentExpiresAt: new Date(now + HOUR).toISOString() });
    assert.deepEqual(await run(72), []);
    assert.deepEqual([provider.reads, scheduler.nextSync(connection())], [0, null]);
  });
});

test('a read that could not be saved is not repeated on every pass', async () => {
  const connection = { id: 'unsaved', status: 'ready', lastAppliedAt: ago(48), lastFetchedAt: ago(1), lastError: 'x' };
  const { scheduler, synced } = setup([connection]);
  await scheduler.tick();
  assert.deepEqual(synced, []);
  assert.equal(scheduler.nextSync(connection), new Date(now + 23 * HOUR).toISOString());
});
