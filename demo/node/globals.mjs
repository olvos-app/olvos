// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What the server expects to find on its own: Buffer and process. Nothing in the demo may reach the network, so a source
// or a key tried here goes nowhere; the exchange rates taken when the website was built answer in the rate service's place.
/* global DEMO_RATES */
import ENGINE_FILE from '@sqlite.org/sqlite-wasm/sqlite3.wasm?url';
import { Buffer } from 'buffer/';

const ENGINE = new URL(ENGINE_FILE, self.location.href);

const toString = Buffer.prototype.toString;
Buffer.prototype.toString = function (encoding, ...rest) {
  if (encoding !== 'base64url') return toString.call(this, encoding, ...rest);
  return toString.call(this, 'base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const from = Buffer.from;
Buffer.from = (value, encoding, ...rest) =>
  encoding === 'base64url'
    ? from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
    : from(value, encoding, ...rest);

globalThis.Buffer = Buffer;
globalThis.global = globalThis;
globalThis.process = { env: {}, argv: [], platform: 'demo', versions: {}, memoryUsage: () => ({ rss: 0 }) };

/** The rate service's answer, from the rates built in: today's, or a range of days when the address names one. */
function rates(url) {
  const { origin, pathname, searchParams } = new URL(url);
  if (!DEMO_RATES || origin + pathname !== DEMO_RATES.service) return null;
  const [from, to] = [searchParams.get('from'), searchParams.get('to')];
  if (!from) return DEMO_RATES.latest;
  return searchParams
    .get('quotes')
    .split(',')
    .flatMap(quote =>
      DEMO_RATES.days
        .map((date, i) => ({ date, base: 'EUR', quote, rate: DEMO_RATES.past[quote]?.[i] }))
        .filter(row => row.rate && row.date >= from && row.date <= to),
    );
}

const ownFile = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (url, options) => {
  // The database engine is a file of the demo itself.
  if (String(url) === String(ENGINE)) return ownFile(url, options);
  const known = rates(url);
  if (known) return Response.json(known);
  throw new TypeError('The demo has no network.');
};
