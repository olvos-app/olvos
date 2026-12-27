// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Files made to hurt the server: cells and tags that would make a pattern crawl, and a workbook that claims to be
// small but inflates to gigabytes. Each is answered quickly, or refused, never by freezing the server.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';

import ExcelJS from 'exceljs';
import JSZip from 'jszip';

import { readDate, readFile, readNumber } from '../../../server/sources/fileformats.mjs';
import { readStatementFile } from '../../../server/sources/files.mjs';
import { taxCsv } from '../../../server/storage/export.mjs';

// Far above what these take on a slow machine, far below what a crawling pattern would.
const LIMIT_MS = 10_000;
const quickly = (fn, ms = LIMIT_MS) => {
  const start = performance.now();
  try {
    fn();
  } catch {
    // Refusing the file is fine; taking long is not.
  }
  const took = performance.now() - start;
  assert.ok(took < ms, `took ${Math.round(took)} ms`);
};

test('a cell or a file of unclosed tags made to make a pattern crawl is read in a moment', () => {
  quickly(() => readFile('hostile.csv', `Date,Description,Amount\n2026-01-01,x,",1${' '.repeat(400_000)}x1"\n`));
  // A very wide header with the columns that matter last.
  const wide = [...Array.from({ length: 40_000 }, (_, i) => `c${i}`), 'Date', 'Description', 'Amount'].join(',');
  quickly(() => readFile('wide.csv', `${wide}\n${`${','.repeat(40_000)}2026-01-01,x,1\n`.repeat(20)}`));
  assert.throws(() => readFile('wide.csv', `${wide}\n${','.repeat(40_000)}2026-01-01,x,1\n`), /columns/);
  const camt = `<Document><BkToCstmrStmt>${'<Ntry><Sts>'.repeat(200_000)}</BkToCstmrStmt></Document>`;
  quickly(() => readFile('hostile.xml', camt));
});

test('a CAMT entry is still read when it closes, and a character number past Unicode is kept as written', () => {
  const camt = `<Document><BkToCstmrStmt><Stmt><Ntry><Amt Ccy="EUR">12.50</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><Dt>2026-03-01</Dt></BookgDt><NtryDtls><TxDtls><RltdPties><Cdtr><Nm>Example &#99999999; Shop</Nm></Cdtr></RltdPties></TxDtls></NtryDtls></Ntry><Ntry><Amt Ccy="EUR">1.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts><Cd>PDNG</Cd></Sts></Ntry></Stmt></BkToCstmrStmt></Document>`;
  const read = readFile('statement.xml', camt);
  assert.deepEqual(
    read.rows.map(row => row.description),
    ['Example &#99999999; Shop'],
  );
});

/** One-part ZIP whose directory says the part is `claimed` bytes when it really inflates to `real`. */
function zipBomb(claimed, real) {
  const name = Buffer.from('xl/workbook.xml');
  const data = deflateRawSync(Buffer.alloc(real, 0x20));
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(claimed, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(claimed, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(0, 42);
  const directoryAt = local.length + name.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(directoryAt, 16);
  return Buffer.concat([local, name, data, central, name, end]);
}

test('a workbook that claims to be small but inflates past the budget is refused before it is opened', async () => {
  const bomb = zipBomb(1000, 60_000_000);
  assert.ok(bomb.length < 1_000_000, 'small enough to upload');
  await assert.rejects(
    readStatementFile({ fileName: 'statement.xlsx', content: bomb.toString('base64') }),
    /exceeds 40 MB/,
  );
});

test('a symbol or account name from a statement never runs as a formula in the tax CSV', () => {
  const csv = taxCsv({
    currency: 'EUR',
    disposals: [],
    income: [
      {
        kind: 'Dividend',
        account: '=HYPERLINK("x")',
        symbol: '@SUM(1)',
        date: '2026-01-01',
        currency: 'EUR',
        amount: '1.00',
        reportingAmount: '1.00',
      },
    ],
    unknowns: [],
  });
  assert.match(csv, /'=HYPERLINK/);
  assert.match(csv, /'@SUM/);
});

test('a long cell of spaces where an amount or a date belongs is refused at once', () => {
  const spaced = `1${' '.repeat(40_000)}1`;
  quickly(() => readNumber(spaced));
  quickly(() => readDate(spaced, 'dmy'));
  quickly(() => readFile('spaced.csv', `Date,Description,Amount\n${spaced},x,${spaced}\n`));
  assert.equal(readNumber(spaced), null);
});

test('merged cells covering more than any statement are refused before they are built', async () => {
  const workbook = async ref => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Statement');
    sheet.addRow(['Date', 'Amount']);
    sheet.addRow(['2026-01-01', 1]);
    sheet.mergeCells('A3:B3');
    const zip = await JSZip.loadAsync(await book.xlsx.writeBuffer());
    const part = 'xl/worksheets/sheet1.xml';
    zip.file(part, (await zip.file(part).async('string')).replace(/<mergeCell [^>]*>/, `<mergeCell ${ref}/>`));
    return {
      fileName: 'statement.xlsx',
      content: (await zip.generateAsync({ type: 'nodebuffer' })).toString('base64'),
    };
  };
  assert.equal((await readStatementFile(await workbook('ref="A3:B3"'))).sheets[0].rows[1][1], 1);
  for (const ref of ['ref="A1:XFD1048576"', "ref='A1:XFD1048576'", 'x="1" ref = "$A$1:$XFD$1048576"', 'ref="odd"']) {
    const start = performance.now();
    await assert.rejects(readStatementFile(await workbook(ref)), /Could not read this XLSX/, ref);
    assert.ok(performance.now() - start < LIMIT_MS, ref);
  }
});

/** A real workbook with its parts changed, or stored under another name. */
async function altered(change, rename = name => name) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('S');
  sheet.addRow(['Date', 'Amount']);
  sheet.addRow(['2026-01-05', 12.5]);
  const zip = await JSZip.loadAsync(await book.xlsx.writeBuffer());
  const out = new JSZip();
  for (const name of Object.keys(zip.files)) {
    if (!zip.files[name].dir) out.file(rename(name), change(name, await zip.file(name).async('string')));
  }
  return { fileName: 'statement.xlsx', content: (await out.generateAsync({ type: 'nodebuffer' })).toString('base64') };
}
const columns = (name, xml) =>
  name === 'xl/worksheets/sheet1.xml'
    ? xml.replace(/<sheetData/, '<cols><col min="1" max="2000000000" width="9"/></cols ><sheetData')
    : xml;
const names = (name, xml) =>
  name === 'xl/workbook.xml'
    ? xml.replace(
        /<\/sheets>/,
        '</sheets><definedNames><definedName name="a">S!$A$1:$XFD$1048576</definedName></definedNames>',
      )
    : xml;

test('columns or named ranges that cover billions of cells are left out, and the rows are still read', async () => {
  const start = performance.now();
  for (const file of [
    await altered(columns),
    await altered(names),
    await altered(columns, name => (name.startsWith('xl/') ? `/${name}` : name)),
  ]) {
    const { sheets } = await readStatementFile(file);
    assert.deepEqual(sheets[0].rows[1], ['2026-01-05', 12.5]);
  }
  // One left open can't be taken out, so the file is refused before ExcelJS sees it.
  const open = (name, xml) =>
    name === 'xl/worksheets/sheet1.xml' ? xml.replace(/<sheetData/, '<cols><col max="2000000000"/><sheetData') : xml;
  await assert.rejects(readStatementFile(await altered(open)), /Could not read/);
  assert.ok(performance.now() - start < LIMIT_MS);
});

test('an ordinary statement of thousands of rows is read in a moment', async () => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('S');
  for (let i = 0; i < 6000; i++) sheet.addRow(Array.from({ length: 15 }, (_, c) => `r${i}c${c}`));
  const content = Buffer.from(await book.xlsx.writeBuffer()).toString('base64');
  const start = performance.now();
  const { sheets } = await readStatementFile({ fileName: 'statement.xlsx', content });
  assert.equal(sheets[0].rows.length, 6000);
  assert.equal(sheets[0].rows[5999][14], 'r5999c14');
  assert.ok(performance.now() - start < 30_000, 'not a scan of every row for every cell');
});
