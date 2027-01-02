// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Revolut trading statement CSV (Invest → More → Documents → Stocks → Account statement). Activity only: positions
// are rebuilt FIFO from the whole history, so statements may overlap and arrive in any order.
import { createHash } from 'node:crypto';

import { currencies } from '../../../shared/core/domain.mjs';
import { readNumber } from '../lib/numbers.mjs';
import { toAmount } from '../sdk.mjs';

const COLUMNS = {
  date: /^date$/i,
  ticker: /^(ticker|symbol)$/i,
  type: /^type$/i,
  quantity: /^quantity$/i,
  price: /^price/i,
  total: /^total/i,
  currency: /^currency$/i,
};

/**
 * "USD 1,234.56", "$1,234.56", "-1,234.56", "1234,56" and "0,12345678" (decimal comma), "—" → number or null. Revolut
 * groups thousands with commas, so "1,234" is that.
 */
export function revolutNumber(value) {
  const text = String(value ?? '').replace(/[A-Z]{3}|[$€£¥]|\s/g, '');
  return readNumber(text, { commaGroups: true }).value;
}
/** A trade whose total is nowhere near quantity × price was misread: fees and rounding never double it. */
const farApart = (quantity, price, total) => {
  const expected = Math.abs(quantity * price);
  return Math.abs(Math.abs(total) - expected) > Math.max(expected, Math.abs(total)) / 2 + 1;
};

/** What a statement row means for cash and holdings. */
function classify(type) {
  const t = type.slice(0, 100).toUpperCase();
  if (t.startsWith('BUY')) return 'TradeOpen';
  if (t.startsWith('SELL')) return 'TradeClose';
  if (/DIVIDEND TAX|WITHHOLDING/.test(t)) return 'Tax';
  if (t.includes('DIVIDEND') && t.includes('REINVEST')) return 'Reinvestment';
  if (/CASH IN LIEU/.test(t)) return 'CashInLieu';
  if (t.startsWith('DIVIDEND')) return 'Dividend';
  if (/TOP-?UP|DEPOSIT|TRANSFER FROM REVOLUT BANK/.test(t)) return 'Deposit';
  if (/WITHDRAW|TRANSFER (TO|FROM REVOLUT SECURITIES).*BANK/.test(t)) return 'Withdrawal';
  if (/FEE|CUSTODY/.test(t)) return 'Fee';
  if (/SPLIT/.test(t)) return 'Split';
  return null;
}

const iso = value => {
  const text = String(value ?? '').trim();
  const d = new Date(/^\d{4}-\d{2}-\d{2}/.test(text) ? text : NaN);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

export function parseRevolutStatement(file, { archive } = {}) {
  const currency =
    String(archive?.externalAccountId || '')
      .split(':')
      .at(-1) || 'USD';
  const entries = [];
  const errors = [];
  const ignored = [];
  const seen = new Map();
  for (const sheet of file.sheets) {
    const header = sheet.rows.findIndex(
      row => row.some(c => COLUMNS.ticker.test(String(c))) && row.some(c => COLUMNS.type.test(String(c))),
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
      const type = String(row[col.type] ?? '').trim();
      const kind = classify(type);
      const date = iso(row[col.date]);
      const rowCurrency =
        String(row[col.currency] ?? '')
          .trim()
          .toUpperCase() || currency;
      if (!kind) {
        return void errors.push({
          sheet: sheet.name,
          row: line,
          message: `Unrecognised type “${type || 'empty'}”; skipped.`,
        });
      }
      if (!date) return void errors.push({ sheet: sheet.name, row: line, message: 'Missing or invalid date.' });
      if (rowCurrency !== currency) {
        return void errors.push({
          sheet: sheet.name,
          row: line,
          message: `In ${rowCurrency}; this account is in ${currency}.`,
        });
      }
      const ticker =
        String(row[col.ticker] ?? '')
          .trim()
          .toUpperCase() || null;
      if (ticker && ticker.length > 40) {
        return void errors.push({ sheet: sheet.name, row: line, message: 'The ticker is too long.' });
      }
      const quantity = revolutNumber(row[col.quantity]);
      const price = revolutNumber(row[col.price]);
      let total = revolutNumber(row[col.total]);
      if (total === null && quantity !== null && price !== null) total = quantity * price;
      if (kind !== 'Split' && (total === null || total === 0)) {
        return void errors.push({ sheet: sheet.name, row: line, message: 'Missing amount.' });
      }
      if (
        ['TradeOpen', 'TradeClose', 'Split', 'Reinvestment', 'CashInLieu'].includes(kind) &&
        (!ticker || quantity === null)
      ) {
        return void errors.push({ sheet: sheet.name, row: line, message: 'A trade needs a ticker and quantity.' });
      }
      if (['TradeOpen', 'TradeClose'].includes(kind) && price !== null && farApart(quantity, price, total)) {
        return void errors.push({
          sheet: sheet.name,
          row: line,
          message: 'The total is far from quantity × price, so one of the numbers can’t be read.',
        });
      }
      if (kind === 'Reinvestment' && (!(quantity > 0) || !(price > 0))) {
        return void errors.push({
          sheet: sheet.name,
          row: line,
          message: 'A reinvestment needs a positive quantity and price.',
        });
      }
      // Money out is negative: buys, withdrawals, fees, taxes.
      const sign = ['TradeOpen', 'Withdrawal', 'Fee', 'Tax'].includes(kind) ? -1 : 1;
      const usual = kind === 'Split' ? 0 : sign * Math.abs(total);
      // Income and deposits are written without a sign, so a negative one takes an earlier one back. Fees, taxes and
      // withdrawals are written either way, so their sign says nothing.
      const amount = total < 0 && ['Dividend', 'Deposit'].includes(kind) ? total : usual;
      // Identical rows (two equal buys on the same second) are both kept: number repeats.
      const content = JSON.stringify([date, ticker, type, quantity, price, usual]);
      const n = (seen.get(content) || 0) + 1;
      seen.set(content, n);
      const description =
        kind === 'TradeOpen'
          ? `Bought ${quantity} ${ticker}`
          : kind === 'TradeClose'
            ? `Sold ${quantity} ${ticker}`
            : kind === 'Split'
              ? `${ticker} split (${quantity} shares)`
              : ticker
                ? `${ticker} ${type.toLowerCase()}`
                : type.charAt(0) + type.slice(1).toLowerCase();
      entries.push({
        sheet: sheet.name,
        row: line,
        kind: 'activity',
        record: {
          externalId: `revolut:${createHash('sha256').update(content).digest('hex').slice(0, 32)}#${n}`,
          date,
          kind:
            kind === 'Split'
              ? 'Adjustment'
              : kind === 'Reinvestment'
                ? 'Dividend'
                : kind === 'CashInLieu'
                  ? 'TradeClose'
                  : kind,
          description: description.slice(0, 200),
          amount: toAmount(amount.toFixed(currencies[currency] ?? 2), currency),
          currency,
          positionId: ticker,
          // Kept for rebuilding positions (not part of the money record).
          symbol: ticker,
          // Splits keep their sign: the change in shares, negative for a reverse split.
          quantity: quantity === null ? null : String(kind === 'Split' ? quantity : Math.abs(quantity)),
          ...(['TradeOpen', 'TradeClose', 'Reinvestment'].includes(kind)
            ? { price: price === null ? null : String(price) }
            : {}),
          ...(kind === 'Reinvestment' ? { corporateAction: { type: 'reinvestment' } } : {}),
          ...(kind === 'CashInLieu' ? { corporateAction: { type: 'cashInLieu' } } : {}),
          ...(kind === 'Split' ? { split: true } : {}),
        },
      });
    });
  }
  const warnings = [
    'Revolut statements have no current prices: holdings are valued at market prices when available, otherwise at cost.',
  ];
  // The file names no period: it holds everything between its first and last row, and says nothing beyond them.
  const days = entries.map(e => e.record.date.slice(0, 10)).sort();
  const period = days.length ? { from: days[0], to: days.at(-1) } : null;
  return { fingerprint: file.fingerprint, entries, errors, ignored, warnings, period };
}
