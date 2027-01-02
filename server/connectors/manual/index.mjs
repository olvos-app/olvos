// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Holdings added by hand, as buys and sales with quantity and price, valued at market like an imported statement.
import { createHash } from 'node:crypto';

import { currencies, dateValid } from '../../../shared/core/domain.mjs';
import { plainNumber, readNumber } from '../lib/numbers.mjs';
import { fromHistory } from '../lib/rebuilt.mjs';
import { defineConnector, toAmount } from '../sdk.mjs';

const SYMBOL = /^[A-Z0-9^][A-Z0-9.\-=^]{0,23}$/;
const COLUMNS = {
  symbol: /^(symbol|ticker)$/i,
  quantity: /^(quantity|shares|units)$/i,
  price: /^(price|price per unit|unit price)$/i,
  date: /^date$/i,
  name: /^name$/i,
};
/** One buy or sale as a history record. A sale is a negative quantity. */
export function holdingEntry({ symbol, name, assetClass, quantity, price, date, currency, id, contributor = null }) {
  const sold = quantity < 0;
  const amount = Math.abs(quantity) * price;
  return {
    externalId: id,
    date,
    kind: sold ? 'TradeClose' : 'TradeOpen',
    description: `${sold ? 'Sold' : 'Bought'} ${name || symbol}`.slice(0, 200),
    amount: toAmount((sold ? amount : -amount).toFixed(currencies[currency] ?? 2), currency),
    currency,
    positionId: symbol,
    symbol,
    quantity: plainNumber(Math.abs(quantity).toPrecision(12)),
    price: plainNumber(price.toPrecision(12)),
    ...(name ? { name: String(name).slice(0, 120) } : {}),
    ...(assetClass ? { assetClass } : {}),
    // Units bought into a pension: who paid for them, you or an employer. Said only when given; never guessed.
    ...(contributor && !sold ? { contributor } : {}),
  };
}

/** A hand-entered unit price for an unquoted fund: a zero adjustment, never a trade or cash, carrying the price. */
export function unitPriceEntry({ symbol, name, price, date, currency, id }) {
  return {
    externalId: id,
    date,
    kind: 'Adjustment',
    description: `Unit price of ${name || symbol}`.slice(0, 200),
    amount: toAmount((0).toFixed(currencies[currency] ?? 2), currency),
    currency,
    symbol,
    unitPrice: plainNumber(price.toPrecision(12)),
    ...(name ? { name: String(name).slice(0, 120) } : {}),
  };
}

/**
 * A fund's unit prices typed by hand in one account's own records, as daily closes (one per day, the first kept), up to
 * `to`. They belong to that account alone: they are never published as a shared price history, as a code typed by hand
 * can name a different fund for someone else.
 */
export function typedCloses(activities, symbol, currency, to = '9999-12-31') {
  const days = new Map();
  for (const a of activities ?? []) {
    if (!a.unitPrice || a.symbol !== symbol || a.currency !== currency) continue;
    const date = String(a.date).slice(0, 10);
    if (date <= to && !days.has(date)) days.set(date, String(a.unitPrice));
  }
  return [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, close]) => ({ date, close, adjClose: close }));
}

/** What makes two rows of a list the same buy or sale. */
const contentsOf = r =>
  JSON.stringify([r.symbol, r.kind, Number(r.quantity), Number(r.price), String(r.date).slice(0, 10)]);

/**
 * A CSV list: symbol, quantity, price and date (name optional). A negative quantity is a sale. A row is known by its
 * contents and its place among equal ones, so a list edited elsewhere adds only what is new; a row saved under another
 * id (`saved`, the archive's activity) keeps it.
 */
export function parseHoldingsList(file, { archive, saved = [] } = {}) {
  const currency =
    String(archive?.externalAccountId || '')
      .split(':')
      .at(-1) || 'EUR';
  const entries = [];
  const errors = [];
  const ignored = [];
  const before = new Map();
  for (const row of saved) {
    if (!/^manual:[0-9a-f]{32}$/.test(row.externalId ?? '')) continue; // typed one by one: never a list's row
    const key = contentsOf(row);
    if (!before.has(key)) before.set(key, []);
    before.get(key).push(row.externalId);
  }
  for (const ids of before.values()) ids.sort();
  const seen = new Map();
  for (const sheet of file.sheets) {
    const header = sheet.rows.findIndex(
      row =>
        row.some(c => COLUMNS.symbol.test(String(c).trim())) && row.some(c => COLUMNS.quantity.test(String(c).trim())),
    );
    if (header < 0) {
      ignored.push(sheet.name);
      continue;
    }
    const names = sheet.rows[header].map(c => String(c).trim());
    const col = Object.fromEntries(Object.entries(COLUMNS).map(([k, re]) => [k, names.findIndex(n => re.test(n))]));
    sheet.rows.slice(header + 1).forEach((row, i) => {
      if (!row.some(c => String(c ?? '').trim())) return;
      const line = header + i + 2;
      const symbol = String(row[col.symbol] ?? '')
        .trim()
        .toUpperCase();
      const amounts = [row[col.quantity], col.price >= 0 ? row[col.price] : null].map(cell => readNumber(cell));
      const [quantity, price] = amounts.map(read => read.value);
      const date = String(row[col.date] ?? '')
        .trim()
        .slice(0, 10);
      if (!SYMBOL.test(symbol)) {
        return void errors.push({ sheet: sheet.name, row: line, message: 'Missing or invalid symbol.' });
      }
      if (amounts.some(read => read.ambiguous)) {
        return void errors.push({
          sheet: sheet.name,
          row: line,
          message: 'A number like “1,500” could be 1500 or 1.5. Write it as 1500 or 1.5.',
        });
      }
      if (!quantity) return void errors.push({ sheet: sheet.name, row: line, message: 'Missing quantity.' });
      if (price === null || price < 0) {
        return void errors.push({ sheet: sheet.name, row: line, message: 'Missing price.' });
      }
      if (!dateValid(date)) {
        return void errors.push({ sheet: sheet.name, row: line, message: 'Missing or invalid date (use YYYY-MM-DD).' });
      }
      const name = col.name >= 0 ? String(row[col.name] ?? '').trim() : '';
      const record = holdingEntry({ symbol, name, quantity, price, date, currency, id: null });
      const contents = contentsOf(record);
      const n = seen.get(contents) ?? 0;
      seen.set(contents, n + 1);
      record.externalId =
        before.get(contents)?.[n] ??
        `manual:${createHash('sha256')
          .update(JSON.stringify([contents, n]))
          .digest('hex')
          .slice(0, 32)}`;
      entries.push({ kind: 'activity', record });
    });
  }
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(entries.map(e => e.record.externalId)))
    .digest('hex');
  return { fingerprint, entries, errors, ignored, warnings: [] };
}

export default defineConnector({
  id: 'manual',
  version: 1,
  status: 'beta',
  name: 'Added by hand',
  category: 'broker',
  description: 'Holdings you enter yourself, valued at the latest market price.',
  regions: ['Global'],
  provides: ['positions', 'trades'],
  auth: {
    type: 'none',
    steps: [
      'Add holdings from Investments → Add a holding, or from an asset on Markets.',
      'Or import a CSV list with the columns symbol, quantity, price and date (YYYY-MM-DD). A negative quantity is a sale.',
    ],
  },
  importers: [
    {
      id: 'manual-holdings-list',
      label: 'Holdings list',
      accepts: ['.csv'],
      help: 'Columns: symbol (as on Markets, e.g. XEON.DE), quantity, price, date; name is optional.',
      formats: false,
      parse: (file, options) => parseHoldingsList(file, options),
    },
  ],
  // What's held is the value: there's no cash balance in a list of holdings.
  fromHistory: (history, options) => fromHistory(history, { ...options, cash: false }),
});
