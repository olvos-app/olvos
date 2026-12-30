// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Past markets: the data page's link, the file's yearly real returns, and reading it once. A synthetic workbook laid out
// like the public file; no real figures.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import * as XLSX from 'xlsx';

import { createMarketYears, fileLink, parseInWorker, parseYears } from '../../../server/planning/marketyears.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { marketWorkbook } from '../../fixtures/marketyears.mjs';

const workbook = ({ years = 120, stockGrowth = 1.05, bondGrowth = 1.02, crash = null } = {}) =>
  marketWorkbook({
    years,
    stockReturn: year => (year === crash ? -0.4 : stockGrowth - 1),
    bondReturn: () => bondGrowth - 1,
  });

test('the yearly real returns, January to January, for stocks and bonds', () => {
  const years = parseYears(workbook({ crash: 1950 }));
  // 120 Januaries make 119 whole years.
  assert.equal(years.length, 119);
  assert.equal(years[0].year, 1900);
  assert.ok(Math.abs(years[0].stocks - 0.05) < 1e-9);
  assert.ok(Math.abs(years[0].bonds - 0.02) < 1e-9);
  assert.ok(Math.abs(years.find(y => y.year === 1950).stocks + 0.4) < 1e-9);
});

test('a file that is not as expected is never read as numbers', () => {
  // Too short a record.
  assert.throws(() => parseYears(workbook({ years: 50 })), /unreadable/);
  // A return no real year has had: a misread column.
  assert.throws(() => parseYears(workbook({ stockGrowth: 5 })), /unreadable/);
  // No Data sheet.
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['x']]), 'Other');
  assert.throws(() => parseYears(XLSX.write(book, { type: 'buffer', bookType: 'biff8' })), /unreadable/);
});

test('the file link is taken only from the expected host, over HTTPS', () => {
  assert.equal(
    fileLink('<a href="//img1.wsimg.com/blobby/x/ie_data.xls?ver=1">ie_data</a>'),
    'https://img1.wsimg.com/blobby/x/ie_data.xls?ver=1',
  );
  assert.equal(fileLink('<a href="https://elsewhere.example/ie_data.xls">x</a>'), null);
  assert.equal(fileLink('<a href="http://img1.wsimg.com/ie_data.xls">x</a>'), null);
  assert.equal(fileLink('<p>nothing here</p>'), null);
});

test('read once and kept; not asked while outside data is off; a failure waits a day', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'olvos-market-years-'));
  const store = createStore(dir);
  try {
    const asked = [];
    let enabled = false;
    let broken = false;
    let clock = Date.parse('2026-11-01T12:00:00Z');
    const fetchImpl = async url => {
      asked.push(url);
      if (broken) return new Response('no', { status: 503 });
      if (url === 'https://shillerdata.com/') {
        return new Response('<a href="//img1.wsimg.com/f/ie_data.xls?ver=2">ie_data</a>', { status: 200 });
      }
      return new Response(workbook(), { status: 200 });
    };
    const years = createMarketYears(store, { fetchImpl, now: () => new Date(clock), enabled: () => enabled });
    assert.deepEqual(await years.get(), { available: false, reason: 'off' });
    assert.equal(asked.length, 0);
    enabled = true;
    const first = await years.get();
    assert.equal(first.available, true);
    assert.equal(first.from, 1900);
    assert.equal(asked.length, 2);
    // Kept: a month later nothing is asked again.
    clock += 30 * 86_400_000;
    assert.equal((await years.get()).available, true);
    assert.equal(asked.length, 2);
    // Old after half a year: asked again; when that fails, the kept years still answer, and the next try waits a day.
    clock += 200 * 86_400_000;
    broken = true;
    assert.equal((await years.get()).available, true);
    const tries = asked.length;
    assert.equal((await years.get()).available, true);
    assert.equal(asked.length, tries);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('only the old Excel container is read; a sheet claiming too many columns is not', () => {
  assert.throws(() => parseYears(Buffer.from('PK\u0003\u0004 not an old workbook')), /unreadable/);
  // The good file with one cell far to the right: only the width is wrong.
  const book = XLSX.read(workbook(), { type: 'buffer' });
  XLSX.utils.sheet_add_aoa(book.Sheets.Data, [['x']], { origin: 'CC1' });
  assert.throws(() => parseYears(XLSX.write(book, { type: 'buffer', bookType: 'biff8' })), /unreadable/);
});

test('each redirect is checked before it is followed, and nothing is asked once outside data is off', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'olvos-market-years-'));
  const store = createStore(dir);
  try {
    const asked = [];
    const other = createStore(mkdtempSync(join(dir, 'b-')));
    t.after(() => other.close());
    let enabled = true;
    // The page redirects to a private address: never asked.
    const away = createMarketYears(store, {
      parse: parseYears,
      fetchImpl: async url => {
        asked.push(url);
        return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:8080/admin' } });
      },
    });
    assert.equal((await away.get()).available, false);
    assert.deepEqual(asked, ['https://shillerdata.com/']);
    // Switched off while the page was being read: the file is never asked for.
    asked.length = 0;
    const later = createMarketYears(other, {
      parse: parseYears,
      enabled: () => enabled,
      fetchImpl: async url => {
        asked.push(url);
        enabled = false;
        return new Response('<a href="//img1.wsimg.com/f/ie_data.xls?ver=2">ie_data</a>', { status: 200 });
      },
    });
    assert.equal((await later.get()).available, false);
    assert.deepEqual(asked, ['https://shillerdata.com/']);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the workbook is read in a worker of its own', async () => {
  const years = await parseInWorker(workbook());
  assert.equal(years.length, 119);
  await assert.rejects(parseInWorker(Buffer.from('nonsense')), /unreadable/);
});
