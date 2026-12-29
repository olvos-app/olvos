// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Generated files and amounts for the statement readers: none may crash them, and none may be read as another figure.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as fc from 'fast-check';

import { readDate, readFile, readNumber } from '../../../server/sources/fileformats.mjs';
import { dateValid } from '../../../shared/core/domain.mjs';

// The same cases on every run, so an unrelated change never fails here; `npm run test:fuzz` tries new ones, many more.
const runs = Number(process.env.FUZZ_RUNS) || 0;
const settings = runs ? { numRuns: runs } : { numRuns: 300, seed: 20261229 };
const check = <T>(property: fc.IProperty<T>) => fc.assert(property, settings);

const cents = fc.integer({ min: -999_999_999_99, max: 999_999_999_99 });
const plain = (n: number) =>
  `${n < 0 ? '-' : ''}${Math.floor(Math.abs(n) / 100)}.${String(Math.abs(n) % 100).padStart(2, '0')}`;
const day = fc
  .date({ min: new Date('1970-01-01T00:00:00Z'), max: new Date('2099-12-31T00:00:00Z'), noInvalidDate: true })
  .map(d => d.toISOString().slice(0, 10));
const words = fc
  .string({ unit: 'grapheme', minLength: 1, maxLength: 40 })
  .map(s => s.replace(/\r/g, '').trim())
  .filter(Boolean);

test('an amount with cents reads the same however it is grouped, signed or marked', async () => {
  const style = fc.record({
    marks: fc.constantFrom(['', '.'], ['', ','], [',', '.'], ['.', ','], [' ', ','], ["'", '.'], ['\u00a0', ',']),
    before: fc.constantFrom('', '€', '$', 'EUR ', 'R$ ', 'US$'),
    after: fc.constantFrom('', ' €', ' EUR', ' zł', ' Kč'),
    minus: fc.constantFrom('before', 'after', 'inside', 'brackets', 'word'),
    sign: fc.constantFrom('-', '−', '–'),
    decimal: fc.constantFrom('.', ','),
  });
  await check(
    fc.property(cents, style, (n, { marks: [group, point], before, after, minus, sign, decimal }) => {
      const [whole, fraction] = plain(Math.abs(n)).split('.');
      const body = `${whole.replace(/\B(?=(\d{3})+$)/g, group)}${point}${fraction}`;
      const marked = before ? `${before}${body}` : `${body}${after}`;
      const written =
        n >= 0
          ? marked
          : {
              before: `${sign}${marked}`,
              after: `${marked}${sign}`,
              inside: before ? `${before}${sign}${body}` : `${body}${sign}${after}`,
              brackets: `(${marked})`,
              word: `${marked} DR`,
            }[minus];
      assert.equal(readNumber(written, decimal), n / 100, written);
    }),
  );
});

test('any text is a finite amount or none, and a real day or none', async () => {
  const near = fc.string({ unit: fc.constantFrom(..."0123456789.,-+()/ 'eEDR€$"), maxLength: 80 });
  await check(
    fc.property(fc.oneof(near, fc.string({ unit: 'binary' })), fc.constantFrom('ymd', 'dmy', 'mdy'), (text, order) => {
      const amount = readNumber(text);
      assert.ok(amount === null || Number.isFinite(amount), `${text} read as ${amount}`);
      const date = readDate(text, order);
      assert.ok(date === null || dateValid(date), `${text} read as ${date}`);
    }),
  );
});

test('a day reads back in every order it can be written', async () => {
  await check(
    fc.property(day, fc.constantFrom('-', '/', '.'), (date, sep) => {
      const [y, m, d] = date.split('-');
      assert.equal(readDate([y, m, d].join(sep), 'ymd'), date);
      assert.equal(readDate([d, m, y].join(sep), 'dmy'), date);
      assert.equal(readDate([m, d, y].join(sep), 'mdy'), date);
    }),
  );
});

interface Row {
  date: string | null;
  description: string;
  amount: number | null;
  externalId?: string;
}
/** The rows a file reads as, whichever way its format gives them. */
const rowsOf = (file: ReturnType<typeof readFile>): Row[] =>
  'rows' in file ? file.rows : (file.read as (mapping: unknown) => Row[])(file.mapping);

test('any file is read or refused with a reason, never a crash', async () => {
  const pieces = fc.constantFrom(
    ...['Date,Description,Amount\n', 'date;payee;debit;credit\n', 'Account,Date,Payee,Outflow,Inflow\n'],
    ...[
      'date,description,amount,type,category,split_id,external_id\n',
      '2026-01-02',
      '31/12/2026',
      '-12.34',
      '1.234,50',
    ],
    ...[
      '<OFX>',
      '<STMTRS>',
      '<STMTTRN>',
      '</STMTTRN>',
      '<TRNAMT>',
      '<DTPOSTED>',
      '20260102',
      '<LEDGERBAL>',
      '<ACCTID>',
    ],
    ...[
      '<BkToCstmrStmt>',
      '<Stmt>',
      '</Stmt>',
      '<Ntry>',
      '</Ntry>',
      '<Amt Ccy="EUR">',
      '</Amt>',
      '<Bal>',
      '&#1114112;',
    ],
    ...[
      '!Type:Bank\n',
      '!Account\n',
      "D1/ 5'26\n",
      'T-1.00\n',
      '^\n',
      '\n',
      ',',
      ';',
      '\t',
      '"',
      '""',
      '\r\n',
      '\u0000',
    ],
  );
  const soup = fc.array(fc.oneof(pieces, fc.string({ maxLength: 8 })), { maxLength: 60 }).map(list => list.join(''));
  await check(
    fc.property(fc.oneof(soup, fc.string({ unit: 'binary', maxLength: 400 })), text => {
      let file;
      try {
        file = readFile('statement.csv', text);
      } catch (error) {
        assert.ok(error instanceof Error && error.constructor === Error, String(error));
        assert.match(error.message, /^(This file|Save the spreadsheet|PDF statements)/);
        return;
      }
      for (const row of rowsOf(file)) {
        assert.ok(row.amount === null || typeof row.amount === 'number', `amount ${row.amount}`);
        assert.ok(Math.abs(row.amount ?? 0) !== Infinity, 'an infinite amount');
        assert.ok(row.date === null || typeof row.date === 'string', `date ${row.date}`);
      }
    }),
  );
});

const payments = fc.array(fc.record({ date: day, text: words, n: cents }), { minLength: 1, maxLength: 20 });

test('a CSV gives back every payment it was written with', async () => {
  const quoted = (s: string) => `"${s.replaceAll('"', '""')}"`;
  await check(
    fc.property(payments, fc.constantFrom(',', ';', '\t'), (list, sep) => {
      const lines = list.map(p => [p.date, quoted(p.text), plain(p.n)].join(sep));
      const file = readFile('bank.csv', [['Date', 'Description', 'Amount'].join(sep), ...lines].join('\n'));
      assert.deepEqual(
        rowsOf(file).map(r => [r.date, r.description, r.amount]),
        list.map(p => [p.date, p.text, p.n / 100]),
      );
    }),
  );
});

test('an OFX statement gives back every payment it was written with', async () => {
  const escaped = (s: string) =>
    s.replace(/[\n]/g, ' ').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  await check(
    fc.property(payments, list => {
      const entries = list.map(
        (p, i) =>
          `<STMTTRN><DTPOSTED>${p.date.replaceAll('-', '')}<TRNAMT>${plain(p.n)}<FITID>${i}<NAME>${escaped(p.text)}</STMTTRN>`,
      );
      const file = readFile(
        'bank.ofx',
        `<OFX><STMTRS><CURDEF>EUR<BANKTRANLIST>${entries.join('\n')}</BANKTRANLIST></OFX>`,
      );
      assert.deepEqual(
        rowsOf(file).map(r => [r.date, r.description, r.amount, r.externalId]),
        list.map((p, i) => [p.date, p.text.replace(/\n/g, ' '), p.n / 100, String(i)]),
      );
    }),
  );
});
