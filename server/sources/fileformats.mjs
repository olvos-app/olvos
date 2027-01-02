// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reads bank and app files into one simple row shape. Nothing here touches stored data, and every format is read as
// plain text: XML is matched, never run through a parser that could fetch anything.
import { dateValid } from '../../shared/core/domain.mjs';
import { groupsValid, spacedValid } from '../../shared/core/grouping.mjs';
import { fail } from '../lib/errors.mjs';

const YNAB = ['account', 'date', 'payee', 'outflow', 'inflow'];
const ACTUAL = ['account', 'date', 'payee', 'notes', 'category', 'amount'];
const OLVOS = ['date', 'description', 'amount', 'type', 'category'];
/** Columns that say whether a payment went through. */
const STATE = ['state', 'status', 'transaction status'];
const REVOLUT = ['started date', 'completed date', 'amount', 'fee', 'state'];
const ALIASES = {
  date: [
    'date',
    'transaction date',
    'booking date',
    'value date',
    'posted',
    'posting date',
    'started date',
    'completed date',
    'ημερομηνία',
    'ημερομηνια',
    'buchungstag',
    'datum',
    'fecha',
    'data',
  ],
  description: [
    'description',
    'details',
    'payee',
    'merchant',
    'name',
    'memo',
    'narrative',
    'reference',
    'transaction',
    'περιγραφή',
    'περιγραφη',
    'verwendungszweck',
    'beschreibung',
    'concepto',
    'libellé',
    'libelle',
    'descrizione',
  ],
  amount: ['amount', 'value', 'transaction amount', 'ποσό', 'ποσο', 'betrag', 'importe', 'montant', 'importo'],
  debit: ['debit', 'withdrawal', 'withdrawals', 'money out', 'paid out', 'out', 'χρέωση', 'χρεωση', 'soll'],
  credit: ['credit', 'deposit', 'deposits', 'money in', 'paid in', 'in', 'πίστωση', 'πιστωση', 'haben'],
  // Which way an unsigned amount goes, when a column says so ("DEBIT", "CR"); a type column may say it too.
  direction: [
    'debit/credit',
    'credit/debit',
    'dr/cr',
    'cr/dr',
    'd/c',
    'c/d',
    'credit debit indicator',
    'soll/haben',
    's/h',
  ],
  currency: ['currency', 'ccy', 'währung', 'waehrung', 'devise', 'divisa', 'valuta', 'νόμισμα', 'νομισμα', 'moneda'],
  category: ['category'],
  type: ['type'],
  id: ['external_id', 'id', 'transaction id', 'reference number'],
};

/** The parts of a payment a column can hold. */
export const COLUMN_NAMES = Object.keys(ALIASES);
export const DATE_ORDERS = ['dmy', 'mdy', 'ymd'];
const MAX_COLUMNS = 500;
/** The most rows one file brings in: decades of an account's payments. */
export const MAX_ROWS = 50_000;
export const TOO_LONG = `This file has more than ${MAX_ROWS.toLocaleString('en')} rows. Split it and import each part.`;
const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = text =>
  text
    // A number past the last Unicode character is left as written rather than failing the whole file.
    .replace(/&#(\d{1,7});/g, (whole, n) => (Number(n) <= 0x10ffff ? String.fromCodePoint(Number(n)) : whole))
    .replace(/&(amp|lt|gt|quot|apos);/g, (_, name) => entities[name])
    .trim();

/** Rows of a delimited file, keeping quoted separators and line breaks inside fields. */
function delimited(text, delimiter) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const keep = () => {
    if (!row.some(f => f.trim())) return;
    if (rows.length > MAX_ROWS) throw fail(TOO_LONG);
    rows.push(row);
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        field += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === delimiter) {
      if (row.length >= MAX_COLUMNS) throw fail('This file has too many columns.');
      row.push(field);
      field = '';
    } else if (c === '\n') {
      row.push(field);
      keep();
      row = [];
      field = '';
    } else if (c !== '\r') {
      field += c;
    }
  }
  row.push(field);
  keep();
  return rows;
}

/** The separator that gives the most lines the same number of columns: commas inside a semicolon file's text don't win. */
function bestDelimiter(text) {
  const sample = text.split('\n').slice(0, 20).join('\n');
  const score = d => {
    const widths = delimited(sample, d).map(row => row.length);
    const counts = Map.groupBy(widths, w => w);
    const [width, rows] = [...counts].sort((a, b) => b[1].length - a[1].length || b[0] - a[0])[0] ?? [1, []];
    return width > 1 ? rows.length * 1000 + width : 0;
  };
  return [',', ';', '\t', '|'].map(d => [d, score(d)]).sort((a, b) => b[1] - a[1])[0][0];
}

// A currency mark at either end: a symbol ("€", "$"), letters with or without one ("EUR", "R$", "US$", "Rs.", "S/",
// "Kč", "zł", "円"). A lone Latin letter right against the digits is a typo ("O100", "100O"), except the rand's and
// quetzal's "R" and "Q" before them; a size word ("10 k", "2 Mio") is never a currency, so such an amount is unreadable.
const ONE_MARK = String.raw`(?:(?!\p{Script=Latin})\p{L})`;
const CURRENCY_BEFORE = new RegExp(
  String.raw`^(?:\p{Sc}+|\p{L}{2,4}[.$/]?\p{Sc}?|\p{L}[.$/]\p{Sc}?|\p{L}(?=[\s\p{Sc}])|[RQ](?=\d)|${ONE_MARK})\s*`,
  'u',
);
const CURRENCY_AFTER = new RegExp(
  String.raw`(?:\s*(?!(?:k|m|mn|mio|mill?|bn|mrd|tsd|th)\.?$)(?:\p{L}{2,4}|${ONE_MARK})\.?|\s*\p{Sc}+)$`,
  'iu',
);

/** No amount or date is written longer than this; a longer cell isn't read as one, so a hostile file can't make the patterns crawl. */
const LONGEST = 64;

/**
 * "1.234,56", "1,234.56", "1'234.50", "(12.34)", "12.34-", "12,00 DR" and "€12" all become a plain signed number.
 * The amount decides its own decimal separator: the last of two kinds, or a lone one not followed by exactly three
 * digits. Only a lone separator before three digits ("1.500") is read with the file's `decimal`.
 */
export function readNumber(text, decimal = '.') {
  const cell = String(text ?? '').trim();
  if (!cell || cell.length > LONGEST) return null;
  // A dash right after the decimal mark stands for no cents ("5.–", "5,--"), not for a minus.
  const written = cell.replace(/(\d[.,])[-−–]{1,2}(?!\d)/, '$1');
  if (/\de[+-]?\d/i.test(written)) return null; // scientific notation is no statement amount
  const negative =
    /^\(.*\)$/.test(written) ||
    /\d[^\d]*[-−–]\D*$/.test(written) ||
    /^[^\d]*[-−–]/.test(written) ||
    /(?:^|[\s\d])(?:DR|DB|DEBIT)\.?$/i.test(written);
  // Only the decoration an amount may carry goes: brackets, a sign, a debit or credit word, a currency at either end.
  // Anything else left among the digits ("1O0", "12a") makes the amount unreadable instead of quietly shorter.
  const core = written
    .replace(/^\((.*)\)$/, '$1')
    .replace(/(?<=^|[\s\d])(?:DR|DB|DEBIT|CR|CREDIT)\.?$/i, '')
    .trim()
    .replace(/^[+\-−–]\s*/, '')
    .replace(/(?<=[\p{L}\p{Sc}])\s*[-−–]$/u, '')
    .replace(CURRENCY_BEFORE, '')
    .replace(CURRENCY_AFTER, '')
    .replace(/^[+\-−–]\s*/, '')
    .replace(/\s*[-−–]$/, '')
    .trim();
  if (!/^[\d.,\s'’]+$/u.test(core) || !/\d/.test(core) || !spacedValid(core)) return null;
  const raw = core.replace(/[^\d.,]/g, '');
  const point = decimalPoint(raw, decimal);
  const at = point ? raw.lastIndexOf(point) : -1;
  const whole = at < 0 ? raw : raw.slice(0, at);
  const fraction = at < 0 ? '' : raw.slice(at + 1);
  // Separators in the whole part group thousands where thousands go: "1..23" or "1.2.3" is a typo, not 123.
  const group = point ? (point === '.' ? ',' : '.') : (/[.,]/.exec(whole)?.[0] ?? null);
  if (!/^\d*$/.test(fraction) || whole.includes(point ?? '\0') || !groupsValid(whole, group)) return null;
  const plain = `${whole.replace(/[.,]/g, '')}${at < 0 ? '' : `.${fraction}`}`;
  if (!/\d/.test(plain)) return null;
  return (negative ? -1 : 1) * Number(plain);
}

/** Which separator in an amount's digits is its decimal point; null when there is none (only grouping, or neither). */
function decimalPoint(raw, decimal) {
  const dot = raw.lastIndexOf('.');
  const comma = raw.lastIndexOf(',');
  if (dot >= 0 && comma >= 0) return dot > comma ? '.' : ',';
  const sep = dot >= 0 ? '.' : comma >= 0 ? ',' : null;
  if (!sep) return null;
  if (raw.indexOf(sep) !== raw.lastIndexOf(sep)) return null; // "1.234.567": grouping only
  return raw.length - raw.indexOf(sep) - 1 !== 3 || sep === decimal ? sep : null;
}

// Only a value's end is looked at (an amount is short), so a hostile cell can't make the pattern crawl.
const ending = value => String(value).trim().slice(-64);
/**
 * The decimal separator a file writes: from amounts that show it (both kinds, or a lone one before one, two or more than
 * three digits). A file of whole amounts only ("-15.990", "450.000") groups thousands with that separator, so its
 * decimal is the other one; no currency kept here has three decimals.
 */
const guessDecimal = values => {
  const votes = { '.': 0, ',': 0 };
  const grouped = { '.': 0, ',': 0 };
  for (const value of values) {
    const raw = ending(value).replace(/[^\d.,]/g, '');
    const sep = decimalPoint(raw, '?');
    if (sep) votes[sep]++;
    else if (raw.includes('.') !== raw.includes(',')) grouped[raw.includes('.') ? '.' : ',']++;
  }
  if (votes[','] !== votes['.']) return votes[','] > votes['.'] ? ',' : '.';
  return grouped['.'] > grouped[','] ? ',' : '.';
};

const pad = n => String(n).padStart(2, '0');
const parts = text =>
  String(text ?? '')
    .trim()
    .slice(0, LONGEST)
    // QIF dates may be padded with spaces ("1/ 5'26"): they are dropped beside a separator, so the date's first word is whole.
    .replace(/\s*([-/.'])\s*/g, '$1')
    .split(/[T\s]/)[0]
    .replace(/'/g, '/')
    .split(/[-/.]/);
/** Which order the dates are in. `sure` is false when every date could be read two ways. */
export function guessDates(values) {
  const rows = values.map(parts).filter(p => p.length === 3);
  if (rows.length && rows.every(p => p[0].length === 4)) return { dates: 'ymd', sure: true };
  const dayFirst = rows.some(p => Number(p[0]) > 12);
  const monthFirst = rows.some(p => Number(p[1]) > 12);
  if (dayFirst !== monthFirst) return { dates: dayFirst ? 'dmy' : 'mdy', sure: true };
  return { dates: 'dmy', sure: false };
}
export function readDate(text, order) {
  const p = parts(text);
  if (p.length !== 3) return null;
  const [y, m, d] = order === 'ymd' ? p : order === 'mdy' ? [p[2], p[0], p[1]] : [p[2], p[1], p[0]];
  const year = y.length === 2 ? `20${y}` : y;
  const date = `${year.trim().padStart(4, '0')}-${pad(Number(m))}-${pad(Number(d))}`;
  const check = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== date ? null : date;
}

function headerRow(rows) {
  const known = new Set(Object.values(ALIASES).flat());
  const scores = rows.slice(0, 15).map(row => row.filter(c => known.has(c.trim().toLowerCase())).length);
  return Math.max(0, scores.indexOf(Math.max(...scores)));
}
const pick = (headers, names) => headers.find(h => names.includes(h.toLowerCase())) ?? null;

const looksLikeDate = value => {
  const p = parts(value);
  return p.length === 3 && p.every(part => /^\d{1,4}$/.test(part.trim()));
};
const looksLikeAmount = value => !looksLikeDate(value) && !/[a-z]{4,}/i.test(value) && readNumber(value) !== null;

/** Whether a file starts with data: no column name anywhere near the top, and a first row with a date and an amount. */
function headerless(rows) {
  const known = Object.values(ALIASES).flat();
  if (rows.slice(0, 15).some(row => row.some(c => known.includes(c.trim().toLowerCase())))) return false;
  const first = rows[0] ?? [];
  return first.some(looksLikeDate) && first.some(looksLikeAmount);
}

/** Numbered columns: the date is the one that holds dates, the amount the one of numbers, the text the wordiest. */
function guessByContent(headers, rows) {
  const values = i => rows.map(r => (r[i] ?? '').trim()).filter(Boolean);
  const sample = rows.slice(0, 500); // enough to tell a column by
  const sampled = i => sample.map(r => (r[i] ?? '').trim()).filter(Boolean);
  const mostly = (i, test) => {
    const list = sampled(i);
    return list.length > 0 && list.filter(test).length / list.length >= 0.7;
  };
  const indexes = headers.map((_, i) => i);
  const date = indexes.find(i => mostly(i, looksLikeDate));
  // Money is written with a sign, a decimal mark or a currency; a column of plain whole numbers is a reference or a
  // row number, so it's never taken for the amount.
  // A sign at either end, a currency, or a decimal mark before one or two digits (or grouping in threes); a letter or a
  // dash between digits is a reference ("TX-884512", "8327-91234").
  const money = value =>
    looksLikeAmount(value) &&
    !/\d[\p{L}-]+\d/u.test(value) &&
    (/^(?:[A-Z]{3})?[\s\p{Sc}]*[-−–+(]|[-−–)]$|\p{Sc}/u.test(value) ||
      /\d[.,]\d{1,2}(?!\d)|\d[.,']\d{3}(?:[.,']\d{3})*(?:[.,]\d+)?$/u.test(value));
  const amount = indexes.find(i => i !== date && mostly(i, money));
  const letters = headers.map((_, i) =>
    sampled(i).reduce((sum, v) => sum + (v.slice(0, 200).match(/\p{L}/gu)?.length ?? 0), 0),
  );
  const description = indexes.filter(i => i !== date && i !== amount).sort((a, b) => letters[b] - letters[a])[0];
  const name = i => (i === undefined ? null : headers[i]);
  const mapping = { ...Object.fromEntries(Object.keys(ALIASES).map(key => [key, null])) };
  Object.assign(mapping, { date: name(date), amount: name(amount), description: name(description) });
  const { dates } = guessDates(date === undefined ? [] : values(date));
  // Never sure: the columns were guessed, so the preview always shows how it read them.
  return {
    mapping: { ...mapping, dates, decimal: guessDecimal(amount === undefined ? [] : values(amount)) },
    sure: false,
  };
}

/** A first guess at what each column means, from its name. */
function guessMapping(headers, rows) {
  const column = name => pick(headers, ALIASES[name]);
  const mapping = Object.fromEntries(Object.keys(ALIASES).map(name => [name, column(name)]));
  const values = name => rows.map(r => r[headers.indexOf(mapping[name])] ?? '').filter(Boolean);
  const { dates, sure } = guessDates(values('date'));
  const decimal = guessDecimal([...values('amount'), ...values('debit'), ...values('credit')]);
  return { mapping: { ...mapping, dates, decimal }, sure };
}

/** -1 for money out ("DEBIT", "DR", "Soll"), 1 for money in ("CREDIT", "CR", "Haben"), 0 when a cell doesn't say. */
function directionOf(text) {
  const word = String(text ?? '')
    .trim()
    .toLowerCase();
  if (/^(debit|dbit|dr|db|d|soll|s|out|withdrawal)$/.test(word)) return -1;
  if (/^(credit|crdt|cr|c|haben|h|in|deposit)$/.test(word)) return 1;
  return 0;
}

/** `a - b` without float residue: both scaled to whole units of the finer one, as typed amounts carry few decimals. */
function difference(a, b) {
  const places = Math.max(...[a, b].map(n => (String(n).split('.')[1] ?? '').length));
  const scale = 10 ** Math.min(places, 8);
  return (Math.round(a * scale) - Math.round(b * scale)) / scale;
}

/** A payment that didn't happen, or hasn't yet: a later export has it once it is booked. */
const NOT_DONE = /^(?:reverted|declined|failed|cancell?ed|rejected|expired|pending|returned|voided)$/i;

/** One side of a debit and credit pair: an empty cell is nothing, one that can't be read makes the row unreadable. */
const side = (text, decimal) => (/^[-–—]?$/.test(text.trim()) ? 0 : (readNumber(text, decimal) ?? NaN));

/**
 * The rows of an Olvos export with each split's parts put back as one payment. A file from before splits were marked is
 * told by the id its parts share, which no two payments of an account do.
 */
function joinSplits(rows) {
  const payments = new Map();
  rows.forEach(({ splitId, inAccount, ...row }, i) => {
    const shared = [inAccount, row.date, row.description];
    const key =
      row.kind === 'Expense' && (splitId || row.externalId) && Number.isFinite(row.amount)
        ? JSON.stringify(splitId ? ['split', splitId, ...shared] : ['id', row.externalId, ...shared])
        : i;
    const parts = payments.get(key);
    if (parts) parts.push(row);
    else payments.set(key, [row]);
  });
  return [...payments.values()].map(parts => {
    if (parts.length === 1) return parts[0];
    const main = parts.reduce((big, part) => (part.amount < big.amount ? part : big));
    return {
      ...main,
      amount: parts.reduce((sum, part) => difference(sum, -part.amount), 0),
      splits: parts.map(({ category, amount }) => ({ category, amount: Math.abs(amount) })),
    };
  });
}

function fromCsv(text, saved) {
  const all = delimited(text, bestDelimiter(text));
  const bare = headerless(all);
  if (all.length < (bare ? 1 : 2)) throw Error('This file has no rows to import.');
  const start = bare ? -1 : headerRow(all);
  // A file without a header row is all rows: its columns are numbered, and their meaning guessed from what they hold.
  const headers = bare ? all[0].map((_, i) => `Column ${i + 1}`) : all[start].map(h => h.trim());
  // Columns are looked up by name in every row; a statement has a few dozen at most, so a far wider file is refused
  // rather than read slowly.
  if (headers.length > MAX_COLUMNS) throw Error(`This file has more than ${MAX_COLUMNS} columns. Is it a statement?`);
  const body = (bare ? all : all.slice(start + 1)).filter(r => r.length >= Math.min(2, headers.length));
  const lower = headers.map(h => h.toLowerCase());
  const has = list => list.every(h => lower.includes(h));
  const at = (row, name) => row[lower.indexOf(name)]?.trim() ?? '';
  if (has(YNAB) || has(ACTUAL)) {
    const ynab = has(YNAB);
    const decimal = guessDecimal(body.flatMap(r => (ynab ? [at(r, 'outflow'), at(r, 'inflow')] : [at(r, 'amount')])));
    const { dates, sure } = guessDates(body.map(r => at(r, 'date')));
    return {
      format: ynab ? 'ynab' : 'actual',
      headers,
      mapping: { dates, decimal },
      sure,
      read: mapping =>
        body.map(r => {
          const payee = at(r, 'payee');
          const amount = ynab
            ? difference(side(at(r, 'inflow'), mapping.decimal), side(at(r, 'outflow'), mapping.decimal))
            : readNumber(at(r, 'amount'), mapping.decimal);
          const transfer = /^transfer\s*:/i.test(payee);
          return {
            date: readDate(at(r, 'date'), mapping.dates),
            description: payee || at(r, ynab ? 'memo' : 'notes') || (ynab ? at(r, 'category') : ''),
            amount,
            category: at(r, 'category'),
            note: at(r, ynab ? 'memo' : 'notes'),
            account: at(r, 'account'),
            ...(transfer ? { kind: 'Transfer', category: 'Internal transfer' } : {}),
          };
        }),
    };
  }
  // Numbered columns say nothing about the file, so another header-less file's choices aren't reused.
  const known = !bare && saved && headers.includes(saved.date);
  const guess = bare ? guessByContent(headers, body) : guessMapping(headers, body);
  const olvos = has(OLVOS);
  const chosen = known ? saved : guess.mapping;
  const codes = new Set(
    body
      .map(r => (r[headers.indexOf(chosen.currency ?? '')] ?? '').trim().toUpperCase())
      .filter(code => /^[A-Z]{3}$/.test(code)),
  );
  return {
    format: olvos ? 'olvos' : 'csv',
    headers,
    // Columns named by number had their meaning guessed: the preview always shows how they were read.
    guessed: bare,
    // The file's currency when its rows name only one, so a new account can start in it.
    currency: codes.size === 1 ? [...codes][0] : null,
    mapping: chosen,
    sure: known || guess.sure,
    needsMapping: !olvos,
    read: mapping => {
      const cell = (row, name) => (mapping[name] ? (row[headers.indexOf(mapping[name])] ?? '').trim() : '');
      // An Olvos export marks rows the bank hadn't booked: they are left out, as a later export will have them booked.
      // Other files say it in a state column; Revolut's lists reverted and declined payments beside the real ones.
      const state = pick(headers, STATE);
      const stateAt = state ? headers.indexOf(state) : -1;
      const booked = stateAt < 0 ? body : body.filter(r => !NOT_DONE.test((r[stateAt] ?? '').trim()));
      // Revolut writes the fee beside the amount, not in it: what left the account is both.
      const fees = has(REVOLUT) ? lower.indexOf('fee') : -1;
      // A reference can be shared by several payments (a standing order's, an invoice's), so by itself it names none.
      const numbered = new Map();
      const identity = (id, date, amount) => {
        if (!id || olvos) return id || undefined;
        const key = `${id}|${date}|${amount}`.slice(0, 150);
        const nth = (numbered.get(key) ?? 0) + 1;
        numbered.set(key, nth);
        return nth > 1 ? `${key}#${nth}` : key;
      };
      // A type column says which way only in a file whose amounts never carry a sign: in a signed file a positive
      // amount is money in, whatever its type code means.
      const written = mapping.amount ? booked.some(r => /[-−–+()]|(?:DR|CR|DB)\.?\s*$/i.test(cell(r, 'amount'))) : true;
      // With no amount column at all, nothing is readable as money: each row says so instead of reading as empty.
      const noAmount = !mapping.amount && !mapping.credit && !mapping.debit;
      const read = booked.map(r => {
        const kind = cell(r, 'type');
        const amount = noAmount
          ? NaN
          : mapping.amount
            ? readNumber(cell(r, 'amount'), mapping.decimal)
            : difference(side(cell(r, 'credit'), mapping.decimal), Math.abs(side(cell(r, 'debit'), mapping.decimal)));
        // A direction column always says which way; a type column only in a file of amounts written without signs.
        const way = directionOf(cell(r, 'direction')) || (written ? 0 : directionOf(kind));
        // An amount that can't be read stays unreadable: -Math.abs(null) would be -0, an empty line skipped unseen.
        const signed =
          amount === null || Number.isNaN(amount)
            ? NaN
            : ['Expense', 'Contribution'].includes(kind) || way < 0
              ? -Math.abs(amount)
              : way > 0
                ? Math.abs(amount)
                : amount;
        const currency = cell(r, 'currency').toUpperCase();
        const date = readDate(cell(r, 'date'), mapping.dates);
        const paid = fees < 0 ? signed : difference(signed, Math.abs(side(r[fees] ?? '', mapping.decimal)));
        return {
          date,
          description: cell(r, 'description'),
          amount: paid,
          category: cell(r, 'category'),
          externalId: identity(cell(r, 'id'), date, paid),
          ...(/^[A-Z]{3}$/.test(currency) ? { currency } : {}),
          ...(['Income', 'Expense', 'Transfer', 'Contribution'].includes(kind) ? { kind } : {}),
          ...(olvos ? { splitId: at(r, 'split_id'), inAccount: at(r, 'account') } : {}),
        };
      });
      return olvos ? joinSplits(read) : read;
    },
  };
}

/** Labels as they are, each that stands more than once with its place. */
function toldApart(labels) {
  const times = new Map();
  for (const label of labels) times.set(label, (times.get(label) ?? 0) + 1);
  return labels.map((label, i) => (times.get(label) === 1 ? label : `${label} (${i + 1})`));
}

function fromOfx(text) {
  const tag = (block, name) => decode(block.match(new RegExp(`<${name}>([^<\\r\\n]*)`, 'i'))?.[1] ?? '');
  // A download can hold several statements, each with its own account and CURDEF.
  const starts = [...text.matchAll(/<(?:CC)?STMTRS>/gi)].map(m => m.index);
  const blocks = starts.length > 1 ? starts.map((at, i) => text.slice(at, starts[i + 1])) : [text];
  const statements = blocks.map(block => ({
    currency: tag(block, 'CURDEF').toUpperCase() || null,
    statement: ofxStatement(block, tag),
    rows: [...block.matchAll(/<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>|$)/gi)].map(m => {
      const d = tag(m[1], 'DTPOSTED');
      return {
        date: d.length >= 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : null,
        description: [tag(m[1], 'NAME'), tag(m[1], 'MEMO')].filter(Boolean).join(' ') || tag(m[1], 'PAYEE'),
        amount: readNumber(tag(m[1], 'TRNAMT')),
        externalId: tag(m[1], 'FITID') || undefined,
      };
    }),
  }));
  const identities = new Set(statements.map(s => s.statement.identity).filter(Boolean));
  if (identities.size > 1) {
    // Several named accounts: each row says which (its identifier's last characters) and goes where chosen.
    const labels = statements.map(s =>
      s.statement.identity ? masked(s.statement.identity) : s.statement.institution || '?',
    );
    const unique = toldApart(labels);
    return {
      format: 'ofx',
      rows: statements.flatMap((s, i) => s.rows.map(row => ({ ...row, account: unique[i], currency: s.currency }))),
      currency: statements[0].currency,
    };
  }
  return {
    format: 'ofx',
    rows: statements.flatMap(s => s.rows.map(row => ({ ...row, currency: s.currency || statements[0].currency }))),
    currency: statements[0].currency,
    statement: statements[0].statement,
    // How many statements the file holds: the statement's balance is only the first one's.
    statements: statements.length,
  };
}

const masked = identity => `••${identity.slice(-4)}`;

/** An identifier as a statement writes it, compared without spaces or case; an IBAN is the same in every format. */
const identityOf = (id, scope = '') => {
  const plain = String(id ?? '')
    .replace(/\s+/g, '')
    .toUpperCase()
    .slice(0, 64);
  if (!/^[A-Z0-9-]{4,}$/.test(plain)) return null;
  return /^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(plain) ? `iban:${plain}` : `account:${scope}:${plain}`;
};
/** A dated closing balance: a signed number and a real calendar day, or null when either is missing or impossible. */
const balanceOf = (amount, date) => (Number.isFinite(amount) && dateValid(date) ? { amount, date } : null);

/** What an OFX statement says about its account: identity, bank, kind and the ledger balance on its day. */
function ofxStatement(text, tag) {
  const card = /<CCACCTFROM>|<CCSTMTRS>/i.test(text);
  const from = text.match(
    /<(?:BANK|CC)ACCTFROM>([\s\S]*?)(?:<\/(?:BANK|CC)ACCTFROM>|<\/?[A-Z]+STMTRS>|<BANKTRANLIST>|$)/i,
  );
  const block = from?.[1] ?? '';
  const ledger = text.match(/<LEDGERBAL>([\s\S]*?)(?:<\/LEDGERBAL>|<AVAILBAL>|<\/?STMTRS>|$)/i)?.[1] ?? '';
  const day = tag(ledger, 'DTASOF');
  const fi = text.match(/<FI>([\s\S]*?)(?:<\/FI>|<FID>|$)/i)?.[1] ?? '';
  const type = tag(block, 'ACCTTYPE').toUpperCase();
  return {
    identity: identityOf(tag(block, 'ACCTID'), tag(block, 'BANKID')),
    institution: tag(fi, 'ORG') || null,
    kind: card ? 'Debt' : 'Cash',
    type: card ? 'credit_card' : type === 'SAVINGS' ? 'savings' : type === 'CHECKING' ? 'checking' : null,
    balance: balanceOf(
      readNumber(tag(ledger, 'BALAMT')),
      day.length >= 8 ? `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}` : null,
    ),
    // The balance as written, for a comparison that must not pass it through a float.
    balanceText: tag(ledger, 'BALAMT') || null,
  };
}

/** Sections of a QIF file that are lists, not payments. */
const QIF_LISTS = /^!Type:(?:Cat|Class|Memorized|Security|Prices|Budget)\b/i;
const QIF_UNNAMED = 'Unnamed account';

function fromQif(text) {
  const read = record => {
    const fields = {};
    for (const line of record.split(/\r?\n/)) {
      if (line && !line.startsWith('!')) fields[line[0]] ??= line.slice(1).trim();
    }
    return fields;
  };
  // Each payment belongs to the account named last before it. Lists of accounts, categories and the like hold no payments.
  const list = [];
  let section = '';
  let named = {};
  for (const block of text.split(/^\^\s*$/m)) {
    const record = block.trim();
    if (!record) continue;
    section =
      record
        .match(/^!(?:Account|Type:.*)[ \t]*$/gim)
        ?.at(-1)
        .trim() ?? section;
    const fields = read(record);
    if (/^!Account$/i.test(section)) named = fields;
    else if (fields.D && (fields.T || fields.U) && !QIF_LISTS.test(section)) list.push({ ...fields, account: named });
  }
  const accounts = [...new Set(list.map(f => f.account.N || QIF_UNNAMED))];
  const several = accounts.length > 1;
  // The account header names the account and says whether it is a card; QIF carries no identifier or currency.
  named = list[0]?.account ?? named;
  const card = /^(CCard|Oth L)$/i.test(named.T ?? '');
  const { dates, sure } = guessDates(list.map(f => f.D));
  const order = sure ? dates : 'mdy'; // QIF comes from US software
  return {
    format: 'qif',
    // A statement is one account's: of several, each row says which it is of, and goes where chosen.
    ...(several
      ? {}
      : {
          statement: {
            name: named.N?.slice(0, 80) || null,
            kind: card ? 'Debt' : 'Cash',
            type: card ? 'credit_card' : null,
          },
        }),
    headers: [],
    mapping: { dates: order, decimal: guessDecimal(list.map(f => f.T ?? f.U)) },
    sure,
    read: mapping =>
      list.map(f => {
        const transfer = f.L?.startsWith('[');
        return {
          date: readDate(f.D, mapping.dates),
          description: f.P || f.M || '',
          amount: readNumber(f.T ?? f.U, mapping.decimal),
          note: f.P ? f.M : undefined,
          ...(several ? { account: f.account.N || QIF_UNNAMED } : {}),
          // A number field holds a cheque or reference number, or a word ("Deposit", "Transfer") that many rows share.
          externalId: f.N && /\S{6,}/.test(f.N) && /\d/.test(f.N) ? f.N : undefined,
          ...(transfer ? { kind: 'Transfer', category: 'Internal transfer' } : { category: f.L?.split(':').at(-1) }),
        };
      }),
  };
}

/**
 * The first `name` element from `from` in an XML text, read by walking from tag to tag: each step scans forward
 * once, so a file of unclosed tags can't make it rescan. Null when there is none, or it never closes.
 */
function element(text, name, from = 0) {
  const open = new RegExp(`<(?:\\w{1,20}:)?${name}(?:\\s[^<>]{0,500})?>`, 'g');
  open.lastIndex = from;
  const start = open.exec(text);
  if (!start) return null;
  const close = new RegExp(`</(?:\\w{1,20}:)?${name}>`, 'g');
  close.lastIndex = start.index + start[0].length;
  const end = close.exec(text);
  return end ? { inner: text.slice(start.index + start[0].length, end.index), next: close.lastIndex } : null;
}

function fromCamt(text) {
  const tag = (block, path) => {
    const found = element(block, path);
    return found ? decode(found.inner) : '';
  };
  // Each statement (an account report too) is read on its own: its entries, its account and its closing balance.
  const blocks = [];
  for (let found = element(text, '(?:Stmt|Rpt)'); found; found = element(text, '(?:Stmt|Rpt)', found.next)) {
    blocks.push(found.inner);
  }
  if (!blocks.length) blocks.push(text);
  const statements = blocks.map(block => {
    const account = tag(block, 'Acct');
    return {
      rows: camtRows(block, tag),
      currency:
        (tag(account, 'Ccy') || (block.match(/<(?:\w+:)?Amt\s+Ccy="([A-Za-z]{3})"/)?.[1] ?? '')).toUpperCase() || null,
      statement: camtStatement(block, account, tag),
    };
  });
  const identities = [...new Set(statements.map((s, i) => s.statement.identity ?? `#${i}`))];
  if (identities.length > 1) {
    // Several accounts in one file: each row says which, as the last characters of its identifier, and goes where chosen.
    const label = s => (s.statement.identity ? `••${s.statement.identity.slice(-4)}` : s.statement.institution || '?');
    const labels = statements.map(label);
    const unique = toldApart(labels);
    return {
      format: 'camt',
      // Each row keeps its own statement's currency: the accounts in one file need not share one.
      rows: statements.flatMap((s, i) => s.rows.map(row => ({ ...row, account: unique[i], currency: s.currency }))),
      currency: statements[0].currency,
    };
  }
  // One account over several statements (daily ones in one file): the latest closing balance is the account's.
  const latest = statements
    .map(s => s.statement.balance)
    .filter(Boolean)
    .sort((a, b) => a.date.localeCompare(b.date))
    .at(-1);
  return {
    format: 'camt',
    rows: statements.flatMap(s => s.rows.map(row => ({ ...row, currency: s.currency }))),
    currency: statements[0].currency,
    statement: { ...statements[0].statement, balance: latest ?? null },
  };
}

const longReference = ref => (/^\S{8,}$/.test(ref) && /\d/.test(ref) ? ref : null);

function camtRows(block, tag) {
  const entries = [];
  for (let found = element(block, 'Ntry'); found; found = element(block, 'Ntry', found.next)) entries.push(found.inner);
  return entries
    .filter(entry => !/PDNG|INFO/.test(tag(entry, 'Sts')))
    .map(entry => {
      const credit = tag(entry, 'CdtDbtInd') === 'CRDT';
      const party = credit ? tag(tag(entry, 'Dbtr') || '', 'Nm') : tag(tag(entry, 'Cdtr') || '', 'Nm');
      const when = tag(entry, 'BookgDt');
      const amount = Math.abs(readNumber(tag(entry, 'Amt')) ?? NaN);
      return {
        date: (tag(when, 'Dt') || tag(when, 'DtTm')).slice(0, 10) || null,
        description: [party, tag(entry, 'Ustrd'), tag(entry, 'AddtlNtryInf')].filter(Boolean)[0] ?? '',
        amount: credit ? amount : -amount,
        // The bank's reference is its own; an entry reference only numbers entries within one statement ("1", "2").
        externalId: tag(entry, 'AcctSvcrRef') || longReference(tag(entry, 'NtryRef')) || undefined,
      };
    });
}

/** What one CAMT.053 statement says about its account: IBAN (or other identifier), servicer and closing balance. */
function camtStatement(block, account, tag) {
  const servicer = tag(account, 'Svcr');
  let balance = null;
  for (let found = element(block, 'Bal'); found; found = element(block, 'Bal', found.next)) {
    if (tag(tag(tag(found.inner, 'Tp'), 'CdOrPrtry'), 'Cd') !== 'CLBD') continue;
    const amount = Math.abs(readNumber(tag(found.inner, 'Amt')) ?? NaN);
    // The day sits one level down (<Dt><Dt>…</Dt></Dt>, or <DtTm>), so the first date after a Dt tag is read.
    const when = found.inner.match(/<(?:\w{1,20}:)?Dt(?:Tm)?>\s*(\d{4}-\d{2}-\d{2})/)?.[1] ?? null;
    balance = balanceOf(tag(found.inner, 'CdtDbtInd') === 'DBIT' ? -amount : amount, when);
  }
  return {
    identity: identityOf(tag(account, 'IBAN')) ?? identityOf(tag(tag(account, 'Othr'), 'Id'), 'camt'),
    institution: tag(servicer, 'Nm') || tag(servicer, 'BICFI') || tag(servicer, 'BIC') || null,
    kind: 'Cash',
    type: null,
    balance,
  };
}

export const FORMAT_NAMES = {
  ofx: 'OFX/QFX statement',
  qif: 'QIF file',
  camt: 'CAMT.053 statement',
  ynab: 'YNAB export',
  actual: 'Actual Budget export',
  olvos: 'Olvos export',
  csv: 'CSV file',
};

/** Works out the format from the content, not the file name, and reads it. */
export function readFile(name, input, saved) {
  const text = String(input ?? '').replace(/^\uFEFF/, '');
  if (!text.trim()) throw Error('This file is empty.');
  if (text.startsWith('PK') || /\.(xlsx?|numbers|ods)$/i.test(name ?? '')) {
    throw Error('Save the spreadsheet as CSV first, then import that.');
  }
  if (/%PDF-/.test(text.slice(0, 20))) {
    throw Error('PDF statements can’t be read yet. Most banks also offer CSV or OFX.');
  }
  const start = text.trimStart().slice(0, 400);
  if (/OFXHEADER|<OFX>/i.test(start) || /<STMTTRN>/i.test(text)) return fromOfx(text);
  if (/BkToCstmrStmt|BkToCstmrAcctRpt/.test(text.slice(0, 2000))) return fromCamt(text);
  if (/^!(Type|Account|Option)/im.test(start)) return fromQif(text);
  return fromCsv(text, saved);
}
