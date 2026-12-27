// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Signed APIs: the fixtures refuse a request whose signature is missing, wrong or made for another request, so a
// connector that signs badly can't pass its tests.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { connectors } from '../../server/connectors/index.mjs';

// `headers`, `query` and `body`: what must be there and right. `signs`: what else the signature covers.
const SIGNED = {
  binance: { query: ['signature', 'timestamp'], signs: 'query' },
  bitget: { headers: ['ACCESS-SIGN', 'ACCESS-TIMESTAMP', 'ACCESS-PASSPHRASE'], signs: 'query' },
  bitstamp: { headers: ['X-Auth-Signature', 'X-Auth-Nonce', 'X-Auth-Timestamp', 'X-Auth-Version'], signs: 'query' },
  bybit: { headers: ['X-BAPI-SIGN', 'X-BAPI-TIMESTAMP', 'X-BAPI-RECV-WINDOW'], signs: 'query' },
  coinbase: { headers: ['Authorization'] },
  cryptocom: { body: ['sig', 'nonce', 'id'] },
  gate: { headers: ['SIGN', 'Timestamp'], signs: 'query' },
  kraken: { headers: ['API-Sign'], signs: 'form' },
  kucoin: { headers: ['KC-API-SIGN', 'KC-API-TIMESTAMP', 'KC-API-PASSPHRASE'], signs: 'query' },
  okx: { headers: ['OK-ACCESS-SIGN', 'OK-ACCESS-TIMESTAMP', 'OK-ACCESS-PASSPHRASE'], signs: 'query' },
  snaptrade: { headers: ['Signature'], query: ['timestamp'], signs: 'query' },
};

/** The request with one part taken out, then changed, for each part; and with something added to what is signed. */
function* tampered({ url, options }, { headers = [], query = [], body = [], signs }) {
  for (const value of [undefined, 'invalid']) {
    const how = value ?? 'missing';
    for (const name of headers) {
      yield [`${name} ${how}`, url, { ...options, headers: { ...options.headers, [name]: value } }];
    }
    for (const name of query) {
      const u = new URL(url);
      if (value) u.searchParams.set(name, value);
      else u.searchParams.delete(name);
      yield [`${name} ${how}`, u, options];
    }
    for (const name of body) {
      yield [
        `${name} ${how}`,
        url,
        { ...options, body: JSON.stringify({ ...JSON.parse(options.body), [name]: value }) },
      ];
    }
  }
  if (signs === 'query') yield ['a query added', `${url}${String(url).includes('?') ? '&' : '?'}added=1`, options];
  if (signs === 'form') yield ['a form field added', url, { ...options, body: `${options.body}&added=1` }];
}

for (const [id, parts] of Object.entries(SIGNED)) {
  test(`${id} signs every private request, and its fixture refuses one that was changed`, async () => {
    const { fetch, fields, prices } = await import(`./${id}.fixture.mjs`);
    const sent = [];
    const ctx = {
      credentials: { ...fields, userId: 'olvos-synthetic', userSecret: 'synthetic-snaptrade-user-secret' },
      now: () => new Date('2026-10-28T12:00:00Z'),
      previous: null,
      fetch: async (url, options = {}) => {
        const isSigned =
          (parts.headers ?? []).some(name => options.headers?.[name]) ||
          (parts.query ?? []).some(name => new URL(url).searchParams.has(name)) ||
          Boolean(parts.body);
        const answer = await fetch(url, options);
        // Prices are public, so a signature sent along isn't looked at.
        if (isSigned && !prices?.test(new URL(url).pathname)) {
          assert.equal(answer.status, 200, `${url} is signed as documented`);
          sent.push({ url, options });
        }
        return answer;
      },
    };
    await connectors.get(id).read(ctx);
    assert.ok(sent.length > 0);
    for (const request of sent) {
      for (const [what, url, options] of tampered(request, parts)) {
        assert.equal((await fetch(url, options)).status, 401, `${what}: ${new URL(url).pathname}`);
      }
    }
  });
}
