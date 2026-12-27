// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Immutable signed source movements and explicit coverage, separate from editable spending records.
import { createHash } from 'node:crypto';

import { addDays } from '../../shared/core/period.mjs';

export function ledgerRow(t) {
  return {
    externalId: t.externalId,
    date: t.date,
    dateBasis: t.dateBasis === 'booking' ? 'booking' : 'reported',
    amount: t.amount,
    currency: t.currency,
  };
}
export function ledgerDigest(rows) {
  return createHash('sha256')
    .update(
      JSON.stringify(
        rows
          .map(r => [r.externalId, r.date, r.dateBasis, r.amount, r.currency])
          .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      ),
    )
    .digest('hex');
}

/** Require an intact, fully paged observation covering every day, without newer contradictory observations. */
export function coveredLedger(ledger, coverage, from, to, currency) {
  const verified = coverage
    .filter(c => {
      if (c.status !== 'complete' || c.dateBasis !== 'booking') return false;
      if (
        coverage.some(
          other =>
            other.observedAt > c.observedAt && other.from <= c.to && other.to >= c.from && other.status !== 'complete',
        )
      ) {
        return false;
      }
      const observed = ledger.filter(r => r.date >= c.from && r.date <= c.to);
      return (
        observed.length === c.count &&
        ledgerDigest(observed) === c.digest &&
        observed.every(r => r.currency === currency && r.dateBasis === 'booking')
      );
    })
    .sort((a, b) => a.from.localeCompare(b.from));
  let next = from;
  const used = [];
  for (const c of verified) {
    if (c.from > next || c.to < next) continue;
    used.push(c);
    if (c.to >= to) return { rows: ledger.filter(r => r.date >= from && r.date <= to), coverage: used };
    next = addDays(c.to, 1);
  }
  return null;
}
