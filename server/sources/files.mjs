// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reading uploaded statement files (XLSX/CSV) into plain sheets of rows, plus locale-aware
// date/number parsing. Shared by every connector importer.
import { inflateRawSync } from 'node:zlib';

import ExcelJS from 'exceljs';
import JSZip from 'jszip';

import { dateValid, parseCSV } from '../../shared/core/domain.mjs';
import { decimal, hash } from '../storage/history.mjs';

export const key = value =>
  String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
/** No text a statement needs is longer; one long text can stand in every row, and each importer reads it again. */
const short = text => text.slice(0, 2000);
function cell(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value;
  if (typeof value === 'object') {
    if ('formula' in value || 'sharedFormula' in value) return { unsupportedFormula: true };
    if (Array.isArray(value.richText)) return short(value.richText.map(t => t.text).join(''));
    if ('text' in value) return short(String(value.text));
    return { unsupportedCell: true };
  }
  return typeof value === 'string' ? short(value) : value;
}
export function statementDate(value, format = 'dmy') {
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) throw Error('Invalid date.');
    return value.toISOString();
  }
  const s = String(value).trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?Z?)?$/.exec(s),
    parts;
  if (m) {
    parts = [+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)];
  } else {
    m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?: (\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
    if (!m) throw Error('Unsupported date. Choose ISO or day/month/year dates.');
    parts = [
      +m[3],
      format === 'mdy' ? +m[1] : +m[2],
      format === 'mdy' ? +m[2] : +m[1],
      +(m[4] || 0),
      +(m[5] || 0),
      +(m[6] || 0),
    ];
  }
  const [y, mo, d, h, mi, se] = parts,
    day = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  if (!dateValid(day) || h > 23 || mi > 59 || se > 59) throw Error('Invalid date.');
  return new Date(Date.UTC(y, mo - 1, d, h, mi, se)).toISOString();
}
export function statementNumber(value, format = 'dot') {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw Error('Invalid number.');
    return decimal(value);
  }
  let s = String(value)
    .trim()
    .replace(/[\s\u00a0]/g, '')
    .replace(/^(?:USD|EUR|GBP|CHF|JPY|\$|€|£)/i, '');
  if (/^\(.+\)$/.test(s)) s = `-${s.slice(1, -1)}`;
  if (format === 'comma') {
    if (!/^-?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?$/.test(s)) throw Error('Invalid comma-decimal number.');
    s = s.replace(/\./g, '').replace(',', '.');
  } else {
    if (!/^-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(s)) throw Error('Invalid dot-decimal number.');
    s = s.replace(/,/g, '');
  }
  return decimal(s);
}
const MAX_EXPANDED = 40_000_000;
/** More merged cells than any statement has, and few enough to read at once. */
const MAX_MERGED = 20_000;
/** As many cells and sheets as any statement has: ExcelJS builds each one before its own counts can be asked. */
const MAX_CELLS = 2_000_000;
const MAX_ROWS = 100_000;
const MAX_SHEETS = 30;
/** The parts a statement is read from, at the plain path ExcelJS looks for; every other one is left out. */
const PARTS =
  /^(?:\[Content_Types\]\.xml|_rels\/\.rels|docProps\/(?:app|core)\.xml|xl\/(?:workbook|sharedStrings|styles)\.xml|xl\/_rels\/workbook\.xml\.rels|xl\/worksheets\/sheet\d{1,6}\.xml)$/;
/** The ZIP part listed at `entry` (a central directory record), inflated; null when it is over `budget` bytes. */
function expanded(buffer, entry, budget) {
  const method = buffer.readUInt16LE(entry + 10);
  const compressed = buffer.readUInt32LE(entry + 20);
  const local = buffer.readUInt32LE(entry + 42);
  if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== 0x04034b50) throw Error('Invalid XLSX file.');
  const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
  if (start + compressed > buffer.length) throw Error('Invalid XLSX file.');
  if (method === 0) return compressed > budget ? null : buffer.subarray(start, start + compressed);
  if (method !== 8) throw Error('This workbook uses unsupported compression.');
  try {
    return inflateRawSync(buffer.subarray(start, start + compressed), { maxOutputLength: Math.max(1, budget) });
  } catch (error) {
    if (error?.code === 'ERR_BUFFER_TOO_LARGE' || error instanceof RangeError) return null;
    throw Error('Invalid XLSX file.', { cause: error });
  }
}
/** The workbook's parts by name, each inflated here under one budget: nothing else in the file is read again. */
function xlsxParts(buffer) {
  const parts = new Map();
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw Error('Invalid XLSX file.');
  const count = buffer.readUInt16LE(end + 10),
    offset = buffer.readUInt32LE(end + 16);
  if (count > 2000 || count === 65535 || offset >= buffer.length) {
    throw Error('This workbook is too large or uses unsupported ZIP64 encoding.');
  }
  let cursor = offset,
    total = 0;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw Error('Invalid XLSX directory.');
    }
    // What each part really expands to, not what the file says it does: inflated here with a hard ceiling, so a part
    // that claims a kilobyte and holds gigabytes stops at the budget instead of filling memory later.
    const data = expanded(buffer, cursor, MAX_EXPANDED - total);
    total += data?.length ?? MAX_EXPANDED;
    if (!data || total > MAX_EXPANDED) throw Error('Expanded workbook exceeds 40 MB.');
    const n = buffer.readUInt16LE(cursor + 28),
      extra = buffer.readUInt16LE(cursor + 30),
      comment = buffer.readUInt16LE(cursor + 32);
    if (cursor + 46 + n + extra + comment > buffer.length) throw Error('Invalid XLSX directory.');
    const name = buffer.subarray(cursor + 46, cursor + 46 + n).toString();
    if (/vbaProject\.bin$/i.test(name)) throw Error('Macro-enabled workbooks are not supported.');
    if (PARTS.test(name.replace(/^\//, ''))) parts.set(name.replace(/^\//, ''), data.toString('utf8'));
    cursor += 46 + n + extra + comment;
  }
  return parts;
}
/** How many cells a sheet's merged ranges cover ("A1:C3" is nine). ExcelJS builds every one of them while reading. */
function mergedCells(xml) {
  const column = letters => [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0);
  let cells = 0;
  for (const [, attributes] of xml.matchAll(/<(?:\w+:)?mergeCell\b([^<>]*)>/g)) {
    // The range and nothing else, so no second one can hide beside it.
    const range = /^\s+ref\s*=\s*["']\$?([A-Z]{1,3})\$?(\d{1,7}):\$?([A-Z]{1,3})\$?(\d{1,7})["']\s*\/?$/i.exec(
      attributes,
    );
    if (!range) return Infinity; // not how a statement writes a range, so not one to try
    const [, a, from, b, to] = range;
    cells += (Math.abs(column(b.toUpperCase()) - column(a.toUpperCase())) + 1) * (Math.abs(to - from) + 1);
  }
  return cells;
}
/** A part without one of its elements, found by walking from tag to tag so unclosed ones can't make it rescan. */
function without(xml, tag) {
  const open = new RegExp(`<${tag}(?=[\\s/>])`, 'g');
  const close = new RegExp(`</${tag}\\s*>`, 'g');
  let out = '';
  let at = 0;
  for (;;) {
    open.lastIndex = at;
    const start = open.exec(xml)?.index;
    if (start === undefined) break;
    const tagEnd = xml.indexOf('>', start);
    if (tagEnd < 0) break;
    let end = tagEnd + 1;
    if (xml[tagEnd - 1] !== '/') {
      close.lastIndex = tagEnd;
      const closing = close.exec(xml);
      if (!closing) break;
      end = closing.index + closing[0].length;
    }
    out += xml.slice(at, start);
    at = end;
  }
  return out + xml.slice(at);
}
/**
 * Column widths and named ranges say nothing a statement needs, and ExcelJS builds every column and cell they cover: a
 * few bytes naming billions would fill the memory. One that can't be taken out cleanly refuses the file.
 */
function withoutRanges(xml, tag) {
  const rest = without(xml, tag);
  if (new RegExp(`<(?:[\\w.-]+:)?${tag}(?=[\\s/>])`).test(rest)) throw Error('Invalid XLSX file.');
  return rest;
}
// eToro exports (OpenXML SDK) use x:-prefixed elements, absolute part paths and table parts,
// none of which ExcelJS reads. Rewrite them into the plain form; cell data is unchanged.
async function normalizeXlsx(parts) {
  const zip = new JSZip();
  let merged = 0;
  let sheets = 0;
  const counted = { cells: 0, rows: 0 };
  for (const [name, text] of parts) {
    let xml = text;
    // Root-element prefix only (x:workbook, ap:Properties); docProps/core.xml keeps the cp: names ExcelJS expects.
    const root = /^\uFEFF?(?:<\?xml[^>]*\?>\s*)?<([A-Za-z_][\w.-]*):[^\s>]+(?=[\s>])([^>]*)>/.exec(xml),
      prefix = root && !/\sxmlns="/.test(root[2]) ? root[1] : null;
    if (prefix && (name.startsWith('xl/') || name === 'docProps/app.xml') && name.endsWith('.xml')) {
      xml = xml
        .replace(new RegExp(`<(/?)${prefix}:`, 'g'), '<$1')
        .replace(new RegExp(`xmlns:${prefix}=`, 'g'), 'xmlns=');
    }
    if (name.endsWith('.rels')) {
      const dir = name.replace(/_rels\/[^/]*$/, '');
      xml = xml
        // Bounded, so a hostile part can't make the patterns crawl.
        .replace(/<Relationship [^<>]{0,2000}\/>/g, rel => (rel.includes('relationships/table"') ? '' : rel))
        .replace(
          /Target="\/([^"<>]{0,2000})"/g,
          (_, target) => `Target="${dir && target.startsWith(dir) ? target.slice(dir.length) : target}"`,
        );
    }
    if (name === 'xl/workbook.xml') xml = withoutRanges(xml, 'definedNames');
    if (name.startsWith('xl/worksheets/')) {
      if (++sheets > MAX_SHEETS) throw Error('Too many worksheets.');
      for (const [, tag] of xml.matchAll(/<(?:\w+:)?(c|row)(?=[\s/>])/g)) counted[tag === 'c' ? 'cells' : 'rows']++;
      if (counted.cells > MAX_CELLS || counted.rows > MAX_ROWS) throw Error('Too many statement rows.');
      // Links point into a part that is left out (PARTS): the cell keeps its text, and ExcelJS would look for the rest.
      xml = withoutRanges(without(without(xml, 'tableParts'), 'hyperlinks'), 'cols');
      merged += mergedCells(xml);
      if (merged > MAX_MERGED) throw Error('Too many merged cells.');
    }
    zip.file(name, xml);
  }
  return zip.generateAsync({ type: 'nodebuffer' });
}
export async function readStatementFile(input) {
  if (
    typeof input.fileName !== 'string' ||
    !input.fileName.toLowerCase().match(/\.(xlsx|csv)$/) ||
    typeof input.content !== 'string' ||
    input.content.length > 11000000 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(input.content)
  ) {
    throw Error('Choose an XLSX or UTF-8 CSV statement (up to 8 MB).');
  }
  const bytes = Buffer.from(input.content, 'base64');
  if (bytes.length > 8000000 || !bytes.length) throw Error('Statement size must be between 1 byte and 8 MB.');
  if (input.fileName.toLowerCase().endsWith('.csv')) {
    return {
      fingerprint: hash(bytes.toString('base64')),
      sheets: [{ name: 'CSV', rows: parseCSV(bytes.toString('utf8'), input.delimiter === ';' ? ';' : ',') }],
    };
  }
  const parts = xlsxParts(bytes);
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(await normalizeXlsx(parts), {
      ignoreNodes: ['dataValidations', 'conditionalFormatting', 'drawing', 'extLst'],
    });
  } catch {
    throw Error('Could not read this XLSX workbook. Export an unencrypted Excel statement.');
  }
  if (workbook.worksheets.length > MAX_SHEETS) throw Error('Too many worksheets.');
  let rows = 0;
  let cells = 0;
  const sheets = workbook.worksheets.map(sheet => {
    const values = [];
    if (sheet.rowCount > 50001 || sheet.columnCount > 100) {
      throw Error('The statement exceeds 50,000 rows or 100 columns.');
    }
    const columns = Math.min(sheet.columnCount, 100); // counted once: each count goes through every row
    sheet.eachRow(row => {
      rows++;
      cells += columns;
      if (rows > MAX_ROWS || cells > 2 * MAX_CELLS) throw Error('Too many statement rows.');
      const data = [];
      for (let i = 1; i <= columns; i++) data.push(cell(row.findCell(i)?.value ?? null)); // without making the empty ones
      values.push(data);
    });
    return { name: sheet.name, rows: values };
  });
  return { fingerprint: hash(bytes.toString('base64')), sheets };
}
