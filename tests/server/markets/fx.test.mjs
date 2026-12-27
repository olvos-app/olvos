// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reference exchange rates: conversion both ways, refused rate sets, and keeping them fresh.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createFX, normalizeRates } from '../../../server/markets/fx.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { convertMinor } from '../../../shared/core/currency.mjs';
import { metrics } from '../../../shared/core/domain.mjs';
import { ratesFixture } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';
import { flush } from '../../lib/until.mjs';
test('cross currency conversion preserves direction, fractions and zero-decimal precision', () => {
  const rates = { EUR: '1', USD: '1.2', GBP: '0.8', CHF: '0.9', JPY: '160' };
  assert.equal(convertMinor('120.00', 'USD', 'EUR', rates), 10000n);
  assert.equal(convertMinor('120.00', 'USD', 'GBP', rates), 8000n);
  assert.equal(convertMinor('1.00', 'EUR', 'JPY', rates), 160n);
  assert.equal(convertMinor('-0.01', 'EUR', 'JPY', rates), -2n);
  assert.equal(convertMinor('0.01', 'USD', 'USD', null), 1n);
  assert.throws(() => convertMinor('10.00', 'EUR', 'USD', null));
  const w = {
    accounts: [{ id: 'a', kind: 'Investments', currency: 'USD', amount: '120.00', fx: '0.5' }],
    transactions: [],
  };
  assert.equal(metrics(w, '2026', { currency: 'GBP', rates }).netWorth, 80);
  assert.equal(metrics(w, '2026').netWorth, 60);
});
test('ECB rate sets require valid consistent dates, supported currencies and positive values', () => {
  const rows = ratesFixture();
  assert.equal(normalizeRates(rows).rates.USD, '1.2');
  assert.equal(Object.keys(normalizeRates(rows.slice(0, 3)).rates).length, 4, 'a partial set is usable');
  assert.throws(() => normalizeRates(rows.slice(1)), /incomplete/);
  assert.throws(() => normalizeRates([{ ...rows[0], quote: 'XXX' }]));
  assert.throws(() => normalizeRates(rows.map((r, i) => (i ? r : { ...r, rate: 0 }))));
  assert.throws(() => normalizeRates(rows.map((r, i) => (i ? r : { ...r, date: '2099-01-01' }))));
  assert.throws(() => normalizeRates([...rows.slice(0, 3), rows[0]]));
});
test('automatic FX caches, reports staleness and inverts the reference quote correctly', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-fx-')),
    store = createStore(dir);
  let calls = 0,
    clock = new Date(),
    fail = false;
  const fx = createFX(store, {
    now: () => clock,
    fetchImpl: async () => {
      calls++;
      if (fail) throw Error('offline');
      return new Response(JSON.stringify(ratesFixture()));
    },
  });
  try {
    await Promise.all([fx.latest(), fx.latest()]);
    assert.equal(calls, 1);
    assert.equal((await fx.toEUR('USD')).fx, '0.8333333333');
    // A supported currency the provider doesn't publish says so, not that an amount is malformed.
    await assert.rejects(
      fx.toEUR('SEK'),
      error => error.noRate === true && /No daily reference rate for SEK/.test(error.message),
    );
    await assert.rejects(fx.toEUR('NGN'), error => error.noRate === true && error.never === true);
    await fx.latest();
    assert.equal(calls, 1);
    clock = new Date(clock.getTime() + 8 * 86400000);
    fail = true;
    assert.equal((await fx.latest()).stale, true);
    await assert.rejects(fx.toEUR('USD'), /stale/);
  } finally {
    store.close();
    await rm(dir, { force: true, recursive: true });
  }
});

test('rates a few hours old answer at once and are renewed behind the request; a failed fetch waits before the next', async () => {
  await withStore(async store => {
    let time = new Date('2026-11-03T08:00:00Z');
    const dated = date => ratesFixture().map(row => ({ ...row, date }));
    let asked = 0;
    let answer = () => new Response(JSON.stringify(dated('2026-11-02')));
    let release = null;
    const fetchImpl = async () => {
      asked++;
      if (release) await new Promise(done => (release = done));
      return answer();
    };
    const fx = createFX(store, { fetchImpl, now: () => time });
    assert.equal((await fx.latest()).date, '2026-11-02');
    assert.equal(asked, 1);
    // Within six hours: the kept rates, nothing asked.
    time = new Date('2026-11-03T12:00:00Z');
    await fx.latest();
    assert.equal(asked, 1);
    // Older: still answered at once, from what is kept, while the newer rates are fetched behind it.
    time = new Date('2026-11-04T09:00:00Z');
    answer = () => new Response(JSON.stringify(dated('2026-11-03')));
    release = () => {};
    const first = await fx.latest();
    assert.equal(first.date, '2026-11-02', 'the request didn’t wait for the fetch');
    assert.equal(first.stale, false);
    assert.equal(asked, 2);
    await fx.latest();
    assert.equal(asked, 2, 'one fetch at a time');
    release();
    release = null;
    await flush();
    assert.equal((await fx.latest()).date, '2026-11-03', 'the next request has the newer rates');
    // The service away: kept rates go on answering, and it isn't asked again for five minutes.
    time = new Date('2026-11-05T09:00:00Z');
    answer = () => new Response('', { status: 503 });
    assert.equal((await fx.latest()).date, '2026-11-03');
    await flush();
    assert.equal(asked, 3);
    time = new Date('2026-11-05T09:03:00Z');
    await fx.latest();
    assert.equal(asked, 3, 'not asked again so soon');
    time = new Date('2026-11-05T09:06:00Z');
    await fx.latest();
    await flush();
    assert.equal(asked, 4);
    time = new Date('2026-11-05T09:20:00Z');
    await assert.rejects(fx.toEUR('USD'), /stale/);
    // Rates over a week old are not good enough to answer with unasked: the request waits, and says so if it fails.
    time = new Date('2026-11-20T09:00:00Z');
    assert.equal((await fx.latest()).stale, true);
    answer = () => new Response(JSON.stringify(dated('2026-11-19')));
    time = new Date('2026-11-20T09:10:00Z');
    const renewed = await fx.latest();
    assert.deepEqual([renewed.date, renewed.stale], ['2026-11-19', false]);
  });
});
