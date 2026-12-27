// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What investing cost by type, without counting a cost twice, and what a yearly charge takes over time.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { accountFees, FEE_YEARS, feeGap, feeRow, feesByYear, joinIdentity } from '../../../shared/investments/fees.mjs';

const trade = (closedAt, extra) => ({ name: 'EXMPL', closedAt: `${closedAt}T10:00:00Z`, currency: 'USD', ...extra });
const fee = (date, amount) => ({ kind: 'Fee', date: `${date}T10:00:00Z`, amount, currency: 'USD' });
const range = { from: '2026-01-01', to: '2026-12-31', currency: 'USD' };

test('clear costs add up, as positive amounts, by type', () => {
  const result = accountFees(
    {
      trades: [trade('2026-02-01', { fees: '-1.50' }), trade('2026-03-01', { fees: '2.00', name: 'OTHER' })],
      activities: [
        fee('2026-04-01', '-5.00'),
        { kind: 'Dividend', date: '2026-04-02', amount: '9.00', currency: 'USD' },
      ],
    },
    range,
  );
  assert.deepEqual([result.commission, result.spread, result.other, result.total], [3.5, 0, 5, 8.5]);
  assert.deepEqual(result.holdings, [
    { name: 'EXMPL', amount: 1.5 },
    { name: 'OTHER', amount: 2 },
  ]);
});

test('a breakdown replaces the fee total, so nothing counts twice', () => {
  const result = accountFees(
    { trades: [trade('2026-02-01', { fees: '9.00', feeBreakdown: { spread: '1.00', marketSpread: '-2.00' } })] },
    range,
  );
  assert.deepEqual([result.spread, result.commission, result.total], [3, 0, 3]);
});

test('overnight mixes fees and dividends, so it’s reported and left out', () => {
  const result = accountFees(
    { trades: [trade('2026-02-01', { feeBreakdown: { spread: '0', marketSpread: '0', overnight: '4.00' } })] },
    range,
  );
  assert.deepEqual([result.total, result.mixed, result.reported], [0, true, false]);
  assert.equal(
    accountFees({ trades: [trade('2026-02-01', { feeBreakdown: { overnight: '0' } })] }, range).mixed,
    false,
  );
});

test('only the period counts; refunds reduce the total; another currency converts or is counted as unconverted', () => {
  const details = {
    trades: [trade('2025-12-31', { fees: '1.00' }), trade('2026-02-01', { fees: '1.00', currency: 'EUR' })],
    activities: [fee('2026-05-01', '-5.00'), fee('2026-05-02', '2.00')],
  };
  // Without a way to convert, the euro trade's fee is left out and counted as such, never as free.
  const plain = accountFees(details, range);
  assert.deepEqual([plain.total, plain.unconverted], [3, 1]);
  const convert = (amount, code) => (code === 'EUR' ? Number(amount) * 1.1 : null);
  const converted = accountFees(details, { ...range, convert });
  assert.ok(Math.abs(converted.total - 4.1) < 1e-9);
  assert.equal(converted.unconverted, 0);
  assert.deepEqual(
    feesByYear(details, 'USD').sort((a, b) => a.year.localeCompare(b.year)),
    [
      { year: '2025', amount: 1, unconverted: 0 },
      { year: '2026', amount: 3, unconverted: 1 },
    ],
  );
  // A converted fee that can't be read is counted as unconverted, never as nothing.
  const refused = (amount, code) => (code === 'EUR' && !String(amount).includes('.') ? Number(amount) : null);
  const odd = accountFees(
    { trades: [trade('2026-02-01', { fees: '1.2345', currency: 'EUR' })] },
    { ...range, convert: refused },
  );
  assert.deepEqual([odd.total, odd.unconverted], [0, 1]);
  // A fee only in a currency with no rate still says the source reports fees.
  const only = accountFees({ activities: [{ ...fee('2026-05-01', '-5.00'), currency: 'JPY' }] }, range);
  assert.deepEqual([only.total, only.unconverted, only.reported], [0, 1, true]);
});

test('no fee data is reported as unknown, not as free', () => {
  assert.equal(accountFees({ trades: [], activities: [] }, range).reported, false);
  assert.equal(accountFees({}, range).total, 0);
});

test('two yearly charges over ten years, rounded to the cent each year, against a reference worked apart', async () => {
  assert.equal(FEE_YEARS, 10);
  // No growth: 1% against 0.2% a year on 10,000.00.
  assert.deepEqual(feeGap({ start: '10000.00', precision: 2, chargeA: '1', chargeB: '0.2' }), {
    a: '9043.82',
    b: '9801.80',
    difference: '757.98',
    years: 10,
  });
  // With 5% growth first each year, then the charge.
  const grown = feeGap({ start: '10000.00', precision: 2, chargeA: '1', chargeB: '0.2', growth: '5' });
  assert.deepEqual([grown.a, grown.b, grown.difference], ['14731.44', '15966.10', '1234.66']);
  // Four decimals of a percent are exact, and a currency with no minor unit rounds to whole units.
  assert.equal(feeGap({ start: '500000', precision: 0, chargeA: '0.0725', chargeB: '0', growth: '7' }).a, '976467');
  // Equal charges, a zero start and zero charges.
  assert.equal(feeGap({ start: '100.00', precision: 2, chargeA: '0.5', chargeB: '0.5' }).difference, '0.00');
  assert.equal(feeGap({ start: '0', precision: 2, chargeA: '2', chargeB: '0' }).a, '0.00');
  assert.equal(feeGap({ start: '100.00', precision: 2, chargeA: '0', chargeB: '0' }).b, '100.00');
});

test('a fee comparison with an input out of range gives nothing, never a guess', async () => {
  const ok = { start: '100.00', precision: 2, chargeA: '1', chargeB: '0.5' };
  for (const bad of [
    { start: '-1.00' },
    { start: '1.234' },
    { start: 'abc' },
    { chargeA: '100' },
    { chargeA: '-0.1' },
    { chargeB: '0.12345' },
    { chargeB: '' },
    { growth: '-100' },
    { growth: '100.0001' },
    { growth: 'NaN' },
    // Twelve digits doubling for ten years is past what can be shown to the cent.
    { start: '999999999999.99', growth: '100', chargeA: '0', chargeB: '0' },
    // Sixteen digits in cents (75,025,695,217,380.76) would show a cent off, so it isn't shown.
    { start: '999999999999.99', growth: '54.0001', chargeA: '0', chargeB: '0' },
  ]) {
    assert.equal(feeGap({ ...ok, ...bad }), null, JSON.stringify(bad));
  }
});

test('every fee comparison result shown keeps its last cent when displayed', async () => {
  for (const growth of ['0', '5', '10', '20']) {
    const result = feeGap({ start: '999999999999.99', precision: 2, chargeA: '0', chargeB: '1', growth });
    assert.ok(result, growth);
    for (const amount of [result.a, result.b, result.difference]) {
      const shown = new Intl.NumberFormat('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
        useGrouping: false,
      });
      assert.equal(shown.format(Number(amount)), amount);
    }
  }
});

test('a costly holding keeps its ticker only when every trade under its name agrees on it', () => {
  const result = accountFees(
    {
      trades: [
        trade('2026-02-01', { fees: '1.00', name: 'Example One', symbol: 'EXO', isin: 'XX0000000031' }),
        trade('2026-03-01', { fees: '1.00', name: 'Example One', symbol: 'EXO', isin: 'XX0000000031' }),
        // Two securities sharing a name: neither ticker is put on the row.
        trade('2026-02-01', { fees: '2.00', name: 'Example Fund', symbol: 'EXF', assetClass: 'ETF' }),
        trade('2026-03-01', { fees: '2.00', name: 'Example Fund', symbol: 'EXG', assetClass: 'ETF' }),
        trade('2026-04-01', { fees: '3.00', name: 'Plain' }),
      ],
    },
    range,
  );
  assert.deepEqual(result.holdings, [
    { name: 'Example One', amount: 2, symbol: 'EXO', isin: 'XX0000000031' },
    { name: 'Example Fund', amount: 4 },
    { name: 'Plain', amount: 3 },
  ]);
  // Rows from two accounts join the same way: one without a ticker leaves the joined row without one.
  assert.deepEqual(joinIdentity(joinIdentity(undefined, { symbol: 'EXO' }), { symbol: 'EXO' }), {
    symbol: 'EXO',
    isin: null,
    assetClass: null,
  });
  assert.equal(joinIdentity(joinIdentity(undefined, { symbol: 'EXO' }), {}), null);
  assert.deepEqual(feeRow('Plain', 3, null), { name: 'Plain', amount: 3 });
});

test('a year says how many of its fees had no exchange rate', () => {
  const fee = (date, currency) => ({ kind: 'Fee', date, amount: '-5.00', currency, description: 'Custody' });
  const years = feesByYear({ activities: [fee('2025-02-01', 'USD'), fee('2025-03-01', 'NGN')] }, 'USD', () => null);
  assert.deepEqual(years, [{ year: '2025', amount: 5, unconverted: 1 }]);
});
