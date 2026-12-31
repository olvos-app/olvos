// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A report's CSV is named and headed by the request that produced its rows. Synthetic figures only.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { csvCell, csvSafe } from '../../shared/core/csv.mjs';
import { exportState, reportCsv, reportFileName, sameRequest } from '../../src/lib/reportExport.mjs';

const october = {
  show: 'spending',
  by: 'category',
  over: 'total',
  from: '2026-10-01',
  to: '2026-10-31',
  currency: 'EUR',
  view: 'household',
};
const september = { ...october, from: '2026-09-01', to: '2026-09-30' };
const rows = { over: 'total', columns: [], rows: [{ name: 'Groceries', total: 12.5, cells: {} }] };
const done = { reading: false, failed: false };

test('every part of the request makes it a different question', () => {
  assert.equal(sameRequest(october, { ...october }), true);
  for (const [key, value] of Object.entries({
    show: 'income',
    by: 'merchant',
    over: 'month',
    from: '2026-09-01',
    to: '2026-09-30',
    currency: 'USD',
    view: 'me',
  })) {
    assert.equal(sameRequest(october, { ...october, [key]: value }), false, key);
  }
});

test('Export is ready only for a finished answer to the request on screen', () => {
  const answer = { request: october, result: rows };
  assert.equal(exportState(answer, october, done), 'ready');
  // Dates changed, the answer for October is still the last one held.
  assert.equal(exportState(answer, september, done), 'reading');
  assert.equal(exportState(answer, october, { reading: true, failed: false }), 'reading');
  assert.equal(exportState(null, october, done), 'reading');
  assert.equal(exportState(answer, october, { reading: false, failed: true }), 'failed');
  assert.equal(exportState({ request: october, result: { ...rows, rows: [] } }, october, done), 'empty');
});

test('the file name states the choices, dates, currency and view it holds', () => {
  assert.equal(reportFileName(september), 'olvos-report-spending-by-category-total-2026-09-01-to-2026-09-30-EUR.csv');
  assert.equal(
    reportFileName({ ...september, over: 'month', view: 'me', currency: 'USD' }),
    'olvos-report-spending-by-category-month-2026-09-01-to-2026-09-30-USD-mine.csv',
  );
  assert.equal(
    reportFileName({ ...october, from: '', to: '' }),
    'olvos-report-spending-by-category-total-all-time-EUR.csv',
  );
});

test('the CSV is a plain table', () => {
  const labels = { by: 'Category' };
  assert.equal(reportCsv(rows, { ...labels, total: 'Total' }, 'EUR'), 'Category,Total\nGroceries,12.50');
  const months = {
    over: 'month',
    columns: ['2026-08', '2026-09'],
    rows: [{ name: '=SUM(A1)', total: -3, cells: { '2026-09': -3 } }],
  };
  assert.equal(
    reportCsv(months, { ...labels, total: 'Total' }, 'EUR'),
    "Category,2026-08,2026-09,Total\n'=SUM(A1),0.00,-3.00,-3.00",
  );
});

test('an amount that isn’t known is an empty cell, never a zero', () => {
  const net = {
    over: 'month',
    columns: ['2026-08'],
    rows: [{ name: 'No tag', total: null, cells: { '2026-08': null } }],
  };
  assert.equal(reportCsv(net, { by: 'Tag', total: 'Total' }, 'EUR'), 'Tag,2026-08,Total\nNo tag,,');
});

test('a cell that would run as a formula is kept as text; a negative number stays a number', () => {
  assert.equal(csvSafe('+1 PAY'), "'+1 PAY");
  assert.equal(csvSafe('-3.00'), '-3.00');
  assert.equal(csvCell('a "b", c'), '"a ""b"", c"');
});

test('amounts keep the decimals of the report’s currency', () => {
  const rows = { over: 'total', columns: [], rows: [{ name: 'Food', total: 1500, cells: {} }] };
  const labels = { by: 'Category', total: 'Total' };
  assert.equal(reportCsv(rows, labels, 'JPY'), 'Category,Total\nFood,1500');
});
