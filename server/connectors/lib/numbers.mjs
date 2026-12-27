// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Numbers as statement files write them, where a comma or a dot may group thousands or start the decimals, and as
// the ledger keeps them.

/** "1,234,567" with `mark` between groups of three. */
const grouped = (text, mark) => {
  const [first, ...rest] = text.split(mark);
  return /^\d{1,3}$/.test(first) && rest.every(part => /^\d{3}$/.test(part));
};

/**
 * What a cell says: `{ value }`, or `{ value: null, ambiguous }` when it can't be read as one number. The separator that
 * comes last starts the decimals. A lone comma before exactly three digits ("1,500") could be either, so it is
 * ambiguous unless `commaGroups` says this kind of file groups thousands with commas. A lone dot is always a decimal.
 */
export function readNumber(input, { commaGroups = false } = {}) {
  const text = String(input ?? '').replace(/\s/g, '');
  const sign = /^[-−]/.test(text) ? -1 : 1;
  const digits = text.replace(/^[-−+]/, '');
  const none = { value: null, ambiguous: false };
  if (!/^(\d[\d.,]*|[.,]\d+)$/.test(digits)) return none;
  const comma = digits.lastIndexOf(',');
  const dot = digits.lastIndexOf('.');
  let plain;
  if (comma >= 0 && dot >= 0) {
    const [group, decimal] = comma > dot ? ['.', ','] : [',', '.'];
    const [whole, part, ...more] = digits.split(decimal);
    if (more.length || !grouped(whole, group)) return none;
    plain = `${whole.replaceAll(group, '')}.${part}`;
  } else if (comma >= 0) {
    const [whole, ...parts] = digits.split(',');
    if (parts.length > 1) {
      if (!grouped(digits, ',')) return none;
      plain = digits.replaceAll(',', '');
    } else if (parts[0].length === 3 && grouped(digits, ',') && whole !== '0') {
      if (!commaGroups) return { value: null, ambiguous: true };
      plain = digits.replace(',', '');
    } else {
      plain = `${whole}.${parts[0]}`;
    }
  } else if (digits.split('.').length > 2) {
    if (!grouped(digits, '.')) return none;
    plain = digits.replaceAll('.', '');
  } else {
    plain = digits;
  }
  const value = Number(plain) * sign;
  return Number.isFinite(value) ? { value, ambiguous: false } : none;
}

/** A number as plain decimal text: a tiny quantity is "0.0000001", never "1e-7". */
export const plainNumber = value => {
  const text = String(Number(value));
  return /e-/.test(text)
    ? Number(value)
        .toFixed(18)
        .replace(/\.?0+$/, '')
    : text;
};
