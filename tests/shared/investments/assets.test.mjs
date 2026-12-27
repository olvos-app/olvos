// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Every broker's asset classes map to one vocabulary.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { assetClassOf, sectorLabel, spotMetal } from '../../../shared/investments/assets.mjs';

test('asset classes from IBKR, Alpaca, tastytrade, eToro and others are normalised', () => {
  const cases = [
    ['STK', {}, 'Stock'],
    ['us_equity', {}, 'Stock'],
    ['ETF', {}, 'ETF'],
    ['FUND', {}, 'Fund'],
    ['BOND', {}, 'Bond'],
    ['OPT', {}, 'Option'],
    ['Equity Option', {}, 'Option'],
    ['FOP', {}, 'Option'],
    ['WAR', {}, 'Option'],
    ['FUT', {}, 'Future'],
    ['CFD', {}, 'CFD'],
    ['CASH', {}, 'Forex'],
    ['Currencies', {}, 'Forex'],
    ['Crypto', {}, 'Crypto'],
    ['Cryptocurrency', {}, 'Crypto'],
    ['CMDTY', { symbol: 'XAUUSD' }, 'Metal'],
    ['Commodities', { symbol: 'OIL' }, 'Commodity'],
    ['Indices', {}, 'Index'],
    [null, { name: 'Vanguard FTSE All-World UCITS ETF', symbol: 'VWRA' }, 'ETF'],
    ['Stocks', { copyName: 'Smart portfolio' }, 'Stock'],
    [null, { symbol: 'AAPL', leverage: 5 }, 'CFD'],
    [null, { symbol: 'AAPL' }, 'Stock'],
    [null, {}, 'Other'],
  ];
  for (const [raw, position, expected] of cases) {
    assert.equal(assetClassOf(raw, position), expected, `${raw} ${JSON.stringify(position)}`);
  }
});

test('funds reported as stock are recognised by name, and companies are left alone', () => {
  assert.equal(assetClassOf('STK', { symbol: 'VUAA', name: 'VANG S&amp;P500 USDA' }), 'ETF');
  assert.equal(assetClassOf('STK', { symbol: 'VWRA', name: 'VANG FTSE AW USDA' }), 'ETF');
  assert.equal(assetClassOf('STK', { symbol: 'EQQQ', name: 'INVESCO NASDAQ-100 DIST' }), 'ETF');
  assert.equal(assetClassOf('STK', { symbol: 'IVZ', name: 'Invesco Ltd' }), 'Stock');
  assert.equal(assetClassOf('STK', { symbol: 'AAPL', name: 'APPLE INC' }), 'Stock');
});

test('copy strategy preserves known underlying types and leaves missing types unknown', () => {
  for (const [raw, expected] of [
    ['ETF', 'ETF'],
    ['Crypto', 'Crypto'],
    ['BOND', 'Bond'],
  ]) {
    assert.equal(assetClassOf(raw, { copyName: 'Example strategy', symbol: 'EXAMPLE' }), expected);
  }
  assert.equal(assetClassOf(null, { copyName: 'Example strategy', symbol: 'EXAMPLE' }), 'Other');
});

test('a provider’s sector key reads as the sector it means; an unknown one is shown as written, never reassigned', () => {
  assert.equal(sectorLabel('realestate'), 'Real estate');
  assert.equal(sectorLabel('consumer_cyclical'), 'Consumer discretionary');
  assert.equal(sectorLabel('Basic_Materials'), 'Materials');
  assert.equal(sectorLabel('Technology'), 'Technology');
  assert.equal(sectorLabel('space_tourism'), 'Space tourism');
  assert.equal(sectorLabel(''), '');
});

test('a metal is known by its currency code only, so a company with a metal’s name keeps its logo', () => {
  for (const [symbol, metal] of [
    ['XAU', 'gold'],
    ['XAUUSD', 'gold'],
    ['XAG/EUR', 'silver'],
    ['xpt', 'platinum'],
    ['XPDUSD=X', 'palladium'],
  ]) {
    assert.equal(spotMetal(symbol), metal, symbol);
  }
  for (const symbol of ['GOLD', 'GLD', 'XPDV', 'XAUT', '', null, undefined]) assert.equal(spotMetal(symbol), null);
});
