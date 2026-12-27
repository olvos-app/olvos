// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Markets' list of what you hold: money from a quote only when it is today's quote for that very listing. Synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { heldLines, unitIn } from '../../src/lib/heldLines.mjs';

const holding = (symbol, quantity, currency = null) => ({ symbol, quantity, listings: [{ currency }] });
const quote = (price, previous, extra = {}) => ({ price, previous, currency: 'USD', ...extra });
const perUnit = currency => ({ USD: 0.5, EUR: 1 })[currency] ?? null;

test('a fresh quote for the listing gives the value and the move from the quantity held', () => {
  const [line] = heldLines([holding('ABCD', '10', 'USD')], { ABCD: quote(110, 100) }, perUnit);
  assert.equal(line.usable, true);
  assert.equal(line.percent, 10);
  assert.equal(line.now, 550);
  assert.equal(line.cash, 50);
});

test('a stale quote, a shared ticker, another currency or no quantity leave the saved value and no money', () => {
  const lines = heldLines(
    [
      holding('OLD', '1'),
      holding('TWIN', '1', 'USD'),
      { ...holding('twin', '1', 'EUR') },
      holding('ELSE', '1', 'EUR'),
      holding('NOQTY', null),
      holding('NOFX', '1'),
    ],
    {
      OLD: quote(110, 100, { stale: true }),
      TWIN: quote(110, 100),
      ELSE: quote(110, 100),
      NOQTY: quote(110, 100),
      NOFX: quote(110, 100, { currency: 'XYZ' }),
    },
    perUnit,
  );
  const by = Object.fromEntries(lines.map(l => [`${l.holding.symbol}:${l.holding.listings[0].currency}`, l]));
  for (const key of ['OLD:null', 'TWIN:USD', 'twin:EUR', 'ELSE:EUR']) {
    assert.equal(by[key].usable, false, key);
    assert.equal(by[key].now, null, key);
    assert.equal(by[key].cash, null, key);
    // The listing's move stays known for the map.
    assert.equal(by[key].percent, 10, key);
  }
  assert.equal(by['NOQTY:null'].usable, true);
  assert.equal(by['NOQTY:null'].now, null);
  assert.equal(by['NOFX:null'].now, null);
});

test('a missing quote or one without a previous close keeps the holding, with nothing worked out', () => {
  const lines = heldLines([holding('NONE', '1'), holding('NOCLOSE', '1')], { NOCLOSE: quote(10, null) }, perUnit);
  assert.equal(lines.length, 2);
  for (const line of lines) {
    assert.equal(line.quote, null);
    assert.equal(line.percent, null);
    assert.equal(line.usable, false);
    assert.equal(line.now, null);
  }
});

test('a quote far from the saved value is taken for another listing or unit: no move, no money', () => {
  const lines = heldLines(
    [
      { ...holding('NEAR', '10', 'USD'), value: 1100 },
      { ...holding('FAR', '10', 'USD'), value: 2000 },
      { ...holding('TINY', '10', 'USD'), value: 150 },
    ],
    { NEAR: quote(110, 100), FAR: quote(110, 100), TINY: quote(110, 100) },
    perUnit,
  );
  const [near, far, tiny] = lines;
  assert.equal(near.mismatch, false);
  assert.equal(near.now, 550);
  // Twice the saved value is still a holding's own (a stale sync); 550 against a saved 2,000 (under a third) and
  // against 150 (over three times) is another listing or unit: neither is used.
  for (const line of [far, tiny]) {
    assert.equal(line.mismatch, true);
    assert.equal(line.usable, false);
    assert.equal(line.now, null);
    assert.equal(line.cash, null);
  }
});

test('a unit of a small currency keeps its value: a yen or a won isn’t rounded away to a cent', async () => {
  // EUR reporting, 150 yen and 1,500 won a euro, rounded to cents as the app's value() does.
  const rates = { EUR: 1, JPY: 150, KRW: 1500 };
  const value = (amount, code) => (rates[code] ? Math.round((Number(amount) / rates[code]) * 100) / 100 : null);
  assert.ok(Math.abs(unitIn(value, 'JPY') - 1 / 150) < 1e-7);
  assert.ok(Math.abs(unitIn(value, 'KRW') - 1 / 1500) < 1e-7);
  assert.equal(unitIn(value, 'EUR'), 1);
  assert.equal(unitIn(value, 'XYZ'), null);
  // An average cost of €100 a share reads as ¥15,000, not ¥10,000.
  assert.equal(Math.round(100 / unitIn(value, 'JPY')), 15000);
});

test('a quote for another listing isn’t this holding’s own, so it draws nothing', () => {
  const lines = heldLines(
    [holding('GBPX', '1', 'GBP'), holding('DUP', '1', 'USD'), holding('DUP', '2', 'USD'), holding('OK', '1', 'USD')],
    { GBPX: quote(110, 100), DUP: quote(110, 100), OK: quote(110, 100) },
    perUnit,
  );
  assert.deepEqual(
    lines.map(l => l.ownQuote),
    [false, false, false, true],
  );
  // A stale quote for this very listing is still its own: whether it is drawn is a separate choice.
  const [stale] = heldLines([holding('OK', '1', 'USD')], { OK: quote(110, 100, { stale: true }) }, perUnit);
  assert.equal(stale.ownQuote, true);
  assert.equal(stale.usable, false);
});

test('a ticker held on two exchanges takes each listing’s own quote', () => {
  const held = [
    { symbol: 'TWIN', quantity: '1', listings: [{ exchange: 'XLON', currency: 'USD' }] },
    { symbol: 'TWIN', quantity: '1', listings: [{ exchange: 'XETR', currency: 'EUR' }] },
  ];
  const byListing = { 'TWIN|XLON|USD': quote(110, 100), 'TWIN|XETR|EUR': quote(50, 40, { currency: 'EUR' }) };
  const lines = heldLines(held, { TWIN: quote(110, 100) }, perUnit, byListing);
  assert.deepEqual(
    lines.map(l => [l.usable, l.now]),
    [
      [true, 55],
      [true, 50],
    ],
  );
});
