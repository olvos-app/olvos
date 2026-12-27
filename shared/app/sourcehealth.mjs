// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Health signals explain saved data; they never trigger a provider request or infer a live balance. Each issue is a
// key (worded in the page language under health → sources.issues) with the day count where one applies. A gap in
// what is known of the past is marked `history`: the account works, it is not a connection to fix.
import { daysBetween } from '../core/period.mjs';

/** How often a source may sync by itself. A source can also follow the setting for all of them, kept as 'default'. */
export const SYNC_INTERVALS = /** @type {const} */ (['off', '6h', '12h', 'daily', 'weekly']);

/**
 * A source that couldn't be read and is read again by itself (`nextSyncAt`, from the scheduler): nothing for a person
 * to do yet. Its values still count as old once a week has passed.
 */
export const waitsForRetry = connection => connection?.status === 'error' && Boolean(connection.nextSyncAt);

/** @typedef {{ key: 'disconnected' | 'expired' | 'failed' | 'authorizing' | 'expiresSoon' | 'staleSynced' | 'staleRefresh' | 'staleManual' | 'atCost' | 'cashIncomplete', count?: number, history?: boolean, date?: string, until?: string }} SourceIssue */
/** @returns {SourceIssue[]} */
export function sourceIssues(account, connection, change, today) {
  /** @type {SourceIssue[]} */
  const issues = [];
  const days = date => daysBetween(date.slice(0, 10), today);
  if (connection?.status === 'disconnected') {
    issues.push({ key: 'disconnected' });
  } else if (
    connection?.status === 'expired' ||
    (connection?.consentExpiresAt && days(connection.consentExpiresAt) > 0)
  ) {
    issues.push({ key: 'expired' });
  } else if (!waitsForRetry(connection) && (connection?.lastError || connection?.status === 'error')) {
    issues.push({ key: 'failed' });
  } else if (connection?.status === 'authorizing') {
    issues.push({ key: 'authorizing' });
  } else if (connection?.consentExpiresAt && days(connection.consentExpiresAt) >= -14) {
    issues.push({ key: 'expiresSoon' });
  }
  // A connected account is as fresh as its last read, even when the bank dates an unmoved balance months back.
  const read = account.source?.syncedAt ?? account.asOf;
  const age = read ? days(read) : NaN;
  // Holdings added by hand are never synced: what can stop is the app refreshing their prices.
  const stale = !account.source
    ? 'staleManual'
    : account.source.providerId === 'manual'
      ? 'staleRefresh'
      : 'staleSynced';
  if (age > (account.source ? 7 : 90)) issues.push({ key: stale, count: age });
  if (account.source?.atCost) issues.push({ key: 'atCost' });
  // Only connected accounts have cash movements to miss. Flag movements missing at the end, none at all, or values
  // before the first known movement (deposits then would read as growth).
  const known = change?.coverage;
  const late = !!known?.from && known.from.slice(0, 10) > (change?.startDate ?? '').slice(0, 10);
  const early = !!known?.to && known.to.slice(0, 10) < (change?.endDate ?? today).slice(0, 10);
  const gap = !known?.from || !known?.to || late || early;
  if (account.source && account.source.providerId !== 'manual' && change && !change.cashMovementsComplete && gap) {
    // A gap in what is known of the past, not a broken connection. Each end that is missing is named: the first known
    // day when the start is missing, the last when the end is; neither when nothing is known.
    issues.push({
      key: 'cashIncomplete',
      history: true,
      ...(known?.from && known?.to && late ? { date: known.from.slice(0, 10) } : {}),
      ...(known?.from && known?.to && early ? { until: known.to.slice(0, 10) } : {}),
    });
  }
  return issues;
}
