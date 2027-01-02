// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One request, file, page or source, however large or odd, never holds up or stops the server for everyone else.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { test } from 'node:test';

import { eventSpending } from '../../../server/cashflow/events.mjs';
import { applyEdits } from '../../../server/cashflow/recurring.mjs';
import { fromHistory } from '../../../server/connectors/lib/rebuilt.mjs';
import { signingKey } from '../../../server/connectors/lib/signingkey.mjs';
import { readBody } from '../../../server/http/body.mjs';
import { createLive } from '../../../server/markets/live.mjs';
import { readPage } from '../../../server/markets/pricefeeds.mjs';
import { createScheduler } from '../../../server/scheduler.mjs';
import { withStore } from '../../lib/store.mjs';

const pem = key => key.export({ type: 'pkcs8', format: 'pem' });

test('a bill saved with a day far in the past or beyond the year 9999 is worked out at once', () => {
  const options = { currency: 'EUR', rates: { EUR: '1' }, today: '2026-06-05', transactions: [], accounts: [] };
  const bill = { id: 'm', name: 'Rent', amount: '10.00', currency: 'EUR', cadence: 'weekly', category: null };
  const started = Date.now();
  for (const start of ['0001-01-07', '9999-12-31']) {
    applyEdits({ items: [] }, { edits: {}, manual: [{ ...bill, start }] }, options);
  }
  assert.ok(Date.now() - started < 1000);
});

test('an event counts what is tagged with its name whenever it was paid', () => {
  const account = { id: 'a', kind: 'Cash', currency: 'EUR', amount: '0.00' };
  const paid = (id, date, tags) => ({
    id,
    accountId: 'a',
    date,
    amount: '10.00',
    kind: 'Expense',
    category: 'Travel',
    description: id,
    ...(tags && { tags }),
  });
  const rows = [
    paid('early', '2025-01-02', ['Trip']),
    paid('there', '2026-03-02'),
    paid('late', '2026-09-01', ['trip ']),
  ];
  const event = { name: 'Trip', start: '2026-03-01', end: '2026-03-05' };
  const { spent, count } = eventSpending(event, rows, [account], { rates: { EUR: '1' }, today: '2026-12-01' });
  assert.deepEqual([spent, count], [30, 3]);
});

test('thousands of splits over thousands of buys are refused instead of worked through', () => {
  const entry = (n, extra) => ({ externalId: `${n}`, date: '2025-01-01', symbol: 'AAA', amount: '0', ...extra });
  const activities = [
    ...Array.from({ length: 5000 }, (_, n) => entry(n, { kind: 'TradeOpen', quantity: '1', amount: '-1' })),
    ...Array.from({ length: 5000 }, (_, n) => entry(`s${n}`, { kind: 'Adjustment', split: true, quantity: '1' })),
  ];
  assert.throws(() => fromHistory({ activities }, { currency: 'EUR' }), /too many splits/);
});

test('only the kind of private key a provider gives out is used for signing', () => {
  const rsa = bits => pem(generateKeyPairSync('rsa', { modulusLength: bits }).privateKey);
  const ec = curve => pem(generateKeyPairSync('ec', { namedCurve: curve }).privateKey);
  assert.equal(signingKey(rsa(2048), 'rsa').asymmetricKeyType, 'rsa');
  assert.equal(signingKey(ec('P-256'), 'ec').asymmetricKeyType, 'ec');
  for (const [text, type] of [
    [rsa(1024), 'rsa'],
    [ec('P-521'), 'ec'],
    [ec('P-256'), 'rsa'],
    [`${rsa(2048)}${' '.repeat(20_000)}`, 'rsa'],
  ]) {
    assert.throws(() => signingKey(text, type), /Not a key of this kind/);
  }
});

test('a request is refused past its own size, and frees its place for the next', async () => {
  const body = size => Readable.from([Buffer.alloc(size, 'a')]);
  await assert.rejects(readBody(body(11), 10), { status: 413 });
  assert.equal(await readBody(body(10), 10), 'a'.repeat(10));
  // Together they hold more than the server reads at once; the one that goes over is told to come back.
  const open = Array.from({ length: 5 }, () => {
    const stream = new Readable({ read() {} });
    stream.push(Buffer.alloc(50_000_000));
    return { stream, read: readBody(stream, 60_000_000).then(String, error => error.status) };
  });
  await new Promise(resolve => setTimeout(resolve, 50));
  for (const { stream } of open) stream.push(null);
  const answers = await Promise.all(open.map(o => o.read));
  assert.ok(answers.includes(503));
  assert.equal(await readBody(body(10), 10), 'a'.repeat(10));
});

test('a price page is read away from the server, which goes on when one takes too long', async () => {
  const feed = { selector: '#price', dateSelector: '#day' };
  const page = '<p id="price">12.50</p><time id="day"> 2026-11-04 </time>';
  assert.deepEqual(await readPage(page, feed), { price: '12.50', date: '2026-11-04' });
  assert.deepEqual(await readPage('<p>none</p>', { selector: '#price' }), { price: null, date: null });
  await assert.rejects(readPage(page, feed, { timeout: 0 }), /takes too long/);
});

test('live prices: one person’s pages are limited, and a page that left is never written to', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  class Feed extends EventTarget {
    readyState = 1;
    send() {}
    close() {}
  }
  const live = createLive({ WebSocketImpl: Feed });
  const open = person => {
    const req = new EventEmitter();
    const res = Object.assign(new EventEmitter(), {
      written: [],
      writeHead: status => (res.status = status),
      write: text => res.written.push(text),
      end: () => (res.writableEnded = true),
    });
    live.stream(req, res, 'BTC-USD', person);
    return { req, res };
  };
  const pages = Array.from({ length: 8 }, () => open('sam'));
  assert.equal(open('sam').res.status, 429);
  assert.equal(open('alex').res.status, 200);
  const [first] = pages;
  first.res.end();
  const before = first.res.written.length;
  t.mock.timers.tick(60_000);
  assert.equal(first.res.written.length, before);
  assert.ok(pages[1].res.written.includes(': ping\n\n'));
  assert.equal(open('sam').res.status, 200, 'the place of the page that left is free again');
});

test('a source that never answers doesn’t hold up the others, the backups or the alerts', async () => {
  const last = '2026-10-01T00:00:00Z';
  const connections = ['stuck', 'fine'].map(id => ({ id, status: 'ready', lastAppliedAt: last }));
  const asked = [];
  let finish;
  const store = {
    sources: { list: () => connections, get: id => connections.find(c => c.id === id) },
    cache: { get: () => ({}) },
  };
  const sources = {
    sync({ connectionId }) {
      asked.push(connectionId);
      if (connectionId === 'fine') return Promise.resolve({ status: 'synced' });
      return new Promise(resolve => (finish = resolve));
    },
  };
  let sorted = 0;
  let ticks = 0;
  const scheduler = createScheduler({
    store,
    sources,
    patience: 20,
    afterSync: () => sorted++,
    afterTick: () => ticks++,
  });
  assert.deepEqual(
    (await scheduler.tick()).map(r => r.status),
    ['slow', 'synced'],
  );
  assert.deepEqual([sorted, ticks], [1, 1]);
  await scheduler.tick();
  assert.deepEqual(asked, ['stuck', 'fine', 'fine'], 'one still going is not started again');
  finish({ status: 'synced' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sorted, 3, 'what it brought is sorted when it ends');
  await scheduler.tick();
  assert.equal(asked.filter(id => id === 'stuck').length, 2);
});

test('what anyone can repeat never pushes the rest out of the activity record', () =>
  withStore(store => {
    store.activity.record('restored');
    store.activity.record('source-added', { person: 'Sam', personId: 'sam' });
    for (let i = 0; i < 1300; i++) store.activity.record('sign-in-failed', { from: 'x' });
    for (let i = 0; i < 400; i++) store.activity.record('exported', { person: 'Alex', personId: 'alex' });
    const kept = store.activity.list(1000);
    const count = kind => kept.filter(e => e.kind === kind).length;
    assert.deepEqual(['restored', 'source-added', 'sign-in-failed', 'exported'].map(count), [1, 1, 300, 300]);
  }));
