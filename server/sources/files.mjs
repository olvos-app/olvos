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
function cell(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value;
  if (typeof value === 'object') {
    if ('formula' in value || 'sharedFormula' in value) return { unsupportedFormula: true };
    if (Array.isArray(value.richText)) return value.richText.map(t => t.text).join('');
    if ('text' in value) return String(value.text);
    return { unsupportedCell: true };
  }
  return value;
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
/** How many bytes the ZIP part listed at `entry` (a central directory record) inflates to, at most `budget` + 1. */
function expandedSize(buffer, entry, budget) {
  const method = buffer.readUInt16LE(entry + 10);
  const compressed = buffer.readUInt32LE(entry + 20);
  const local = buffer.readUInt32LE(entry + 42);
  if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== 0x04034b50) throw Error('Invalid XLSX file.');
  const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
  if (start + compressed > buffer.length) throw Error('Invalid XLSX file.');
  if (method === 0) return compressed;
  if (method !== 8) throw Error('This workbook uses unsupported compression.');
  try {
    return inflateRawSync(buffer.subarray(start, start + compressed), { maxOutputLength: Math.max(1, budget + 1) })
      .length;
  } catch (error) {
    if (error?.code === 'ERR_BUFFER_TOO_LARGE' || error instanceof RangeError) return budget + 1;
    throw Error('Invalid XLSX file.', { cause: error });
  }
}
function preflightXlsx(buffer) {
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
    total += expandedSize(buffer, cursor, MAX_EXPANDED - total);
    if (total > MAX_EXPANDED) throw Error('Expanded workbook exceeds 40 MB.');
    const n = buffer.readUInt16LE(cursor + 28),
      extra = buffer.readUInt16LE(cursor + 30),
      comment = buffer.readUInt16LE(cursor + 32);
    if (cursor + 46 + n + extra + comment > buffer.length) throw Error('Invalid XLSX directory.');
    if (/vbaProject\.bin$/i.test(buffer.subarray(cursor + 46, cursor + 46 + n).toString())) {
      throw Error('Macro-enabled workbooks are not supported.');
    }
    cursor += 46 + n + extra + comment;
  }
}
/** How many cells a sheet's merged ranges cover ("A1:C3" is nine). ExcelJS builds every one of them while reading. */
function mergedCells(xml) {
  const column = letters => [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0);
  let cells = 0;
  for (const [, attributes] of xml.matchAll(/<(?:\w+:)?mergeCell\b([^<>]*)>/g)) {
    const range = /ref\s*=\s*["']\$?([A-Z]{1,3})\$?(\d{1,7}):\$?([A-Z]{1,3})\$?(\d{1,7})["']/i.exec(attributes);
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
async function normalizeXlsx(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  for (const name of Object.keys(zip.files)) {
    const file = zip.file(name);
    if (!file) continue;
    if (/^xl\/tables\//.test(name)) {
      zip.remove(name);
      continue;
    }
    if (!/\.(xml|rels)$/.test(name)) continue;
    let xml = await file.async('string');
    const original = xml;
    // Root-element prefix only (x:workbook, ap:Properties); docProps/core.xml keeps the cp: names ExcelJS expects.
    const root = /^\uFEFF?(?:<\?xml[^>]*\?>\s*)?<([A-Za-z_][\w.-]*):[^\s>]+([^>]*)>/.exec(xml),
      prefix = root && !/\sxmlns="/.test(root[2]) ? root[1] : null;
    if (prefix && (/^\/?xl\//.test(name) || name === 'docProps/app.xml') && name.endsWith('.xml')) {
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
    // Matched as ExcelJS does: it reads "/xl/…" and "any/xl/worksheets/…" too.
    if (/^\/?xl\/workbook\.xml$/.test(name)) xml = withoutRanges(xml, 'definedNames');
    if (/xl\/worksheets\/sheet\d+\.xml/.test(name)) {
      xml = withoutRanges(without(xml, 'tableParts'), 'cols');
      if (mergedCells(xml) > MAX_MERGED) throw Error('Too many merged cells.');
    }
    if (xml !== original) zip.file(name, xml);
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
  preflightXlsx(bytes);
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(await normalizeXlsx(bytes), {
      ignoreNodes: ['dataValidations', 'conditionalFormatting', 'drawing', 'extLst'],
    });
  } catch {
    throw Error('Could not read this XLSX workbook. Export an unencrypted Excel statement.');
  }
  if (workbook.worksheets.length > 30) throw Error('Too many worksheets.');
  let rows = 0;
  const sheets = workbook.worksheets.map(sheet => {
    const values = [];
    if (sheet.rowCount > 50001 || sheet.columnCount > 100) {
      throw Error('The statement exceeds 50,000 rows or 100 columns.');
    }
    const columns = Math.min(sheet.columnCount, 100); // counted once: each count goes through every row
    sheet.eachRow(row => {
      rows++;
      if (rows > 100000) throw Error('Too many statement rows.');
      const data = [];
      for (let i = 1; i <= columns; i++) data.push(cell(row.getCell(i).value));
      values.push(data);
    });
    return { name: sheet.name, rows: values };
  });
  return { fingerprint: hash(bytes.toString('base64')), sheets };
}
