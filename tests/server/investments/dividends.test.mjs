// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Dividends received, their tax, and next year's estimate from holdings still owned.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createAnalytics } from '../../../server/investments/analytics.mjs';
import { demoDetails, demoWorkspace } from '../../../shared/app/seed.mjs';
import { accountDividends, dividendHolding, estimateYear, paidByHeld } from '../../../shared/investments/dividends.mjs';
import { withStore } from '../../lib/store.mjs';

const dividend = (date, amount, description = 'EXA(US0000) CASH DIVIDEND') => ({
  kind: 'Dividend',
  date: `${date}T10:00:00Z`,
  amount,
  currency: 'USD',
  description,
});
const known = { from: '2025-10-29', to: '2026-10-28' };
const range = { currency: 'USD', from: '2026-01-01', to: '2026-12-31' };

test('holding names come from either description style', () => {
  assert.equal(dividendHolding('EXA(US0000) CASH DIVIDEND USD 1.00 PER SHARE'), 'EXA');
  assert.equal(dividendHolding('exa.l/USD'), 'EXA.L');
  assert.equal(dividendHolding(''), null);
});

test('received in the period, by holding, with tax kept separate', () => {
  const result = accountDividends(
    {
      activities: [
        dividend('2026-03-01', '10.00'),
        dividend('2026-06-01', '5.00', 'EXB/USD'),
        dividend('2025-12-01', '99.00'),
        { kind: 'Tax', date: '2026-03-01', amount: '-1.50', currency: 'USD', description: 'EXA WITHHOLDING TAX' },
        { kind: 'Tax', date: '2026-03-02', amount: '-7.00', currency: 'USD', description: 'Capital gains tax' },
      ],
    },
    range,
  );
  assert.deepEqual([result.received, result.taxes], [15, 1.5]);
  assert.deepEqual(result.holdings, [
    { name: 'EXA', amount: 10 },
    { name: 'EXB', amount: 5 },
  ]);
  assert.equal(result.months.get('2025-12'), 99);
});

test('a full year repeats month by month', () => {
  const rows = [
    { date: '2025-12-15', amount: 10, name: 'EXA' },
    { date: '2026-03-15', amount: 11, name: 'EXA' },
    { date: '2026-06-15', amount: 12, name: 'EXA' },
    { date: '2026-09-15', amount: 13, name: 'EXA' },
  ];
  const months = estimateYear(rows, { known, today: '2026-10-30', held: new Set(['EXA']) });
  assert.equal(months.length, 12);
  assert.equal(months[0].month, '2026-11');
  assert.equal(
    months.reduce((s, m) => s + m.amount, 0),
    46,
  );
  assert.equal(months.find(m => m.month === '2026-12').amount, 10);
  assert.equal(months.find(m => m.month === '2027-09').amount, 13);
});

test('no estimate from less than a year, or from stale history', () => {
  const rows = [{ date: '2026-10-05', amount: 100, name: 'EXA' }];
  assert.equal(
    estimateYear(rows, {
      known: { from: '2026-10-01', to: '2026-10-27' },
      today: '2026-10-30',
      held: new Set(['EXA']),
    }),
    null,
    'one month is not twelve',
  );
  assert.equal(estimateYear(rows, { known: null, today: '2026-10-30', held: new Set() }), null);
  assert.equal(
    estimateYear(rows, { known: { from: '2024-01-01', to: '2026-01-01' }, today: '2026-10-30', held: new Set() }),
    null,
    'nothing known lately',
  );
});

test('sold holdings don’t pay again', () => {
  const rows = [
    { date: '2026-03-15', amount: 10, name: 'EXA' },
    { date: '2026-03-15', amount: 50, name: 'SOLD' },
  ];
  const months = estimateYear(rows, { known, today: '2026-10-30', held: new Set(['EXA']) });
  assert.equal(
    months.reduce((s, m) => s + m.amount, 0),
    10,
  );
});

test('dividends paid in another currency count, converted, and ones without a rate are counted, not dropped', async () => {
  const details = {
    activities: [
      { kind: 'Dividend', date: '2026-03-01', amount: '10.00', currency: 'EUR', description: 'EXA DIVIDEND' },
      { kind: 'Dividend', date: '2026-03-02', amount: '20.00', currency: 'USD', description: 'EXU DIVIDEND' },
      { kind: 'Tax', date: '2026-03-02', amount: '-3.00', currency: 'USD', description: 'EXU withholding tax' },
      { kind: 'Dividend', date: '2026-03-03', amount: '500', currency: 'JPY', description: 'EXJ DIVIDEND' },
    ],
  };
  const convert = (amount, from) => (from === 'USD' ? amount * 0.9 : null); // no JPY rate here
  const result = accountDividends(details, { currency: 'EUR', from: '2026-01-01', to: '2026-12-31', convert });
  assert.equal(Math.round(result.received * 100) / 100, 28, '10 EUR + 20 USD at 0.9');
  assert.equal(Math.round(result.taxes * 100) / 100, 2.7);
  assert.equal(result.unconverted, 1);
  assert.deepEqual(
    result.holdings.map(h => h.name),
    ['EXA', 'EXU'],
  );
  assert.equal(accountDividends(details, { currency: 'EUR', from: '2026-01-01', to: '2026-12-31' }).unconverted, 3);
});

test('the last year paid by holdings still owned: the top of a yield on cost', () => {
  const rows = [
    { date: '2025-10-30', amount: 1000, name: 'EXA' }, // a year and a day ago: outside
    { date: '2025-11-01', amount: 10, name: 'EXA' },
    { date: '2026-06-15', amount: 20, name: 'EXA' },
    { date: '2026-06-15', amount: 50, name: 'SOLD' }, // sold since: left out
    { date: '2026-07-01', amount: 5, name: null }, // no holding name: kept, as the estimate keeps it
    { date: '2026-11-15', amount: 99, name: 'EXA' }, // after today
  ];
  assert.equal(paidByHeld(rows, { today: '2026-10-30', held: new Set(['EXA']) }), 35);
  assert.equal(paidByHeld(rows, { today: '2026-10-30', held: null }), 85, 'no positions known: every payment counts');
  // Everything sold: only what names no holding may be paid again.
  assert.equal(paidByHeld(rows, { today: '2026-10-30', held: new Set() }), 5);
  const year = held => estimateYear(rows, { known, today: '2026-10-28', held }).reduce((sum, m) => sum + m.amount, 0);
  assert.deepEqual([year(new Set()), year(new Set(['EXA']))], [5, 1035]);
});

test('last year’s payment for this month stands for next year’s until this year’s arrives', () => {
  const held = new Set(['EXA']);
  const quarterly = ['2025-12-15', '2026-03-16', '2026-06-15', '2026-09-15'].map(date => ({
    date,
    amount: 100,
    name: 'EXA',
  }));
  const total = (rows, today) =>
    estimateYear(rows, { known: { from: '2024-01-01', to: today }, today, held }).reduce((s, m) => s + m.amount, 0);
  assert.equal(total(quarterly, '2026-12-08'), 400, 'December not paid yet');
  assert.equal(
    total([...quarterly, { date: '2026-12-15', amount: 100, name: 'EXA' }], '2026-12-20'),
    400,
    'paid: counted once',
  );
  assert.equal(total(quarterly, '2026-11-30'), 400);
  const early = ['2025-10-30', '2026-01-30', '2026-04-30', '2026-07-30', '2026-09-29'].map(date => ({
    date,
    amount: 10,
    name: 'EXA',
  }));
  assert.equal(total(early, '2026-10-05'), 40, 'paid a day before the month turned: counted once');
  const monthly = Array.from({ length: 13 }, (_, i) => ({
    date: `${i < 2 ? `2025-${11 + i}` : `2026-${String(i - 1).padStart(2, '0')}`}-15`,
    amount: 10,
    name: 'MON',
  }));
  assert.equal(
    estimateYear(monthly, {
      known: { from: '2024-01-01', to: '2026-12-08' },
      today: '2026-12-08',
      held: new Set(['MON']),
    }).reduce((s, m) => s + m.amount, 0),
    120,
    'a monthly payer: twelve',
  );
});

test('each dividend is converted once to whole cents, so totals, holdings and months add the same cents', async () => {
  await withStore(store => {
    const rates = { EUR: '1', USD: '1.0837', GBP: '0.8571' };
    const result = createAnalytics(store).dividends({ from: '2000-01-01', to: '2100-01-01', currency: 'GBP', rates });
    assert.ok(result.received > 0, 'sample data needs dividends');
    const whole = value => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;
    const figures = [
      result.received,
      result.taxes,
      ...result.holdings.map(h => h.amount),
      ...result.past.flatMap(m => [m.amount, ...m.payers.map(p => p.amount)]),
    ];
    assert.ok(figures.every(whole), figures.filter(f => !whole(f)).join());
    for (const month of result.past.filter(m => m.payers.length && m.payers.length < 5)) {
      const cents = month.payers.reduce((s, p) => s + Math.round(p.amount * 100), 0);
      assert.equal(cents, Math.round(month.amount * 100), month.month);
    }
  });
});

test('an account whose currency has no rate still counts its dividends as unconverted, never skipped', async () => {
  await withStore(store => {
    const analytics = createAnalytics(store);
    const all = analytics.dividends({
      from: '2000-01-01',
      to: '2100-01-01',
      currency: 'EUR',
      rates: { EUR: '1', USD: '1.0837' },
    });
    assert.ok(all.received > 0 && all.unconverted === 0, 'sample data needs dollar dividends');
    const noDollar = analytics.dividends({
      from: '2000-01-01',
      to: '2100-01-01',
      currency: 'EUR',
      rates: { EUR: '1' },
    });
    assert.ok(noDollar.unconverted > 0, 'the dollar account’s payments are named');
    assert.equal(noDollar.received, 0);
    assert.equal(noDollar.yield, null, 'no yield without the account’s value');
    assert.equal(noDollar.yieldOnCost, null);
  });
});

test('a holding whose cost isn’t known leaves the yield on cost unknown, never worked out from what it is worth', async () => {
  await withStore(store => {
    const rates = { EUR: '1', USD: '1.0837' };
    const query = { from: '2000-01-01', to: '2100-01-01', currency: 'EUR', rates };
    // As a connected broker: the sample's own ids are read only while the sample is open.
    const accounts = demoWorkspace()
      .accounts.filter(a => a.id === 'ibkr')
      .map(a => ({ ...a, source: { ...a.source, connectionId: 'broker' } }));
    store.save({ version: 1, demo: false, accounts, transactions: [] });
    const yields = change => {
      store.sources.details = () => {
        const details = demoDetails('demo:broker');
        return { ...details, positions: details.positions.map((p, i) => (i ? p : { ...p, ...change })) };
      };
      const { yieldOnCost, yield: onValue } = createAnalytics(store).dividends(query);
      return { yieldOnCost, onValue };
    };
    const known = yields({});
    assert.ok(known.yieldOnCost > 0 && known.onValue > 0);
    const unknown = yields({ pnl: null, investedIsValue: true });
    assert.equal(unknown.yieldOnCost, null);
    assert.ok(unknown.onValue > 0);
  });
});

test('each dividend payer comes with who it is, from the saved holdings, and none for a ticker nobody holds', async () => {
  await withStore(store => {
    const rates = { EUR: '1', USD: '1.0837' };
    const result = createAnalytics(store).dividends({ from: '2000-01-01', to: '2100-01-01', currency: 'EUR', rates });
    const ko = result.holdings.find(h => h.name === 'KO');
    assert.equal(ko?.identity?.name, 'Coca-Cola');
    assert.equal(ko.identity.symbol, 'KO');
    const months = result.past.flatMap(m => m.payers);
    assert.ok(months.some(p => p.name === 'KO' && p.identity?.name === 'Coca-Cola'));
    for (const p of [...result.holdings, ...months]) if (p.name === 'Other') assert.equal(p.identity, null);
  });
});

test('the payer is the symbol the source gave, the position it names, a held name, then the first word', () => {
  const positions = [
    { externalId: 'VUSAl_EQ', symbol: 'VUSA', name: 'Vanguard S&P 500' },
    { externalId: '9292', symbol: 'XEQT.TO', name: 'iShares Core Equity ETF' },
  ];
  const pay = (description, extra) => ({ ...dividend('2026-03-01', '10.00', description), ...extra });
  const { holdings } = accountDividends(
    {
      positions,
      activities: [
        pay('VUSAl_EQ ordinary', { positionId: 'VUSAl_EQ' }),
        pay('ISHARES CORE EQUITY ETF DIST'),
        pay('Dividend MSFT'),
        pay('Cash dividend', { symbol: 'spy' }),
      ],
    },
    range,
  );
  assert.deepEqual(holdings.map(h => h.name).sort(), ['MSFT', 'SPY', 'VUSA', 'XEQT.TO']);
});

test('a tax on a position counts as dividend tax only on a day it paid one', () => {
  const tax = (date, positionId) => ({
    kind: 'Tax',
    date,
    amount: '-1.00',
    currency: 'USD',
    description: 'EXA',
    positionId,
  });
  const activities = [
    { ...dividend('2026-03-01', '10.00'), positionId: '7' },
    tax('2026-03-01', '7'),
    tax('2026-04-01', '7'), // a stamp duty
    tax('2026-03-01', '8'),
  ];
  assert.equal(accountDividends({ activities }, range).taxes, 1);
});
