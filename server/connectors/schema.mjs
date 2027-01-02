// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Validation of what connectors return. Every connector's output passes through here,
// so the rest of Olvos can trust the shape regardless of which source produced it.
import { placeValid } from '../../shared/cashflow/place.mjs';
import { ACCOUNT_TYPES, BALANCE_BASES, currencies, dateValid, minor } from '../../shared/core/domain.mjs';
import { ACCOUNT_KINDS } from './sdk.mjs';

const fail = message => {
  throw Object.assign(new Error(`Unsupported source data: ${message}. Nothing was imported.`), { status: 400 });
};
const text = (v, max = 160) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const iso = v => typeof v === 'string' && dateValid(v.slice(0, 10)) && Number.isFinite(Date.parse(v));

function amountValid(value, currency, { signed = false } = {}) {
  if (typeof value !== 'string') return false;
  try {
    const units = minor(value, currencies[currency]);
    return (signed || units >= 0n) && units <= 100000000000000n && units >= -100000000000000n;
  } catch {
    return false;
  }
}

/** Leaves out accounts in a currency Olvos can't count, with their rows and a warning, so the others still sync. */
function supported(snapshot) {
  if (snapshot.accounts.length > 5_000) return snapshot; // refused below
  const other = snapshot.accounts.filter(a => /^[A-Z]{3}$/.test(a?.currency) && !Object.hasOwn(currencies, a.currency));
  if (!other.length || other.length === snapshot.accounts.length) return snapshot;
  const unsupported = new Set(other);
  const left = new Set(other.map(a => a.externalId));
  const ours = row => !left.has(row.accountExternalId);
  return {
    ...snapshot,
    accounts: snapshot.accounts.filter(a => !unsupported.has(a)),
    ...(Array.isArray(snapshot.transactions) ? { transactions: snapshot.transactions.filter(ours) } : {}),
    ...(Array.isArray(snapshot.transactionCoverage)
      ? { transactionCoverage: snapshot.transactionCoverage.filter(ours) }
      : {}),
    warnings: [
      ...snapshot.warnings,
      ...other.map(a => `${a.name} is in ${a.currency}, which Olvos doesn’t support yet, so it was left out.`),
    ],
  };
}

/** The snapshot as the rest of Olvos may use it; throws on anything out of shape. */
export function validateSnapshot(read) {
  const snapshot = Array.isArray(read?.accounts) && Array.isArray(read.warnings) ? supported(read) : read;
  if (snapshot?.version !== 1 || !iso(snapshot.fetchedAt)) fail('missing version or fetchedAt');
  if (!Array.isArray(snapshot.accounts) || !snapshot.accounts.length || snapshot.accounts.length > 500) {
    fail('expected 1–500 accounts');
  }
  if (!Array.isArray(snapshot.warnings) || snapshot.warnings.some(w => typeof w !== 'string')) {
    fail('warnings must be strings');
  }

  const accounts = new Map();
  for (const a of snapshot.accounts) {
    if (!text(a.externalId) || accounts.has(a.externalId)) fail('account externalId missing or duplicated');
    if (!text(a.name, 120) || !text(a.institution, 120)) fail('account name and institution are required');
    if (!ACCOUNT_KINDS.includes(a.kind)) fail(`account kind must be one of ${ACCOUNT_KINDS.join(', ')}`);
    if (a.type !== undefined && !ACCOUNT_TYPES.includes(a.type)) {
      fail(`account type must be one of ${ACCOUNT_TYPES.join(', ')}`);
    }
    if (!Object.hasOwn(currencies, a.currency)) fail(`unsupported currency ${String(a.currency).slice(0, 8)}`);
    if (!amountValid(a.amount, a.currency)) {
      fail('account amount must be a non-negative decimal string (debts: amount owed)');
    }
    if (
      a.overdraft !== undefined &&
      !(
        a.kind === 'Cash' &&
        Number(a.amount) === 0 &&
        amountValid(a.overdraft, a.currency) &&
        minor(a.overdraft, currencies[a.currency]) > 0n
      )
    ) {
      fail('account overdraft must be the positive amount owed on a cash account whose amount is zero');
    }
    if (!iso(a.asOf)) fail('account asOf must be an ISO date');
    if (a.balanceBasis !== undefined && !BALANCE_BASES.includes(a.balanceBasis)) {
      fail(`account balanceBasis must be one of ${BALANCE_BASES.join(', ')}`);
    }
    if (a.holdings !== undefined && !Array.isArray(a.holdings)) fail('holdings must be an array');
    if (a.balanceEvidence !== undefined) {
      if (!Array.isArray(a.balanceEvidence) || a.balanceEvidence.length > 100) fail('invalid balance evidence');
      for (const b of a.balanceEvidence) {
        if (
          b.basis !== 'closing-booked' ||
          !dateValid(b.date) ||
          b.currency !== a.currency ||
          !amountValid(b.amount, b.currency, { signed: true })
        ) {
          fail('invalid booked balance evidence');
        }
      }
    }
    accounts.set(a.externalId, a);
  }

  const transactions = snapshot.transactions ?? [];
  if (!Array.isArray(transactions) || transactions.length > 100000) fail('transactions must be an array (max 100,000)');
  const ids = new Set();
  for (const t of transactions) {
    const account = accounts.get(t.accountExternalId);
    if (!account) fail('transaction refers to an unknown account');
    if (!text(t.externalId) || ids.has(`${t.accountExternalId}|${t.externalId}`)) {
      fail('transaction externalId missing or duplicated');
    }
    if (t.dateBasis !== undefined && !['booking', 'reported'].includes(t.dateBasis)) {
      fail('invalid transaction date basis');
    }
    if (!dateValid(t.date)) fail('transaction date must be YYYY-MM-DD');
    if (t.currency !== account.currency) fail('transaction currency must match its account');
    if (!amountValid(t.amount, t.currency, { signed: true }) || minor(t.amount, currencies[t.currency]) === 0n) {
      fail('transaction amount must be a non-zero signed decimal string');
    }
    if (!text(t.description, 300)) fail('transaction description is required');
    if (t.category !== undefined && !text(t.category, 80)) fail('transaction category must be short text');
    if (t.place !== undefined && !placeValid(t.place)) fail('invalid transaction place');
    ids.add(`${t.accountExternalId}|${t.externalId}`);
  }
  if (snapshot.transactionCoverage !== undefined) {
    if (!Array.isArray(snapshot.transactionCoverage) || snapshot.transactionCoverage.length > 500) {
      fail('invalid transaction coverage');
    }
    const covered = new Set();
    for (const c of snapshot.transactionCoverage) {
      if (
        !accounts.has(c.accountExternalId) ||
        covered.has(c.accountExternalId) ||
        !dateValid(c.from) ||
        !dateValid(c.to) ||
        c.from > c.to ||
        !['complete', 'partial', 'missing'].includes(c.status) ||
        !['booking', 'reported'].includes(c.dateBasis) ||
        !Number.isSafeInteger(c.pendingCount) ||
        c.pendingCount < 0 ||
        (c.unread !== undefined &&
          (!dateValid(c.unread?.from) ||
            !dateValid(c.unread?.to) ||
            c.unread.from > c.unread.to ||
            (c.unread.pages !== undefined && !(Number.isSafeInteger(c.unread.pages) && c.unread.pages > 0))))
      ) {
        fail('invalid transaction coverage');
      }
      covered.add(c.accountExternalId);
    }
  }
  return snapshot;
}
