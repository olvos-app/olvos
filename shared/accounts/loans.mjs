// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Fixed-rate loan estimates and linked-asset equity; recorded balances remain authoritative.
import { currencies, dateValid, minor, owned, toAmount } from '../core/domain.mjs';
import { addDays, addMonthsClamped, daysBetween } from '../core/period.mjs';
import { loanSchedule } from '../planning/planning.mjs';

const FREQUENCIES = { monthly: 12, weekly: 52, fortnightly: 26, quarterly: 4, annually: 1 };

export function loanProjection(account, today) {
  const loan = account.loan;
  if (
    account.kind !== 'Debt' ||
    !loan ||
    loan.annualRate === undefined ||
    !loan.originalPrincipal ||
    !loan.startDate ||
    (!loan.termMonths && !loan.endDate)
  ) {
    return null;
  }
  if (!dateValid(today)) throw Error('Choose a valid date for the loan estimate.');
  const frequency = loan.frequency ?? 'monthly';
  const paymentsPerYear = FREQUENCIES[frequency];
  const maturity = loan.endDate ?? addMonthsClamped(loan.startDate, loan.termMonths);
  const dates = [];
  const dayStep = frequency === 'weekly' ? 7 : frequency === 'fortnightly' ? 14 : null;
  const dayPeriods = dayStep ? Math.max(1, Math.ceil(daysBetween(loan.startDate, maturity) / dayStep)) : null;
  for (let index = 1; index <= (dayPeriods ?? 1200); index++) {
    const due = dayStep
      ? addDays(loan.startDate, index * dayStep)
      : addMonthsClamped(loan.startDate, index * (12 / paymentsPerYear));
    const final = Date.parse(due) >= Date.parse(maturity) || index === dayPeriods;
    dates.push(final ? maturity : due);
    if (final) break;
  }
  const rows = loanSchedule({
    balance: loan.originalPrincipal,
    ratePercent: loan.annualRate,
    currency: account.currency,
    periods: dates.length,
    paymentsPerYear,
  });
  const payments = rows.flatMap(row => row.payments).map((row, index) => ({ date: dates[index], ...row }));
  const precision = currencies[account.currency];
  const paid = payments.filter(row => row.date <= today);
  const expectedBalance = today < loan.startDate ? null : (paid.at(-1)?.balance ?? loan.originalPrincipal);
  const difference =
    expectedBalance === null
      ? null
      : toAmount(minor(account.amount, precision) - minor(expectedBalance, precision), precision);
  const interestLeft = toAmount(
    payments.filter(row => row.date > today).reduce((sum, row) => sum + minor(row.interest, precision), 0n),
    precision,
  );
  return { payments, expectedBalance, difference, interestLeft, payoffDate: payments.at(-1)?.date ?? null };
}

/**
 * What is on record for a debt: the rate only when saved on the account, and a monthly payment (at your share, a
 * decimal string in its currency) only from the schedule of complete saved terms. A balance alone gives neither.
 */
export function recordedTerms(account, today) {
  const loan = account.kind === 'Debt' ? account.loan : undefined;
  const rate = Number.isFinite(loan?.annualRate) ? loan.annualRate : null;
  const next = loanProjection(account, today)?.payments.find(row => row.date > today);
  if (!next) return { rate, payment: null };
  const precision = currencies[account.currency];
  const perYear = BigInt(FREQUENCIES[loan.frequency ?? 'monthly']);
  const each = minor(owned(account, next.payment), precision);
  return { rate, payment: toAmount((each * perYear + 6n) / 12n, precision) };
}

/**
 * Each of a debt’s terms and its source: typed, then recorded, then the sample’s example. A missing one stays null.
 * @typedef {{ value: number | null, from: 'typed' | 'recorded' | 'scheduled' | 'example' | null }} Term
 * @param {{
 *   recorded?: { rate?: number | null, payment?: number | null },
 *   typed?: { rate?: number, payment?: number },
 *   example?: { rate: number, payment: number } | null,
 * }} input
 * @returns {{ rate: Term, payment: Term, complete: boolean }}
 */
export function debtTerms({ recorded = {}, typed = {}, example = null }) {
  /** @type {(mine?: number | null, saved?: number | null, savedFrom?: 'recorded' | 'scheduled', sample?: number) => Term} */
  const pick = (mine, saved, savedFrom, sample) =>
    Number.isFinite(mine)
      ? { value: mine, from: 'typed' }
      : Number.isFinite(saved)
        ? { value: saved, from: savedFrom }
        : Number.isFinite(sample)
          ? { value: sample, from: 'example' }
          : { value: null, from: null };
  const rate = pick(typed.rate, recorded.rate, 'recorded', example?.rate);
  const payment = pick(typed.payment, recorded.payment, 'scheduled', example?.payment);
  return { rate, payment, complete: rate.value !== null && payment.value !== null };
}

/** The terms of everything owed as one loan: only a single debt has them, as debts with their own rates aren't one. */
export const combinedTerms = recorded => (recorded.length === 1 ? recorded[0] : { rate: null, payment: null });

export function linkedEquity(asset, accounts) {
  const loans = accounts.filter(account => account.kind === 'Debt' && account.loan?.linkedAssetId === asset.id);
  if (!loans.length || [asset, ...loans].some(a => a.currency !== asset.currency || a.balanceUnknown)) return null;
  const precision = currencies[asset.currency];
  return toAmount(
    minor(owned(asset), precision) - loans.reduce((sum, loan) => sum + minor(owned(loan), precision), 0n),
    precision,
  );
}
