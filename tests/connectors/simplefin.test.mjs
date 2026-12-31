// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// SimpleFIN: what an account is stays settled while its balance changes sign or currency.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import simplefin from '../../server/connectors/simplefin/index.mjs';
import { createSources } from '../../server/sources/sources.mjs';
import { withStore } from '../lib/store.mjs';

const empty = { version: 1, demo: false, accounts: [], transactions: [] };
const fx = { toEUR: async () => ({ fx: '1', fxDate: '2026-10-28', fxProvider: 'test' }) };

async function setup(fn) {
  await withStore(async store => {
    await fn(store);
  });
}
const saveAll = (sources, connectionId, preview) =>
  sources.apply({
    connectionId,
    previewId: preview.id,
    fxMode: 'auto',
    mappings: preview.snapshot.accounts.map(a => ({ externalAccountId: a.externalId, accountId: 'new' })),
  });

test('an account keeps the kind it started with when its balance crosses zero, and a sync that can’t be saved says so', () =>
  setup(async store => {
    store.save(empty);
    let clock = new Date('2026-10-28T12:00:00Z');
    // Names that say nothing of the kind, so only the remembered one keeps it.
    let card = '-50.00';
    let main = '100.00';
    let currency = 'USD';
    const fetchImpl = async url =>
      String(url).includes('/claim/')
        ? new Response('https://user:pass@bridge.example/simplefin')
        : new Response(
            JSON.stringify({
              accounts: [
                { id: 'card', name: 'Travel account', currency, balance: card, transactions: [] },
                { id: 'main', name: 'Everyday', currency: 'USD', balance: main, transactions: [] },
              ],
            }),
            { headers: { 'content-type': 'application/json' } },
          );
    const sources = createSources(store, { fetchImpl, now: () => clock, fx });
    const { id } = sources.connect({
      providerId: 'simplefin',
      label: 'Banks',
      credentials: { setupToken: Buffer.from('https://bridge.example/claim/1').toString('base64') },
    });
    await saveAll(sources, id, (await sources.sync({ connectionId: id })).preview);
    const owed = () => store.accounts().accounts.map(a => [a.kind, a.amount]);
    const later = async (day, balance) => {
      card = balance;
      clock = new Date(`2026-10-${day}T12:00:00Z`);
      // The connector remembers an answer for a moment, by the real clock.
      const real = Date.now;
      Date.now = () => clock.getTime();
      try {
        return await sources.sync({ connectionId: id });
      } finally {
        Date.now = real;
      }
    };
    assert.deepEqual(owed(), [
      ['Debt', '50.00'],
      ['Cash', '100.00'],
    ]);
    main = '-10.00';
    await later(29, '0.00');
    assert.deepEqual(owed(), [
      ['Debt', '0.00'],
      ['Cash', '0.00'],
      ['Debt', '10.00'],
    ]);
    await later(30, '20.00');
    assert.deepEqual(owed()[0], ['Debt', '0.00'], 'in credit: nothing is owed');
    currency = 'EUR';
    await assert.rejects(later(31, '-5.00'), /same type and currency/);
    assert.match(sources.list().connections[0].lastError, /same type and currency/);
  }));

for (const [name, body] of [
  ['errors', { errors: ['PROVIDER TEXT https://user:pass@bridge.example/x'] }],
  ['errlist', { errlist: [{ code: 'con.auth', msg: 'PROVIDER TEXT https://user:pass@bridge.example/x' }] }],
]) {
  test(`a problem SimpleFIN reports in ${name} is said in Olvos’s own words, and the accounts still read`, async () => {
    const snapshot = await simplefin.read({
      credentials: { accessUrl: 'https://user:pass@bridge.example/simplefin' },
      now: () => new Date('2026-10-28T12:00:00Z'),
      previous: {},
      fetch: async () =>
        new Response(
          JSON.stringify({ ...body, accounts: [{ id: 'main', name: 'Checking', currency: 'USD', balance: '100.00' }] }),
        ),
    });
    assert.equal(snapshot.accounts.length, 1);
    assert.equal(snapshot.warnings.length, 1);
    assert.match(snapshot.warnings[0], /SimpleFIN Bridge/);
    assert.doesNotMatch(JSON.stringify(snapshot), /PROVIDER TEXT|user:pass/);
  });
}
