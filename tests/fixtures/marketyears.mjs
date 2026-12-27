// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A synthetic past-markets workbook laid out like the public monthly file (titles, headers over four rows, monthly rows
// with year.month dates, real total return indexes for stocks and bonds). Made-up figures only.
import * as XLSX from 'xlsx';

/**
 * @param {{ years?: number, from?: number, stockReturn?: (year: number) => number, bondReturn?: (year: number) => number }} [options]
 */
export function marketWorkbook({ years = 120, from = 1900, stockReturn = () => 0.05, bondReturn = () => 0.02 } = {}) {
  const blank = n => Array(n).fill(null);
  const header = (...words) => [...blank(9), words[0], ...blank(7), words[1], words[2]];
  const rows = [
    ['Synthetic market data'],
    [],
    header('Real', 'Monthly', 'Real'),
    header('Total', 'Total', 'Total'),
    header('Return', 'Bond', 'Bond'),
    [
      'Date',
      'P',
      'D',
      'E',
      'CPI',
      'Fraction',
      'Rate GS10',
      'Price',
      'Dividend',
      'Price',
      ...blank(7),
      'Returns',
      'Returns',
    ],
  ];
  let stocks = 100;
  let bonds = 1;
  for (let y = 0; y < years; y++) {
    const year = from + y;
    const s = (1 + stockReturn(year)) ** (1 / 12);
    const b = (1 + bondReturn(year)) ** (1 / 12);
    for (let month = 1; month <= 12; month++) {
      const row = blank(19);
      // As the file keeps them: October is year.1, the other months two decimals.
      row[0] = Number(`${year}.${String(month).padStart(2, '0')}`);
      row[9] = stocks;
      row[18] = bonds;
      rows.push(row);
      stocks *= s;
      bonds *= b;
    }
  }
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Disclaimer']]), 'Disclaimer');
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Data');
  return XLSX.write(book, { type: 'buffer', bookType: 'biff8' });
}

/** A fetch for the data page and its file, answering with `workbook`. */
export const marketFetch = workbook => async url =>
  String(url) === 'https://shillerdata.com/'
    ? new Response('<a href="//img1.wsimg.com/synthetic/ie_data.xls?ver=1">ie_data</a>', { status: 200 })
    : new Response(workbook, { status: 200 });
