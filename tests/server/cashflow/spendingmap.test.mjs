// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The spending map: a place is only what a source said (never guessed), it reaches saved rows, and the map adds up
// spending by country and point in the reporting currency, refunds taken back.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { spendingPlaces } from '../../../server/cashflow/spending.mjs';
import { validateSnapshot } from '../../../server/connectors/schema.mjs';
import { MAP_WIDTH, project } from '../../../shared/cashflow/equalearth.mjs';
import { cleanPlace, countryCode, placeValid } from '../../../shared/cashflow/place.mjs';

test('a place keeps a country code, a town and a point, or nothing', () => {
  assert.deepEqual(cleanPlace({ country: 'de', city: 'Example', lat: '52.52001', lon: 13.40495 }), {
    country: 'DE',
    city: 'Example',
    lat: 52.52,
    lon: 13.405,
  });
  assert.deepEqual(cleanPlace({ lat: 1, lon: 2 }), { lat: 1, lon: 2 });
  for (const nothing of [{}, { city: 'Only a town' }, { country: 'DEU' }, { lat: 0, lon: 0 }, { lat: 91, lon: 0 }]) {
    assert.equal(cleanPlace(nothing), null);
  }
  assert.equal(placeValid({ country: 'DE' }), true);
  assert.equal(placeValid({ country: 'de' }), false);
  assert.equal(placeValid({ country: 'DE', extra: 1 }), false);
});

test('a country named in English is found by its code, exactly', () => {
  assert.equal(countryCode('Australia'), 'AU');
  assert.equal(countryCode('united kingdom'), 'GB');
  assert.equal(countryCode('de'), 'DE');
  assert.equal(countryCode('Atlantis'), null);
  // Today's code, and only a country's: UK is GB; the EU, the unknown region and private codes are none.
  assert.equal(countryCode('uk'), 'GB');
  for (const none of ['EU', 'ZZ', 'XX', 'European Union', 'Unknown Region']) assert.equal(countryCode(none), null);
  assert.equal(countryCode('XK'), 'XK');
  assert.deepEqual(cleanPlace({ country: 'UK' }), { country: 'GB' });
  assert.equal(cleanPlace({ country: 'XX' }), null);
  assert.equal(countryCode(''), null);
});

test('a source snapshot with a malformed place is refused', () => {
  const snapshot = place => ({
    version: 1,
    fetchedAt: '2026-10-01T00:00:00.000Z',
    warnings: [],
    accounts: [
      {
        externalId: 'a',
        name: 'Card',
        institution: 'Example Bank',
        kind: 'Cash',
        currency: 'EUR',
        amount: '1.00',
        asOf: '2026-10-01T00:00:00.000Z',
      },
    ],
    transactions: [
      {
        externalId: 't',
        accountExternalId: 'a',
        date: '2026-10-01',
        amount: '-1.00',
        currency: 'EUR',
        description: 'x',
        place,
      },
    ],
  });
  validateSnapshot(snapshot({ country: 'FR' }));
  assert.throws(() => validateSnapshot(snapshot({ country: 'France' })), /place/);
});

test('the map adds spending by country and by point, refunds taken back, and says how much it places', () => {
  const accounts = [{ id: 'card', currency: 'EUR', kind: 'Cash' }];
  const row = (id, amount, place, extra = {}) => ({
    id,
    accountId: 'card',
    date: '2026-10-05',
    description: id,
    amount,
    kind: 'Expense',
    category: 'Food',
    ...(place ? { place } : {}),
    ...extra,
  });
  const paris = { country: 'FR', city: 'Example', lat: 48.857, lon: 2.352 };
  const result = spendingPlaces(
    [
      row('a', '30.00', paris),
      row('b', '20.00', { ...paris, lat: 48.858 }),
      row('c', '50.00', { country: 'PT' }),
      row('d', '100.00', null),
      row('e', '10.00', paris, { kind: 'Income', refundOf: 'a' }),
      { ...row('f', '999.00', paris), date: '2026-09-30' },
      // A restored file may hold a place in no shape a source gives: left off the map, never a failure.
      row('g', '5.00', { lat: '48.8', lon: null }),
      row('h', '7.00', { lat: 38.72, lon: -9.14 }),
    ],
    accounts,
    { from: '2026-10-01', to: '2026-10-31', currency: 'EUR' },
  );
  assert.equal(result.total, 202);
  assert.equal(result.placed, 97);
  assert.deepEqual(result.countries, [
    { country: 'PT', amount: 50 },
    { country: 'FR', amount: 40 },
  ]);
  // Two payments a hundred metres apart are one point; a point without a country is still a point.
  assert.deepEqual(result.points, [
    { lat: 48.86, lon: 2.35, city: 'Example', country: 'FR', amount: 40, count: 2 },
    { lat: 38.72, lon: -9.14, city: null, country: null, amount: 7, count: 1 },
  ]);
});

test('the map projection keeps the equator level and the meridian centred', () => {
  const [x, y] = project(0, 0);
  assert.equal(x, MAP_WIDTH / 2);
  assert.ok(Math.abs(project(90, 0)[1] - y) < 1e-9);
  assert.ok(project(0, 60)[1] < y && project(0, -60)[1] > y);
});
