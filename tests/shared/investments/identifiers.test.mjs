// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Telling apart securities that read the same in a list.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { listingsToTell } from '../../../shared/core/identifiers.mjs';
import { decodeEntities } from '../../../shared/core/text.mjs';

test('a ticker two listings share shows each listing, and nothing is added where nothing tells them apart', () => {
  const list = [
    { symbol: 'VWRL', name: 'Example All-World', exchange: 'XLON', isin: 'XX0000000001' },
    { symbol: 'vwrl', name: 'Example All-World', exchange: 'XAMS', isin: 'XX0000000001' },
    { symbol: 'AAPL', name: 'Example One', exchange: 'XNAS', isin: null },
    { symbol: null, name: 'Example Fund', exchange: null, isin: 'XX0000000002' },
    { symbol: null, name: 'Example Fund', exchange: null, isin: 'XX0000000003' },
    { symbol: 'SAME', name: 'Same', exchange: null, isin: null },
    { symbol: 'SAME', name: 'Same', exchange: null, isin: null },
  ];
  // One ISIN on two exchanges is two listings; identical rows stay as they are.
  assert.deepEqual(listingsToTell(list), ['XLON', 'XAMS', null, 'XX0000000002', 'XX0000000003', null, null]);
  // Different ISINs behind one ticker: each shows its exchange.
  const two = [
    { symbol: 'VWRL', name: 'A', exchange: 'XLON', isin: 'XX0000000001' },
    { symbol: 'VWRL', name: 'A', exchange: null, isin: 'XX0000000004' },
  ];
  assert.deepEqual(listingsToTell(two), ['XLON', 'XX0000000004']);
  // Same ticker, no identifiers, different names: different rows, but nothing known to show.
  assert.deepEqual(
    listingsToTell([
      { symbol: 'X', name: 'One' },
      { symbol: 'X', name: 'Two' },
    ]),
    [null, null],
  );
  assert.deepEqual(listingsToTell([]), []);
  // One exchange, two ISINs: the exchange tells nothing, so each shows its ISIN.
  const sameExchange = [
    { symbol: 'SYN', name: 'Synthetic Fund', exchange: 'XLON', isin: 'XX0000000005' },
    { symbol: 'SYN', name: 'Synthetic Fund', exchange: 'XLON', isin: 'XX0000000006' },
  ];
  assert.deepEqual(listingsToTell(sameExchange), ['XX0000000005', 'XX0000000006']);
  // Three listings where neither part alone tells the first apart: it shows both.
  assert.deepEqual(listingsToTell([...sameExchange, { ...sameExchange[0], exchange: 'XAMS' }]), [
    'XLON, XX0000000005',
    'XX0000000006',
    'XAMS',
  ]);
  // Same exchange and no ISIN on one side: what is known doesn't tell them apart, so nothing is made up.
  assert.deepEqual(
    listingsToTell([
      { symbol: 'Q', name: 'Q one', exchange: 'XLON', isin: null },
      { symbol: 'Q', name: 'Q two', exchange: 'XLON', isin: 'XX0000000007' },
    ]),
    [null, 'XX0000000007'],
  );
});

test('a character number that doesn’t exist is left as sent', () => {
  assert.equal(decodeEntities('A &#9999999999; &#38; B'), 'A &#9999999999; & B');
});
