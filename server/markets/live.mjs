// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Live crypto prices from Coinbase's public ticker while a coin is open on Markets; only the pair's name is sent. One
// upstream connection serves every open page and closes when the last one leaves.
const FEED = 'wss://ws-feed.exchange.coinbase.com';
/** The price service's crypto symbols are Coinbase's pairs too: BTC-USD, ETH-EUR. */
export const PAIR = /^[A-Z0-9]{2,10}-(USD|EUR|GBP|USDC|USDT)$/;
const MAX_PAIRS = 20;
const MAX_CLIENTS = 50;
/** Open at once for one person: a page or two on each of their devices. */
const MAX_EACH = 8;
const HEARTBEAT_MS = 25_000;
/** A last price older than this isn't given to a page that opens: it would pass for live. */
const LAST_FOR_MS = 60_000;

/** A ticker message → { pair, price, open, at }, or null for anything else or anything odd. */
export function normalizeTicker(message) {
  if (message?.type !== 'ticker' || typeof message.product_id !== 'string') return null;
  const price = Number(message.price);
  if (!Number.isFinite(price) || price <= 0) return null;
  const open = Number(message.open_24h);
  return {
    pair: message.product_id,
    price,
    open: Number.isFinite(open) && open > 0 ? open : null,
    at:
      typeof message.time === 'string' && Number.isFinite(Date.parse(message.time))
        ? message.time
        : new Date().toISOString(),
  };
}

export function createLive({
  WebSocketImpl = globalThis.WebSocket,
  enabled = () => true,
  now = () => Date.now(),
  throttle = 1000,
} = {}) {
  const each = new Map(); // person → how many streams they have open
  const pairs = new Map(); // pair → { clients: Set<res>, last, sentAt }
  let socket = null;
  let open = false;
  let retry = null;
  let wait = 5000;

  const send = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const message = (type, ids) => socket?.send(JSON.stringify({ type, product_ids: ids, channels: ['ticker'] }));

  function connect() {
    if (socket || !WebSocketImpl) return;
    socket = new WebSocketImpl(FEED);
    socket.onopen = () => {
      open = true;
      wait = 5000;
      if (pairs.size) message('subscribe', [...pairs.keys()]);
    };
    socket.onmessage = event => {
      let data;
      try {
        data = JSON.parse(String(event.data));
      } catch {
        return;
      }
      // The feed names a pair it doesn't trade in its error: tell that page, and stop asking for it.
      if (data?.type === 'error') {
        // Whole words: BTC-USDT refused says nothing about BTC-USD.
        const named = new Set(String(data.reason ?? data.message ?? '').split(/[^A-Z0-9-]+/));
        for (const [pair, entry] of pairs) {
          if (!named.has(pair)) continue;
          for (const res of entry.clients) {
            send(res, 'unavailable', { pair });
            res.end();
          }
          pairs.delete(pair);
        }
        closeWhenIdle();
        return;
      }
      const tick = normalizeTicker(data);
      const entry = tick && pairs.get(tick.pair);
      if (!entry) return;
      entry.last = tick;
      if (now() - entry.sentAt < throttle) return; // at most one update a second per pair
      entry.sentAt = now();
      for (const res of entry.clients) send(res, 'price', tick);
    };
    socket.onclose = () => {
      socket = null;
      open = false;
      // Dropped while pages still watch: try again, waiting longer each time, up to a minute.
      if (pairs.size && !retry) {
        retry = setTimeout(() => {
          retry = null;
          connect();
        }, wait);
        retry.unref?.();
        wait = Math.min(wait * 2, 60_000);
      }
    };
    socket.onerror = () => {};
  }

  /** Nobody watches any more: the connection goes, and so does a reconnect still waiting. */
  function closeWhenIdle() {
    if (pairs.size) return;
    clearTimeout(retry);
    retry = null;
    socket?.close();
  }

  function leave(pair, res) {
    const entry = pairs.get(pair);
    if (!entry) return;
    entry.clients.delete(res);
    if (entry.clients.size) return;
    pairs.delete(pair);
    if (open) message('unsubscribe', [pair]);
    closeWhenIdle();
  }

  /** Server-sent events for one pair: `price` as it changes, `unavailable` when the feed doesn't trade it. */
  function stream(req, res, symbol, person = null) {
    const pair = String(symbol ?? '').toUpperCase();
    const refuse = (status, error) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error }));
    };
    if (!PAIR.test(pair)) return refuse(400, 'Live prices need a coin pair quoted in USD, EUR, GBP, USDC or USDT.');
    if (!enabled()) return refuse(409, 'Prices are turned off in Settings.');
    const clients = [...pairs.values()].reduce((n, e) => n + e.clients.size, 0);
    if (clients >= MAX_CLIENTS || (!pairs.has(pair) && pairs.size >= MAX_PAIRS)) {
      return refuse(429, 'Too many live prices open.');
    }
    if ((each.get(person) ?? 0) >= MAX_EACH) return refuse(429, 'Too many live prices open.');
    each.set(person, (each.get(person) ?? 0) + 1);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    res.write(': live\n\n');
    let entry = pairs.get(pair);
    if (!entry) {
      entry = { clients: new Set(), last: null, sentAt: 0 };
      pairs.set(pair, entry);
      if (open) message('subscribe', [pair]);
    }
    entry.clients.add(res);
    if (entry.last && now() - Date.parse(entry.last.at) < LAST_FOR_MS) send(res, 'price', entry.last);
    connect();
    let left = false;
    const gone = () => {
      if (left) return;
      left = true;
      clearInterval(heartbeat);
      if (each.get(person) > 1) each.set(person, each.get(person) - 1);
      else each.delete(person);
      leave(pair, res);
    };
    // Written only while the page still listens: a write after the end would stop the server.
    const heartbeat = setInterval(
      () => (res.writableEnded || res.destroyed ? gone() : res.write(': ping\n\n')),
      HEARTBEAT_MS,
    );
    heartbeat.unref?.();
    req.on('close', gone);
    res.on?.('close', gone);
    res.on?.('error', gone);
  }

  return { stream, watching: () => [...pairs.keys()] };
}
