// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Exact split ratios and raw-equivalent closes, trusted only with complete provider event coverage.
import { dateValid, minor } from '../core/domain.mjs';

const DECIMAL = /^\d{1,12}(?:\.\d{1,12})?$/;

export function splitRatio(numerator, denominator) {
  if (![numerator, denominator].every(value => typeof value === 'string' && DECIMAL.test(value))) return null;
  const top = minor(numerator, 12);
  const bottom = minor(denominator, 12);
  return top > 0n && bottom > 0n ? { numerator: top, denominator: bottom } : null;
}

export function splitCoverage(history, from, to = history?.asOf) {
  return Boolean(
    history &&
    [from, to, history.from, history.through, history.asOf].every(dateValid) &&
    history.from <= from &&
    from <= to &&
    to <= history.through &&
    history.through === history.asOf &&
    Array.isArray(history.splits),
  );
}

export function rawClose(close, date, history) {
  if (!splitCoverage(history, date)) return null;
  if (typeof close !== 'string' || !/^\d+(?:\.\d{1,12})?$/.test(close)) return null;
  let numerator = minor(close, 12);
  let denominator = 10n ** 12n;
  if (numerator <= 0n) return null;
  for (const split of history.splits) {
    if (!dateValid(split.date) || split.date < history.from || split.date > history.asOf) return null;
    const ratio = splitRatio(split.numerator, split.denominator);
    if (!ratio) return null;
    if (split.date <= date) continue;
    numerator *= ratio.numerator;
    denominator *= ratio.denominator;
  }
  return { numerator, denominator };
}
