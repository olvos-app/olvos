// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The local list of assets found or listed by an exchange: what a search finds first, and what a later write may change.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { withStore } from '../../lib/store.mjs';

const asset = (symbol, name, extra = {}) => ({ symbol, name, kind: 'ETF', ...extra });

test('a search puts the exact ticker or ISIN first, then tickers that start with it, then names', () =>
  withStore(({ catalogue }) => {
    catalogue.put(
      [
        asset('ZZZ', 'Something named SMP'),
        asset('SMPLONG', 'Longer ticker'),
        asset('SMP', 'Exact ticker', { isin: 'XX0000000019' }),
        asset('OTHER', 'Not found'),
      ],
      1,
    );
    const found = (text, limit = 10) => catalogue.find(text, limit).map(row => row.symbol);
    assert.deepEqual(found('smp'), ['SMP', 'SMPLONG', 'ZZZ']);
    assert.deepEqual(found('smp', 2), ['SMP', 'SMPLONG']);
    assert.deepEqual(found('xx0000000019'), ['SMP']);
    assert.deepEqual(found('%'), [], 'a wildcard typed is an ordinary character');
    assert.deepEqual(found('_'), []);
  }));

test('a lookup renames an asset; a list only fills what is missing', () =>
  withStore(({ catalogue }) => {
    catalogue.put([asset('AAA', 'Full Name', { currency: 'EUR' })], 1);
    catalogue.seed([asset('AAA', 'TERSE NM', { currency: 'USD', exchange: 'XTST', isin: 'XX0000000027' })], 2);
    assert.deepEqual(catalogue.get('AAA'), {
      symbol: 'AAA',
      name: 'Full Name',
      kind: 'ETF',
      exchange: 'XTST',
      currency: 'EUR',
      isin: 'XX0000000027',
    });
    catalogue.put([asset('AAA', 'Newer Name')], 3);
    assert.equal(catalogue.get('AAA').name, 'Newer Name');
    assert.equal(catalogue.get('AAA').isin, 'XX0000000027', 'what the lookup left out is kept');
    assert.equal(catalogue.get('NONE'), null);
  }));

test('a list that fails part way adds nothing', () =>
  withStore(({ catalogue }) => {
    const before = catalogue.count();
    assert.throws(() => catalogue.put([asset('GOOD', 'Good'), asset('BAD', null)], 1));
    assert.equal(catalogue.count(), before);
  }));
