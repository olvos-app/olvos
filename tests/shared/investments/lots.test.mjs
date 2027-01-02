// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Tax lots worked by hand against each method, with a symbol withheld when any part is unknown.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildLots } from '../../../shared/investments/lots.mjs';

const trade = (kind, date, quantity, price, extra = {}) => ({
  kind,
  date,
  quantity,
  price,
  fees: '0.00',
  currency: 'USD',
  symbol: 'ABC',
  ...extra,
});
const history = [
  trade('TradeOpen', '2026-01-01', '10', '10'),
  trade('TradeOpen', '2026-01-11', '10', '30'),
  trade('TradeOpen', '2026-01-21', '10', '20'),
  trade('TradeClose', '2026-01-31', '15', '40'),
];
for (const [method, basis, remaining] of [
  ['fifo', '250.00', '350.00'],
  ['lifo', '350.00', '250.00'],
  ['hifo', '400.00', '200.00'],
  ['average', '300.00', '300.00'],
]) {
  test(`${method}: hand-worked three buys and a partial sale`, () => {
    const result = buildLots(history, { method, currency: 'USD' })[0];
    assert.equal(result.status, 'complete');
    assert.equal(result.disposals[0].costBasis, basis);
    assert.equal(result.disposals[0].proceeds, '600.00');
    assert.equal(result.cost, remaining);
    assert.equal(result.quantity, '15');
    assert.equal(
      result.disposals[0].lots.reduce((sum, lot) => sum + Number(lot.quantity), 0),
      15,
    );
    assert.equal(
      result.disposals[0].holdingPeriodDays,
      method === 'fifo' ? 26 : method === 'lifo' ? 13 : method === 'hifo' ? 16 : 20,
    );
  });
}
test('fees add to buys and reduce sale proceeds; final disposal consumes rounding remainder', () => {
  const result = buildLots(
    [
      trade('TradeOpen', '2026-01-01', '3', '10', { fees: '0.01' }),
      trade('TradeClose', '2026-01-02', '1', '11', { fees: '0.02' }),
      trade('TradeClose', '2026-01-03', '2', '11'),
    ],
    { currency: 'USD' },
  )[0];
  assert.deepEqual(
    result.disposals.map(row => [row.costBasis, row.proceeds, row.realisedGain]),
    [
      ['10.00', '10.98', '0.98'],
      ['20.01', '22.00', '1.99'],
    ],
  );
  assert.equal(result.cost, '0.00');
});
test('average cost re-averages remaining shares after another buy', () => {
  const result = buildLots(
    [
      ...history.slice(0, 2),
      trade('TradeClose', '2026-01-12', '10', '40'),
      trade('TradeOpen', '2026-01-20', '10', '40'),
      trade('TradeClose', '2026-01-31', '10', '50'),
    ],
    { method: 'average', currency: 'USD' },
  )[0];
  assert.deepEqual(
    result.disposals.map(row => row.costBasis),
    ['200.00', '300.00'],
  );
  assert.equal(result.cost, '300.00');
});
for (const [extra, reason] of [
  [[trade('TradeClose', '2025-01-01', '1', '10')], 'missing opening position'],
  [[trade('Adjustment', '2026-02-01', '2', '0')], 'corporate action'],
  [[trade('TradeOpen', '2026-02-01', '2', '10', { currency: 'EUR' })], 'different currency'],
  [[trade('TradeOpen', '2026-02-01', 'bad', '10')], 'unknown quantity'],
]) {
  test(`unknown: ${reason} withholds the whole symbol`, () => {
    const result = buildLots([...history, ...extra], { currency: 'USD' })[0];
    assert.equal(result.status, 'unknown');
    assert.equal(result.reason, reason);
    assert.equal(result.cost, null);
    assert.deepEqual(result.openLots, []);
    assert.deepEqual(result.disposals, []);
  });
}
test('exact fractional quantities and high precision prices never pass through Number', () => {
  const result = buildLots([trade('TradeOpen', '2026-01-01', '0.000000000001', '999999999999')], {
    currency: 'USD',
  })[0];
  assert.equal(result.quantity, '0.000000000001');
  assert.equal(result.cost, '1.00');
});
test('unknown symbols do not suppress supported symbols; input order and data are preserved', () => {
  const input = [...history].reverse().concat(trade('Adjustment', '2026-02-01', '1', '1', { symbol: 'OTHER' }));
  const before = structuredClone(input);
  assert.deepEqual(
    buildLots(input, { currency: 'USD' }).map(row => row.status),
    ['complete', 'unknown'],
  );
  assert.deepEqual(input, before);
  assert.throws(() => buildLots(history, { method: 'tax-magic', currency: 'USD' }), /method/);
});

test('HIFO includes buy fees and breaks equal unit-cost ties in saved chronological order', () => {
  const result = buildLots(
    [
      trade('TradeOpen', '2026-01-01', '1', '10', { fees: '2.00', externalId: 'fee-lot' }),
      trade('TradeOpen', '2026-01-02', '1', '12', { externalId: 'tie' }),
      trade('TradeClose', '2026-01-03', '1', '20'),
    ],
    { method: 'hifo', currency: 'USD' },
  )[0];
  assert.equal(result.disposals[0].lots[0].id, 'fee-lot');
  assert.equal(result.disposals[0].costBasis, '12.00');
});

for (const method of ['fifo', 'lifo', 'hifo', 'average']) {
  test(`${method}: repeated fractional disposals conserve every unit and cent`, () => {
    const buys = [
      trade('TradeOpen', '2026-01-01', '0.333333333333', '10.123456789012', { fees: '0.01' }),
      trade('TradeOpen', '2026-01-02', '0.666666666667', '20.987654321098'),
    ];
    const result = buildLots(
      [
        ...buys,
        ...['0.000000000001', '0.499999999999', '0.5'].map((quantity, index) =>
          trade('TradeClose', `2026-02-0${index + 1}`, quantity, '30'),
        ),
      ],
      { method, currency: 'USD' },
    )[0];
    const original = buildLots(buys, { method, currency: 'USD' })[0];
    assert.equal(result.quantity, '0');
    assert.equal(result.cost, '0.00');
    assert.equal(
      result.disposals.reduce((sum, disposal) => sum + BigInt(disposal.costBasis.replace('.', '')), 0n),
      BigInt(original.cost.replace('.', '')),
    );
  });
}

test('average cost preserves the acquisition dates and resets after a full disposal', () => {
  const result = buildLots(
    [...history, trade('TradeClose', '2026-02-01', '15', '40'), trade('TradeOpen', '2026-02-02', '2', '50')],
    {
      method: 'average',
      currency: 'USD',
    },
  )[0];
  assert.equal(result.disposals[0].lots.length, 3);
  assert.equal(result.disposals[0].lots[0].quantity, '5');
  assert.equal(result.cost, '100.00');
  assert.equal(result.openLots[0].unitCost, '50');
});

test('native zero-decimal money rounds only after multiplying exact price and quantity', () => {
  const result = buildLots([trade('TradeOpen', '2026-01-01', '3', '10.5', { currency: 'JPY', fees: '1' })], {
    currency: 'JPY',
  })[0];
  assert.equal(result.cost, '33');
});

for (const [change, reason] of [
  [{ quantity: '0' }, 'unknown quantity'],
  [{ quantity: '0.0000000000001' }, 'unknown quantity'],
  [{ price: null }, 'unknown price'],
  [{ fees: null }, 'unknown fees'],
  [{ fees: '-1' }, 'unknown fees'],
  [{ date: '2026-02-30' }, 'unknown date'],
  [{ direction: 'Short' }, 'unsupported position'],
  [{ leverage: 2 }, 'unsupported position'],
]) {
  test(`unsupported trade data is withheld: ${JSON.stringify(change)}`, () => {
    assert.equal(
      buildLots([trade('TradeOpen', '2026-01-01', '1', '10', change)], { currency: 'USD' })[0].reason,
      reason,
    );
  });
}

test('an account-wide adjustment invalidates all symbols; missing prices do not use cash amounts', () => {
  assert.equal(
    buildLots([...history, { kind: 'Adjustment', date: '2026-02-01' }], { currency: 'USD' })[0].reason,
    'corporate action',
  );
  assert.equal(
    buildLots([trade('TradeOpen', '2026-01-01', '1', undefined, { amount: '-10.00' })], { currency: 'USD' })[0].reason,
    'unknown price',
  );
});

test('a currency named like something every object has is refused as unknown', () => {
  for (const currency of ['constructor', '__proto__', 'NOPE']) {
    assert.throws(() => buildLots([], { currency }), /supported lot currency/);
  }
});

test('tens of thousands of trades of one listing are matched in a moment, or left unknown', () => {
  const trade = (kind, date) => (_, i) => ({
    symbol: 'A',
    date,
    currency: 'EUR',
    quantity: '1',
    price: '1',
    fees: '0',
    externalId: `${kind}${i}`,
    kind,
  });
  const activities = [
    ...Array.from({ length: 20_000 }, trade('TradeOpen', '2026-01-01')),
    ...Array.from({ length: 20_000 }, trade('TradeClose', '2026-02-01')),
  ];
  const start = performance.now();
  const status = method => buildLots(activities, { method, currency: 'EUR' })[0];
  assert.equal(status('fifo').status, 'complete');
  assert.equal(status('lifo').status, 'complete');
  assert.equal(status('average').reason, 'too many trades');
  assert.ok(performance.now() - start < 20_000);
});

test('fifteen years of daily buys are matched under every method', () => {
  const day = i => new Date(Date.UTC(2011, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
  const buys = Array.from({ length: 5_500 }, (_, i) => ({
    symbol: 'A',
    date: day(i),
    currency: 'EUR',
    quantity: '0.001',
    price: String(20_000 + i),
    externalId: `b${i}`,
    kind: 'TradeOpen',
  }));
  const sale = { ...buys[0], date: day(5_500), quantity: '0.5', price: '30000', externalId: 's', kind: 'TradeClose' };
  for (const method of ['fifo', 'lifo', 'hifo', 'average']) {
    assert.equal(buildLots([...buys, sale], { method, currency: 'EUR' })[0].status, 'complete', method);
  }
});
