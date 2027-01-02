// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Core financial rules shared by server and browser: currencies and precision, decimal money parsing, workspace
// validation, cash-flow metrics and CSV import.
import { ACCOUNT_STATUSES, countedTransactions, counts } from '../accounts/accountstatus.mjs';
import { reportMinor } from './currency.mjs';
import { ownersProblem } from './ownership.mjs';
import { inPeriod } from './period.mjs';
export const LOT_METHODS = ['fifo', 'lifo', 'hifo', 'average'];
// Native currency precision (ISO 4217).
export const currencies = {
  AUD: 2,
  BGN: 2,
  BRL: 2,
  CAD: 2,
  CHF: 2,
  CNY: 2,
  COP: 2,
  CZK: 2,
  DKK: 2,
  EUR: 2,
  GBP: 2,
  GHS: 2,
  HKD: 2,
  HUF: 2,
  IDR: 2,
  ILS: 2,
  INR: 2,
  ISK: 0,
  JPY: 0,
  KES: 2,
  KRW: 0,
  MXN: 2,
  MYR: 2,
  NGN: 2,
  NOK: 2,
  NZD: 2,
  PHP: 2,
  PLN: 2,
  RON: 2,
  SEK: 2,
  SGD: 2,
  THB: 2,
  TRY: 2,
  USD: 2,
  VND: 0,
  ZAR: 2,
};
/** Currencies without a daily reference rate: their exchange rate is typed by hand. */
export const UNRATED = new Set(['COP', 'GHS', 'KES', 'NGN', 'VND']);
export const kinds = ['Cash', 'Investments', 'Crypto', 'Property', 'Metals', 'Other', 'Debt'];
/** What a source says an account is, when it says (a bank tells a card from a loan; both are Debt). */
export const ACCOUNT_TYPES = ['checking', 'savings', 'credit_card', 'brokerage', 'crypto', 'loan', 'overdraft'];
/** What a synced balance counts: booked movements only, or also what's held (available), or something else. */
export const BALANCE_BASES = ['booked', 'available', 'other'];
export const transactionKinds = ['Income', 'Expense', 'Transfer', 'Contribution'];
export function minor(value, precision = 2) {
  const text = String(value);
  if (
    !new RegExp(`^-?\\d{1,12}(?:\\.\\d{1,${precision || 1}})?$`).test(text) ||
    (precision === 0 && text.includes('.'))
  ) {
    throw Error('Enter a valid amount with the correct currency precision.');
  }
  const negative = text.startsWith('-');
  const [whole, fraction = ''] = text.replace('-', '').split('.');
  return (
    (BigInt(whole) * 10n ** BigInt(precision) + BigInt(fraction.padEnd(precision, '0') || '0')) * (negative ? -1n : 1n)
  );
}
export function toAmount(value, precision = 2) {
  const sign = value < 0n ? '-' : '';
  const digits = (value < 0n ? -value : value).toString().padStart(precision + 1, '0');
  return sign + (precision ? `${digits.slice(0, -precision)}.${digits.slice(-precision)}` : digits);
}
/** Minor units as decimal text without trailing zeros: "1.5", not "1.500000000000". */
export const plainAmount = (value, precision) => {
  const text = toAmount(value, precision);
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text;
};
export function dateValid(date) {
  return (
    typeof date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    !Number.isNaN(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date
  );
}
function text(value, max = 120) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}
/**
 * Dated values of a hand-valued asset: at most a thousand, each a day and a plain amount. Whether the amount fits the
 * currency is checked where it is written (server/storage/workspaceedits.mjs): one saved before its asset's currency
 * changed would otherwise refuse every later change to the whole workspace.
 */
const valuationsValid = ({ valuations }) =>
  Array.isArray(valuations) &&
  valuations.length <= 1000 &&
  valuations.every(
    v => v && dateValid(v.date) && typeof v.amount === 'string' && /^\d{1,12}(\.\d{1,18})?$/.test(v.amount),
  );

export function validateWorkspace(w) {
  if (
    !w ||
    w.version !== 1 ||
    !Array.isArray(w.accounts) ||
    !Array.isArray(w.transactions) ||
    w.accounts.length > 500 ||
    w.transactions.length > 1000000 ||
    typeof w.demo !== 'boolean'
  ) {
    throw Error('Invalid workspace format.');
  }
  const ids = new Set(),
    sourceIds = new Set();
  for (const a of w.accounts) {
    if (
      !text(a.id) ||
      a.id === '__proto__' ||
      ids.has(a.id) ||
      !text(a.name) ||
      !text(a.institution) ||
      !kinds.includes(a.kind) ||
      !Object.hasOwn(currencies, a.currency) ||
      !dateValid(a.asOf) ||
      !dateValid(a.fxDate)
    ) {
      throw Error('Invalid account details or duplicate account identifier.');
    }
    if (
      typeof a.amount !== 'string' ||
      minor(a.amount, currencies[a.currency]) < 0n ||
      minor(a.amount, currencies[a.currency]) > 100000000000000n
    ) {
      throw Error('Account value must be a non-negative amount within supported limits.');
    }
    const rate = minor(a.fx, RATE_DIGITS);
    const one = 10n ** BigInt(RATE_DIGITS);
    if (rate <= 0n || rate > 1000000n * one || (a.currency === 'EUR' && rate !== one)) {
      throw Error('Use a positive EUR exchange rate; EUR must use 1.');
    }
    if (a.fxProvider !== undefined && !text(a.fxProvider, 80)) throw Error('Invalid FX provider.');
    if (a.type !== undefined && !ACCOUNT_TYPES.includes(a.type)) throw Error('Invalid account type.');
    if (a.balanceBasis !== undefined && !BALANCE_BASES.includes(a.balanceBasis)) throw Error('Invalid balance basis.');
    if (a.costBasisMethod !== undefined && !LOT_METHODS.includes(a.costBasisMethod)) {
      throw Error('Choose a valid cost-basis method.');
    }
    if (
      a.lockedUntil !== undefined &&
      !(Number.isInteger(a.lockedUntil) && a.lockedUntil >= 1900 && a.lockedUntil <= 2200)
    ) {
      throw Error('Enter the year this money can be reached, e.g. 2055.');
    }
    // The exact day is a detail of the year: it can't stand without it or name another one.
    if (
      a.availableOn !== undefined &&
      !(dateValid(a.availableOn) && a.lockedUntil === Number(a.availableOn.slice(0, 4)))
    ) {
      throw Error('The day this money can be reached must be a date in the year given.');
    }
    // The account a card is repaid from. Only its shape is checked: an account removed later simply stops counting.
    if (a.paidFrom !== undefined && !(a.kind === 'Debt' && text(a.paidFrom) && a.paidFrom !== a.id)) {
      throw Error('Choose the account this card is repaid from.');
    }
    // The account an overdraft is on (shared/accounts/overdraft.mjs). Only its shape is checked, as for a card's payer.
    if (
      a.overdraftOf !== undefined &&
      !(a.kind === 'Debt' && a.type === 'overdraft' && text(a.overdraftOf) && a.overdraftOf !== a.id)
    ) {
      throw Error('An overdraft is a debt on another account.');
    }
    // A card whose bank sends its purchases as money arriving on it: only ever set, on a card or loan.
    if (a.purchasesAsCredits !== undefined && !(a.kind === 'Debt' && a.purchasesAsCredits === true)) {
      throw Error('Only a card can have its purchases read as money in.');
    }
    // A positive amount in the account's currency; the cash forecast warns when the account would fall below it.
    if (
      a.reserve !== undefined &&
      !(
        typeof a.reserve === 'string' &&
        minor(a.reserve, currencies[a.currency]) > 0n &&
        minor(a.reserve, currencies[a.currency]) <= 100000000000000n
      )
    ) {
      throw Error('The amount to keep on an account must be above zero and within supported limits.');
    }
    // A card's credit limit, in its currency: credit that could be used, never counted as money held.
    if (
      a.creditLimit !== undefined &&
      !(
        a.kind === 'Debt' &&
        !a.loan &&
        typeof a.creditLimit === 'string' &&
        minor(a.creditLimit, currencies[a.currency]) > 0n &&
        minor(a.creditLimit, currencies[a.currency]) <= 100000000000000n
      )
    ) {
      throw Error('A credit limit belongs to a card and must be above zero and within supported limits.');
    }
    if (
      a.repaymentDay !== undefined &&
      !(a.kind === 'Debt' && Number.isInteger(a.repaymentDay) && a.repaymentDay >= 1 && a.repaymentDay <= 31)
    ) {
      throw Error('Enter the day of the month the card is repaid, from 1 to 31.');
    }
    // The category an account gives its spending that arrives without a merchant: a short name, checked where used.
    if (
      a.unnamedCategory !== undefined &&
      !(typeof a.unnamedCategory === 'string' && /^[\p{L}\p{N} &'-]{1,60}$/u.test(a.unnamedCategory))
    ) {
      throw Error('Choose a category for lines without a merchant.');
    }
    // A balance no statement has said: the amount is a placeholder, and the account is left out of totals.
    if (a.balanceUnknown !== undefined && a.balanceUnknown !== true) throw Error('Invalid balance state.');
    if (
      a.unknownFrom !== undefined &&
      !(
        Array.isArray(a.unknownFrom) &&
        a.unknownFrom.length <= 1000 &&
        a.unknownFrom.every((d, i) => dateValid(d) && (i === 0 || a.unknownFrom[i - 1] < d))
      )
    ) {
      throw Error('Invalid balance state.');
    }
    if (a.valuations !== undefined && !valuationsValid(a)) throw Error('Invalid past values.');
    if (a.status !== undefined && !ACCOUNT_STATUSES.includes(a.status)) throw Error('Choose a valid account status.');
    if (
      (a.status === 'archived') !== (a.archivedOn !== undefined) ||
      (a.archivedOn !== undefined && !dateValid(a.archivedOn))
    ) {
      throw Error('An archived account needs the date it was archived, and only an archived one has it.');
    }
    if (a.share !== undefined && !(typeof a.share === 'number' && a.share > 0 && a.share < 100)) {
      throw Error('Enter your share as a percentage between 0 and 100.');
    }
    // Household owners (shared/core/ownership.mjs) replace the single share; a viewer's copy also carries their share,
    // which server/storage/store.mjs drops when saving.
    if (a.owners !== undefined) {
      const problem = ownersProblem(a.owners);
      if (problem) throw Error(problem);
    }
    if (a.loan !== undefined) validateLoan(a, w.accounts);
    if (a.logo !== undefined && !(typeof a.logo === 'string' && /^https:\/\/\S{4,300}$/.test(a.logo))) {
      throw Error('Invalid logo address.');
    }
    if (a.source !== undefined) {
      const s = a.source;
      if (
        !s ||
        !text(s.providerId) ||
        !text(s.connectionId) ||
        !text(s.externalAccountId, 160) ||
        !dateValid(s.asOf?.slice(0, 10)) ||
        !Number.isFinite(Date.parse(s.asOf)) ||
        (s.syncedAt !== undefined &&
          !(
            typeof s.syncedAt === 'string' &&
            dateValid(s.syncedAt.slice(0, 10)) &&
            Number.isFinite(Date.parse(s.syncedAt))
          ))
      ) {
        throw Error('Invalid source provenance.');
      }
      const key = JSON.stringify([s.providerId, s.externalAccountId]);
      if (sourceIds.has(key)) throw Error('This source account is already represented in the workspace.');
      sourceIds.add(key);
    }
    ids.add(a.id);
  }
  const transactionIds = new Set();
  for (const t of w.transactions) {
    if (
      !text(t.id) ||
      transactionIds.has(t.id) ||
      !ids.has(t.accountId) ||
      !dateValid(t.date) ||
      !text(t.description, 300) ||
      !text(t.category) ||
      !transactionKinds.includes(t.kind) ||
      typeof t.amount !== 'string'
    ) {
      throw Error('Invalid transaction details or account reference.');
    }
    const account = w.accounts.find(a => a.id === t.accountId);
    if (
      minor(t.amount, currencies[account.currency]) <= 0n ||
      minor(t.amount, currencies[account.currency]) > 100000000000000n
    ) {
      throw Error('Transaction amounts must be positive; select a type for direction.');
    }
    if (t.externalId !== undefined && (typeof t.externalId !== 'string' || t.externalId.length > 160)) {
      throw Error('Invalid external identifier.');
    }
    if (t.sourceEvidence !== undefined) {
      const e = t.sourceEvidence;
      if (
        !e ||
        !text(e.externalId, 200) ||
        !dateValid(e.date) ||
        !['booking', 'reported'].includes(e.dateBasis) ||
        e.currency !== account.currency ||
        typeof e.amount !== 'string'
      ) {
        throw Error('Invalid original source evidence.');
      }
      minor(e.amount, currencies[e.currency]);
    }
    transactionIds.add(t.id);
  }
  return w;
}
function validateLoan(account, accounts) {
  const loan = account.loan;
  if (account.kind !== 'Debt' || !loan || typeof loan !== 'object' || Array.isArray(loan)) {
    throw Error('Loan terms belong on a debt account.');
  }
  if (
    loan.annualRate !== undefined &&
    !(
      typeof loan.annualRate === 'number' &&
      Number.isFinite(loan.annualRate) &&
      loan.annualRate >= 0 &&
      loan.annualRate <= 100 &&
      Number(loan.annualRate.toFixed(6)) === loan.annualRate
    )
  ) {
    throw Error('Enter an annual loan rate from 0 to 100%, with up to six decimal places.');
  }
  if (
    loan.termMonths !== undefined &&
    !(Number.isInteger(loan.termMonths) && loan.termMonths >= 1 && loan.termMonths <= 1200)
  ) {
    throw Error('Enter a loan term from 1 to 1200 months.');
  }
  for (const field of ['startDate', 'endDate']) {
    if (loan[field] !== undefined && !dateValid(loan[field])) throw Error('Enter a valid loan date.');
  }
  if (loan.termMonths !== undefined && loan.endDate !== undefined) {
    throw Error('Use a loan term or an end date, not both.');
  }
  if (
    loan.startDate &&
    loan.termMonths &&
    Number(loan.startDate.slice(0, 4)) + Math.floor((Number(loan.startDate.slice(5, 7)) - 1 + loan.termMonths) / 12) >
      9999
  ) {
    throw Error('The loan maturity must fit within the supported calendar.');
  }
  if (
    loan.startDate &&
    loan.endDate &&
    (loan.endDate <= loan.startDate || Date.parse(loan.endDate) > loanEndLimit(loan.startDate))
  ) {
    throw Error('The loan end date must be after its start and within 100 years.');
  }
  if (
    loan.frequency !== undefined &&
    !['monthly', 'weekly', 'fortnightly', 'quarterly', 'annually'].includes(loan.frequency)
  ) {
    throw Error('Choose a supported loan payment frequency.');
  }
  if (
    loan.originalPrincipal !== undefined &&
    (typeof loan.originalPrincipal !== 'string' ||
      minor(loan.originalPrincipal, currencies[account.currency]) <= 0n ||
      minor(loan.originalPrincipal, currencies[account.currency]) > 100000000000000n)
  ) {
    throw Error('Enter a positive original principal within supported limits.');
  }
  if (
    loan.linkedAssetId !== undefined &&
    !accounts.some(asset => asset.id === loan.linkedAssetId && asset.kind !== 'Debt' && asset.id !== account.id)
  ) {
    throw Error('Choose an existing asset for this loan; unlink its loans before removing an asset.');
  }
}
function loanEndLimit(start) {
  const end = new Date(`${start}T00:00:00Z`);
  return end.setUTCFullYear(end.getUTCFullYear() + 100);
}
/** Digits kept after the point of a euro rate: enough for a currency worth a small fraction of a cent. */
export const RATE_DIGITS = 10;
export function euroMinor(amount, account) {
  const numerator = minor(amount, currencies[account.currency]) * minor(account.fx, RATE_DIGITS) * 100n;
  const denominator = 10n ** BigInt(currencies[account.currency] + RATE_DIGITS);
  // Half away from zero either way, as convertMinor rounds: -1.00 is -100 cents, never -99.
  return numerator < 0n
    ? -((-numerator + denominator / 2n) / denominator)
    : (numerator + denominator / 2n) / denominator;
}
/** A transaction's spending per category: its split parts, or the whole amount in its category. */
export const spendingParts = t => t.splits ?? [{ category: t.category, amount: t.amount }];

/**
 * A transaction's converted whole (minor units) shared out over its parts by their native amounts, the cents left over
 * going to the largest remainders, so the parts add up to the whole: a transaction is converted once, split or not.
 * Parts that can't be weighed (none positive, or one below zero) are converted one by one with `each`.
 */
export function shareOut(whole, parts, places, each) {
  if (parts.length === 1) return [whole];
  const weights = parts.map(part => minor(String(part.amount), places));
  const sum = weights.reduce((total, w) => total + w, 0n);
  if (sum <= 0n || weights.some(w => w < 0n)) return parts.map(each);
  const sign = whole < 0n ? -1n : 1n;
  const size = whole * sign;
  const exact = weights.map(w => size * w);
  const values = exact.map(e => e / sum);
  let left = size - values.reduce((total, v) => total + v, 0n);
  const order = exact.map((e, i) => [e % sum, i]).sort((x, y) => (y[0] > x[0] ? 1 : y[0] < x[0] ? -1 : x[1] - y[1]));
  for (const [, i] of order) {
    if (left === 0n) break;
    values[i] += 1n;
    left -= 1n;
  }
  return values.map(v => v * sign);
}

/** A transaction's spending parts in the reporting currency (minor units), converted once and shared out. */
export function reportParts(t, account, options, parts = spendingParts(t)) {
  const values = shareOut(reportMinor(t.amount, account, options), parts, currencies[account.currency], part =>
    reportMinor(part.amount, account, options),
  );
  return parts.map((part, i) => ({ category: part.category, value: values[i] }));
}

/** What's yours of an amount on an account you own part of. Whole accounts come back untouched, exactly. */
// A share in millionths of a percent, so a third (33.333333) is a third and not 33.33: the tax report keeps the same.
const SHARE_SCALE = 100_000_000n;
const shareFactor = share => BigInt(Math.round(share * 1_000_000));

export function owned(account, amount = account.amount) {
  if (account.share === undefined) return amount;
  const places = currencies[account.currency];
  const whole = minor(String(amount), places);
  const scaled = whole * shareFactor(account.share);
  const size = scaled < 0n ? -scaled : scaled;
  const rounded = (size + SHARE_SCALE / 2n) / SHARE_SCALE;
  return toAmount(scaled < 0n ? -rounded : rounded, places);
}

/**
 * Your share of an amount in a part-owned account, in the amount's own currency (which may differ from the account's).
 * Whole accounts and currencies without a known precision come back untouched.
 */
export function ownedIn(account, amount, currency = account.currency) {
  if (account.share === undefined || !Object.hasOwn(currencies, currency)) return amount;
  return owned({ ...account, currency }, amount);
}

/** Marks a row already at your share (a symbol: copies keep it, JSON and storage never carry it). */
const OWNED = Symbol('owned');

/**
 * An amount split into parts, at a share: each part floored, then the cents left over go to the parts with the largest
 * remainders, so the parts add up to the scaled whole and none goes below zero.
 */
function scaledParts(account, amount, parts) {
  const places = currencies[account.currency];
  const factor = shareFactor(account.share);
  const whole = minor(owned(account, amount), places);
  const exact = parts.map(part => minor(String(part.amount), places) * factor);
  const floors = exact.map(value => value / SHARE_SCALE);
  let left = whole - floors.reduce((sum, value) => sum + value, 0n);
  const values = [...floors];
  if (left >= 0n && left <= BigInt(parts.length)) {
    const order = exact
      .map((value, i) => [value % SHARE_SCALE, i])
      .sort((x, y) => (y[0] > x[0] ? 1 : y[0] < x[0] ? -1 : x[1] - y[1]));
    for (const [, i] of order) {
      if (left === 0n) break;
      values[i] += 1n;
      left -= 1n;
    }
  } else {
    // Parts that don't add up to the amount (an old restore): the last takes the difference.
    values[values.length - 1] += left;
  }
  return parts.map((part, i) => ({ ...part, amount: toAmount(values[i], places) }));
}

/**
 * Whether a transaction is settled (booked by its bank). The one rule for every figure: totals, averages, budgets,
 * trends, forecasts and alerts count settled rows only; a pending row is shown beside a figure, never inside it.
 */
export const settled = t => !t.pending;

/** Rows at your share; `all` is where a refund's purchase is looked for first. */
function atShare(rows, all, accounts, purchaseOf) {
  const byId = new Map(accounts.map(account => [account.id, account]));
  const purchases = new Map(all.map(t => [t.id, t]));
  const find = id => purchases.get(id) ?? purchaseOf?.(id) ?? null;
  return countedTransactions(rows, accounts).map(t => {
    const account = byId.get(t.accountId);
    if (!account || t[OWNED]) return t;
    const purchase = t.refundOf ? byId.get(find(t.refundOf)?.accountId) : null;
    const share = (purchase ?? account).share;
    if (share === undefined) return t;
    const at = { ...account, share };
    return {
      ...t,
      amount: owned(at, t.amount),
      ...(t.splits ? { splits: scaledParts(at, t.amount, t.splits) } : {}),
      [OWNED]: true,
    };
  });
}

/**
 * The settled transactions that count, each at your share. A refund counts at the share of the purchase it pays back
 * (`purchaseOf` finds one not in these rows). Safe to pass through twice.
 */
export function ownedTransactions(transactions, accounts, purchaseOf = null) {
  return atShare(transactions.filter(settled), transactions, accounts, purchaseOf);
}

/** The pending rows that `ownedTransactions` leaves out, at your share: what is shown beside a figure. */
export function pendingTransactions(transactions, accounts, purchaseOf = null) {
  return atShare(
    transactions.filter(t => !settled(t)),
    transactions,
    accounts,
    purchaseOf,
  );
}

/**
 * An account's own balance, at your share, in the reporting currency (minor units). Throws, as a missing exchange rate
 * does, when no statement has said its balance: callers leave it out and say so, never count it as nothing.
 */
export function balanceMinor(account, options) {
  if (account.balanceUnknown) throw Object.assign(Error('Balance unknown.'), { balanceUnknown: true });
  return reportMinor(owned(account), account, options);
}

// What convertMinor and reportMinor say when a currency has no exchange rate (shared/core/currency.mjs).
const NO_RATE = /^Exchange rates are unavailable/;

export function metrics(w, month, options = {}) {
  const scale = 10 ** currencies[options.currency || 'EUR'];
  let assets = 0n,
    debts = 0n,
    liquid = 0n;
  const allocation = {};
  let unknownBalances = 0;
  // With `leaveOut`, an amount in a currency without an exchange rate is left out and counted, never guessed:
  // balances and payments apart.
  let unconvertedBalances = 0;
  let unconverted = 0;
  let unconvertedContributions = 0;
  for (const a of w.accounts) {
    if (!counts(a)) continue; // hidden, or archived (closed): not part of what's owned today
    // A balance no statement has said is left out, and counted, so the totals say they are incomplete.
    if (a.balanceUnknown) {
      unknownBalances++;
      continue;
    }
    let value;
    try {
      value = reportMinor(owned(a), a, options);
    } catch (error) {
      if (!options.leaveOut || !NO_RATE.test(error.message)) throw error;
      unconvertedBalances++;
      continue;
    }
    if (a.kind === 'Debt') {
      debts += value;
    } else {
      assets += value;
      allocation[a.kind] = (allocation[a.kind] || 0n) + value;
      if (a.kind === 'Cash') liquid += value;
    }
  }
  let income = 0n,
    spending = 0n,
    contributions = 0n;
  const categories = {};
  const transactions = ownedTransactions(w.transactions, w.accounts, options.purchaseOf).filter(t =>
    inPeriod(t.date, month),
  );
  for (const t of transactions) {
    // Transfers are neither income nor spending: never converted, so one without a rate leaves the figures known.
    const contribution = t.kind === 'Contribution' && !t.refundOf;
    if (!t.refundOf && t.kind !== 'Income' && t.kind !== 'Expense' && !contribution) continue;
    const a = w.accounts.find(a => a.id === t.accountId);
    // A past payment counts at the rate of its day, when those are known; today's fill any gap.
    const dated = options.ratesOn ? { ...options, rates: { ...options.rates, ...options.ratesOn(t.date) } } : options;
    let value, parts;
    try {
      value = reportMinor(t.amount, a, dated);
      parts = t.kind === 'Expense' || t.refundOf ? reportParts(t, a, dated) : [];
    } catch (error) {
      if (!options.leaveOut || !NO_RATE.test(error.message)) throw error;
      // Money in and out apart from money put into investments, so each makes only its own figure unknown.
      if (contribution) unconvertedContributions++;
      else unconverted++;
      continue;
    }
    // A confirmed refund is less spending in its category, not income.
    if (t.refundOf) {
      spending -= value;
      for (const part of parts) {
        categories[part.category] = (categories[part.category] || 0n) - part.value;
      }
      continue;
    }
    if (t.kind === 'Income') income += value;
    if (t.kind === 'Contribution') contributions += value;
    if (t.kind === 'Expense') {
      spending += value;
      for (const part of parts) {
        categories[part.category] = (categories[part.category] || 0n) + part.value;
      }
    }
  }
  // Pending money in and out of the period, beside the totals and never in them. A pending row without an exchange
  // rate makes only its own subtotal unknown (null).
  const waiting = { income: 0n, spending: 0n };
  for (const t of pendingTransactions(w.transactions, w.accounts, options.purchaseOf)) {
    if (!inPeriod(t.date, month) || (t.kind !== 'Income' && t.kind !== 'Expense' && !t.refundOf)) continue;
    const key = t.kind === 'Income' && !t.refundOf ? 'income' : 'spending';
    if (waiting[key] === null) continue;
    const a = w.accounts.find(a => a.id === t.accountId);
    const dated = options.ratesOn ? { ...options, rates: { ...options.rates, ...options.ratesOn(t.date) } } : options;
    try {
      const value = reportMinor(t.amount, a, dated);
      waiting[key] += t.refundOf ? -value : value;
    } catch {
      waiting[key] = null;
    }
  }
  const pendingFigure = value => (value === null ? null : Number(value) / scale);
  const values = entries =>
    Object.entries(entries)
      .filter(([, value]) => value !== 0n)
      .map(([name, value]) => ({ name, value: Number(value) / scale }))
      .sort((a, b) => b.value - a.value);
  return {
    assets: Number(assets) / scale,
    debts: Number(debts) / scale,
    netWorth: Number(assets - debts) / scale,
    unknownBalances,
    unconvertedBalances,
    unconverted,
    unconvertedContributions,
    liquid: Number(liquid) / scale,
    income: Number(income) / scale,
    spending: Number(spending) / scale,
    contributions: Number(contributions) / scale,
    saved: Number(income - spending) / scale,
    savingsRate: income > 0n ? (Number(income - spending) / Number(income)) * 100 : null,
    allocation: values(allocation),
    categories: values(categories),
    pending: {
      income: pendingFigure(waiting.income),
      spending: pendingFigure(waiting.spending),
    },
    transactions,
  };
}
/** More than any statement or list has: past it a file is refused while it is read, before it fills the memory. */
const CSV_ROWS = 100_000;
const CSV_CELLS = 3_000_000;

/**
 * Rows of a CSV, without empty lines; `lines` receives each kept row's file line, for error messages.
 * @param {string} input
 * @param {string} [delimiter]
 * @param {number[] | null} [lines]
 * @returns {string[][]}
 */
export function parseCSV(input, delimiter = ',', lines = null) {
  const rows = [];
  let row = [],
    field = '',
    quoted = false,
    line = 1,
    start = 1,
    cells = 0;
  const keep = () => {
    if (!row.some(Boolean)) return;
    if (rows.length >= CSV_ROWS) throw Error('This file has too many rows.');
    rows.push(row);
    lines?.push(start);
  };
  const csv = input.replace(/^\uFEFF/, '');
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i];
    if (c === '\n' || (c === '\r' && csv[i + 1] !== '\n')) line++;
    if (c === '"') {
      if (quoted && csv[i + 1] === '"') {
        field += '"';
        i++;
      } else if (quoted || field === '') {
        quoted = !quoted;
      } else {
        throw Error('Unexpected quote in CSV.');
      }
    } else if (c === delimiter && !quoted) {
      if (++cells > CSV_CELLS) throw Error('This file has too many columns.');
      row.push(field);
      field = '';
    } else if ((c === '\n' || c === '\r') && !quoted) {
      if (c === '\r' && csv[i + 1] === '\n') {
        i++;
        line++;
      }
      row.push(field);
      keep();
      row = [];
      field = '';
      start = line;
    } else {
      field += c;
    }
  }
  if (quoted) throw Error('Unclosed quote in CSV.');
  row.push(field);
  keep();
  return rows;
}
