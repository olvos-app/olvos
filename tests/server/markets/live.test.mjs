// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Live prices over one shared feed: odd messages ignored, updates paced, and closed with the last page.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';

import { createLive, normalizeTicker } from '../../../server/markets/live.mjs';

// A stand-in for the exchange feed: records what's sent and lets the test push messages.
function fakeFeed() {
  const sockets = [];
  class FakeSocket {
    constructor(url) {
      this.url = url;
      this.sent = [];
      this.closed = false;
      sockets.push(this);
    }
    send(text) {
      this.sent.push(JSON.parse(text));
    }
    close() {
      this.closed = true;
      this.onclose();
    }
    open() {
      this.onopen?.();
    }
    push(message) {
      this.onmessage?.({ data: JSON.stringify(message) });
    }
  }
  return { FakeSocket, sockets };
}
// A page's connection: what was written, and a way to close it.
function page() {
  const req = new EventEmitter();
  const res = { status: null, headers: null, body: '', ended: false };
  res.writeHead = (status, headers) => Object.assign(res, { status, headers });
  res.write = text => (res.body += text);
  res.end = text => Object.assign(res, { ended: true, body: res.body + (text ?? '') });
  const events = () =>
    res.body
      .split('\n\n')
      .filter(block => block.startsWith('event:'))
      .map(block => ({ event: block.match(/^event: (\w+)/)[1], data: JSON.parse(block.match(/data: (.*)$/m)[1]) }));
  return { req, res, events };
}
const tick = (pair, price, extra = {}) => ({
  type: 'ticker',
  product_id: pair,
  price: String(price),
  open_24h: '100',
  time: '2026-11-03T12:00:00Z',
  ...extra,
});

test('ticker messages become prices; anything odd is ignored', () => {
  assert.deepEqual(normalizeTicker(tick('BTC-EUR', 101.5)), {
    pair: 'BTC-EUR',
    price: 101.5,
    open: 100,
    at: '2026-11-03T12:00:00Z',
  });
  assert.equal(normalizeTicker({ type: 'heartbeat' }), null);
  assert.equal(normalizeTicker(tick('BTC-EUR', 'abc')), null);
  assert.equal(normalizeTicker(tick('BTC-EUR', -1)), null);
});

test('one feed connection serves every page, sends at most one update a second, and closes when the last page leaves', () => {
  const { FakeSocket, sockets } = fakeFeed();
  let clock = 0;
  const live = createLive({ WebSocketImpl: FakeSocket, now: () => clock });
  const a = page();
  const b = page();
  live.stream(a.req, a.res, 'btc-eur');
  live.stream(b.req, b.res, 'BTC-EUR');
  assert.equal(sockets.length, 1);
  assert.equal(a.res.headers['Content-Type'], 'text/event-stream');
  sockets[0].open();
  assert.deepEqual(sockets[0].sent, [{ type: 'subscribe', product_ids: ['BTC-EUR'], channels: ['ticker'] }]);

  clock = 1000;
  sockets[0].push(tick('BTC-EUR', 101));
  clock = 1500;
  sockets[0].push(tick('BTC-EUR', 102)); // within the second: kept, not sent
  clock = 2100;
  sockets[0].push(tick('BTC-EUR', 103));
  assert.deepEqual(
    a.events().map(e => e.data.price),
    [101, 103],
  );
  assert.deepEqual(
    b.events().map(e => e.data.price),
    [101, 103],
  );

  const c = page();
  live.stream(c.req, c.res, 'BTC-EUR');
  assert.equal(c.events()[0].data.price, 103);

  a.req.emit('close');
  b.req.emit('close');
  assert.equal(sockets[0].closed, false, 'one page still watches');
  c.req.emit('close');
  assert.equal(sockets[0].closed, true);
  assert.deepEqual(live.watching(), []);
});

test('a page that opens during an outage is not given a price from before it', () => {
  const { FakeSocket, sockets } = fakeFeed();
  const traded = Date.parse('2026-11-03T12:00:00Z');
  let clock = traded + 1000;
  const live = createLive({ WebSocketImpl: FakeSocket, now: () => clock });
  const first = page();
  live.stream(first.req, first.res, 'BTC-EUR');
  sockets[0].open();
  sockets[0].push(tick('BTC-EUR', 101));
  const soon = page();
  live.stream(soon.req, soon.res, 'BTC-EUR');
  assert.equal(soon.events()[0].data.price, 101);
  clock = traded + 5 * 60_000;
  const late = page();
  live.stream(late.req, late.res, 'BTC-EUR');
  assert.deepEqual(late.events(), []);
});

test('a pair the feed doesn’t trade is reported to its page; bad symbols and prices off are refused', () => {
  const { FakeSocket, sockets } = fakeFeed();
  const live = createLive({ WebSocketImpl: FakeSocket });
  const a = page();
  live.stream(a.req, a.res, 'NOPE-EUR');
  sockets[0].open();
  sockets[0].push({ type: 'error', message: 'Failed to subscribe', reason: 'NOPE-EUR is not a valid product' });
  assert.deepEqual(a.events(), [{ event: 'unavailable', data: { pair: 'NOPE-EUR' } }]);
  assert.equal(a.res.ended, true);
  assert.equal(sockets[0].closed, true, 'nobody watches any more');
  a.req.emit('close');

  const bad = page();
  live.stream(bad.req, bad.res, 'AAPL');
  assert.equal(bad.res.status, 400);
  assert.match(bad.res.body, /USDC or USDT/);
  const off = page();
  createLive({ WebSocketImpl: FakeSocket, enabled: () => false }).stream(off.req, off.res, 'BTC-EUR');
  assert.equal(off.res.status, 409);
});

test('a refused pair leaves the others streaming, also one whose name begins the same', () => {
  const { FakeSocket, sockets } = fakeFeed();
  const live = createLive({ WebSocketImpl: FakeSocket });
  const kept = page();
  const refused = page();
  live.stream(kept.req, kept.res, 'BTC-USD');
  live.stream(refused.req, refused.res, 'BTC-USDT');
  sockets[0].open();
  sockets[0].push({ type: 'error', message: 'Failed to subscribe', reason: 'BTC-USDT is not a valid product' });
  assert.deepEqual([refused.res.ended, kept.res.ended], [true, false]);
  assert.deepEqual([live.watching(), sockets[0].closed], [['BTC-USD'], false]);
  kept.req.emit('close');
  assert.equal(sockets[0].closed, true);
});
