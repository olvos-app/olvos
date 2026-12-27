// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Independent saved evidence only. Never fills a gap with a residual or changes financial records.
import { currencies, minor, toAmount } from '../../shared/core/domain.mjs';
import { addDays } from '../../shared/core/period.mjs';
import { coveredLedger } from '../storage/evidence.mjs';

export function reconcileAccount(
  account,
  { details = null, valuations = [], ledger = [], transactionCoverage = [], sharedConnection = false } = {},
) {
  const precision = currencies[account.currency] ?? 2;
  const amount = value => {
    try {
      return value == null ? null : minor(value, precision);
    } catch {
      return null;
    }
  };
  const out = value => (value === null ? null : toAmount(value, precision));
  const unknown = (id, title, reason, extra = {}) => ({ id, title, status: 'unknown', reason, ...extra });
  const comparison = (id, title, saved, expected, reason, date) => {
    const difference = saved - expected;
    return {
      id,
      title,
      status: difference === 0n ? 'matched' : 'difference',
      saved: out(saved),
      expected: out(expected),
      difference: out(difference),
      date,
      reason,
    };
  };
  const checks = [];
  const latestCoverage = [...transactionCoverage].sort((a, b) => b.observedAt.localeCompare(a.observedAt))[0];
  const coverageSummary = latestCoverage
    ? {
        status: latestCoverage.status,
        from: latestCoverage.from,
        to: latestCoverage.to,
        pendingCount: latestCoverage.pendingCount,
      }
    : { status: 'missing', from: null, to: null, pendingCount: null };
  const saved = amount(account.amount);
  if (!account.source) {
    return {
      id: account.id,
      name: account.name,
      currency: account.currency,
      checks: [
        unknown(
          'manual',
          'Independent valuation',
          'This value was entered by hand. There is no independent source value to compare.',
        ),
      ],
    };
  }
  const sourceTime = account.source.asOf;
  const snapshots = valuations.filter(
    v => v.accountId === account.id && v.currency === account.currency && v.asOf === sourceTime,
  );
  const snapshot = snapshots.at(-1);
  const original = amount(snapshot?.amount);
  checks.push(
    saved !== null && original !== null
      ? comparison(
          'snapshot',
          'Saved balance vs imported snapshot',
          saved,
          original,
          'Compares the saved balance with the amount first imported for the same moment. It can’t tell whether the source itself is right.',
          sourceTime,
        )
      : unknown(
          'snapshot',
          'Saved balance vs imported snapshot',
          'No copy of the balance as it was first imported is saved for this moment, so there is nothing to compare with.',
        ),
  );
  if (['Investments', 'Crypto'].includes(account.kind)) {
    const positions = details?.positions || [];
    const date = account.asOf;
    const scoped = details?.accountExternalId === account.source.externalAccountId;
    const dated = details?.positionsAsOf === date;
    const balance = details?.balances?.find(row => row.date === date);
    const native = balance?.accounts?.filter(row => row.currency === account.currency) || [];
    const positionValues = positions.map(p =>
      p.currency === account.currency && p.direction !== 'Short' && !(p.leverage > 1)
        ? [amount(p.invested), amount(p.pnl)]
        : [null, null],
    );
    const known =
      (positionValues.length > 0 || details?.positionsEvidenceComplete === true) &&
      positionValues.every(([invested, pnl]) => invested !== null && pnl !== null);
    const subtotal = known ? positionValues.reduce((sum, [invested, pnl]) => sum + invested + pnl, 0n) : null;
    const cashKnown = native.length > 0 && native.every(row => amount(row.cash) !== null);
    const cash = cashKnown ? native.reduce((sum, row) => sum + amount(row.cash), 0n) : null;
    const evidence = {
      positions: !scoped ? null : out(subtotal),
      cash: dated && scoped ? out(cash) : null,
      date,
    };
    if (sharedConnection && !scoped) {
      checks.push(
        unknown(
          'holdings',
          'Balance vs holdings and cash',
          'This connection has several accounts. These holdings may belong to another of them, so they aren’t used.',
          evidence,
        ),
      );
    } else if (!scoped) {
      checks.push(
        unknown(
          'holdings',
          'Balance vs holdings and cash',
          'The saved holdings don’t say which account they belong to, so they can’t confirm this balance.',
          evidence,
        ),
      );
    } else if (details?.positionsEvidenceComplete === false) {
      checks.push(
        unknown(
          'holdings',
          'Balance vs holdings and cash',
          'The source’s report leaves out a cost, a gain or an exchange rate that the holdings’ values need.',
          { ...evidence, positions: null },
        ),
      );
    } else if (!known) {
      checks.push(
        unknown(
          'holdings',
          'Balance vs holdings and cash',
          'Some holdings have no value or gain in the account’s currency, or are short or leveraged, which this check can’t add up. No holdings listed doesn’t mean the account is all cash.',
          evidence,
        ),
      );
    } else if (!dated) {
      checks.push(
        unknown(
          'holdings',
          'Balance vs holdings and cash',
          'The source doesn’t say its holdings are from the same day as the balance. Their total below is only for information.',
          evidence,
        ),
      );
    } else if (cash === null || saved === null) {
      checks.push(
        unknown(
          'holdings',
          'Balance vs holdings and cash',
          'The source gave no cash balance for that day. The cash shown is what is left after holdings, so it can’t confirm the balance.',
          evidence,
        ),
      );
    } else {
      checks.push({
        ...comparison(
          'holdings',
          'Balance vs holdings and cash',
          saved,
          subtotal + cash,
          'Compares the balance with holdings (cost plus gain) and cash, as the source reported each for the same day. A small difference can come from timing or charges; a larger one needs a look.',
          date,
        ),
        ...evidence,
      });
    }
  }
  const cashUnknown = reason => unknown('cash', 'Money in and out between two balances', reason);
  const balances = valuations
    .filter(v => v.accountId === account.id)
    .flatMap(v => v.balanceEvidence || [])
    .filter(b => b.basis === 'closing-booked' && b.currency === account.currency && amount(b.amount) !== null)
    .sort((a, b) => a.date.localeCompare(b.date));
  const closing = balances.at(-1);
  let bridge = null;
  if (closing) {
    for (const opening of balances.filter(b => b.date < closing.date)) {
      const from = addDays(opening.date, 1);
      const evidence = coveredLedger(ledger, transactionCoverage, from, closing.date, account.currency);
      if (!evidence) continue;
      if (
        balances.some(
          b =>
            (b.date === opening.date && b.amount !== opening.amount) ||
            (b.date === closing.date && b.amount !== closing.amount),
        )
      ) {
        continue;
      }
      const movements = evidence.rows.reduce((sum, row) => sum + amount(row.amount), 0n);
      bridge = {
        ...comparison(
          'cash',
          'Money in and out between two balances',
          amount(closing.amount),
          amount(opening.amount) + movements,
          'Compares the bank’s end-of-day balance with its earlier one plus every booked payment between them, transfers and repayments included. Pending payments are left out.',
          closing.date,
        ),
        opening: out(amount(opening.amount)),
        movements: out(movements),
        from,
        to: closing.date,
        transactions: evidence.rows.length,
      };
      break;
    }
  }
  checks.push(
    bridge ||
      cashUnknown(
        'Needs two end-of-day balances from the bank and every payment between them. Pending payments and your own categories can’t stand in for them.',
      ),
  );
  return { id: account.id, name: account.name, currency: account.currency, coverage: coverageSummary, checks };
}
