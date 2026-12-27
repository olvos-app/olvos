// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Your data is never trapped: a CSV of any list, and everything you've entered in a documented, readable format
// (docs/data-export.md). Sign-in details and source credentials are never part of either.
import { tagsOf } from '../../shared/cashflow/tags.mjs';
import { csvCell, csvSafe } from '../../shared/core/csv.mjs';
import { settled } from '../../shared/core/domain.mjs';
import { ENTERED } from '../../shared/investments/tax.mjs';
import { PRICE_FEEDS_KEY } from '../markets/pricefeeds.mjs';
import { createChanges } from './changes.mjs';

const CSV_HEADERS = [
  'date',
  'description',
  'amount',
  'type',
  'category',
  'external_id',
  'account',
  'currency',
  'tags',
  'note',
  'status',
  'split_id',
  'split_part',
];
// The cache rows that hold what a person entered. An allow-list, so nothing new leaks out by default.
const SAVED = {
  rules: 'categoryRules',
  budgets: 'budgets',
  goals: 'goals',
  allocation: 'allocation',
  holdingTargets: 'allocation-holding',
  strategies: 'allocation-strategies-v1',
  savedPlan: 'planning-projection-v1',
  lifeEvents: 'planning-life-events-v1',
  planningScenarios: 'planning-scenarios-v1',
  decisions: 'decisions-v1',
  timelineNotes: 'timeline-notes-v1',
  monthReviews: 'month-reviews-v1',
  plannedTransfers: 'planned-transfers-v1',
  contributionLimits: 'contributionLimits',
  alerts: 'alerts-v1',
  inbox: 'inbox-v1',
  notifications: 'notifications-v1',
  portfolioRules: 'rules-v1',
  watchlist: 'watchlist-v1',
  chartDrawings: 'chart-drawings-v1',
  holdingNotes: 'holding-notes-v1',
  monthlyPlan: 'monthlyPlan',
  recurring: 'recurringEdits',
  reports: 'savedReports',
  taxReportSettings: 'taxReportSettings',
  snapshots: 'snapshots',
  instrumentFacts: 'instrument-facts-v1',
  classifications: 'classifications-v1',
  householdAgreement: 'household-agreement-v1',
};

/**
 * One row per transaction, newest first; a split is one row per part, so categories and totals both add up. Its last two
 * columns say which rows are one payment, so an import puts them back together.
 */
export function transactionsCsv(transactions, accounts) {
  const byId = new Map(accounts.map(a => [a.id, a]));
  const rows = [...transactions]
    .sort((a, b) => b.date.localeCompare(a.date))
    .flatMap(t => {
      const account = byId.get(t.accountId);
      return (t.splits ?? [{ category: t.category, amount: t.amount }]).map((part, i, all) => [
        t.date,
        csvSafe(t.description),
        part.amount,
        t.kind,
        csvSafe(part.category ?? ''),
        t.externalId ? csvSafe(t.externalId) : '',
        csvSafe(account?.name ?? ''),
        account?.currency ?? '',
        csvSafe(tagsOf(t).join('; ')),
        csvSafe(t.note ?? ''),
        // Booked or pending, on every part of a split: totals add up the booked rows only.
        settled(t) ? 'booked' : 'pending',
        t.splits ? csvSafe(t.id) : '',
        t.splits ? `${i + 1}/${all.length}` : '',
      ]);
    });
  return [CSV_HEADERS, ...rows].map(row => row.map(csvCell).join(',')).join('\n');
}

export function taxCsv(report) {
  const header = [
    'type',
    'account',
    'symbol',
    'date',
    'acquired',
    'quantity',
    'method',
    'holding_period',
    'currency',
    'cost_basis',
    'proceeds',
    'gain',
    'amount',
    'reporting_currency',
    'reporting_basis',
    'reporting_proceeds',
    'reporting_gain',
    'reporting_amount',
    'reason',
  ];
  const disposals = report.disposals.map(row => [
    'disposal',
    csvSafe(row.account ?? ''),
    csvSafe(row.symbol ?? ''),
    row.date,
    row.acquired,
    row.quantity,
    row.method,
    row.period,
    row.currency,
    row.costBasis,
    row.proceeds,
    row.realisedGain,
    '',
    report.currency,
    row.reporting.costBasis,
    row.reporting.proceeds,
    row.reporting.realisedGain,
    '',
    [
      row.optionEvent
        ? { expiry: 'Option expired', exercise: 'Option exercised', assignment: 'Option assigned' }[row.optionEvent]
        : '',
      row.basisPending ? 'Merger with cash: basis depends on your country' : '',
      row.reporting.realisedGain === null ? 'Missing dated exchange rate' : '',
    ]
      .filter(Boolean)
      .join('; '),
  ]);
  const income = report.income.map(row => [
    row.kind,
    csvSafe(row.account ?? ''),
    csvSafe(row.symbol ?? ''),
    row.date,
    '',
    '',
    '',
    '',
    row.currency,
    '',
    '',
    '',
    row.amount,
    report.currency,
    '',
    '',
    '',
    row.reportingAmount,
    row.amount === null
      ? 'Unknown amount or currency'
      : row.reportingAmount === null
        ? 'Missing dated exchange rate'
        : '',
  ]);
  const unknowns = report.unknowns.map(row => [
    'unknown',
    csvSafe(row.account ?? ''),
    csvSafe(row.symbol ?? ''),
    row.date,
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    report.currency,
    '',
    '',
    '',
    '',
    row.reason,
  ]);
  // Accounts kept by hand count what was entered: one row each says so, beside the figures it makes up.
  const entered = (report.entered ?? []).map(name => [
    'entered',
    csvSafe(name),
    ...Array(header.length - 3).fill(''),
    ENTERED,
  ]);
  return [header, ...disposals, ...income, ...unknowns, ...entered]
    .map(row => row.map(value => csvCell(csvSafe(String(value ?? '')))).join(','))
    .join('\n');
}

export function fullExport(store, now = new Date().toISOString()) {
  const { accounts } = store.accounts();
  return {
    format: 'olvos-export',
    version: 1,
    exportedAt: now,
    accounts,
    transactions: store.transactions.all(),
    ...Object.fromEntries(Object.entries(SAVED).map(([name, id]) => [name, store.cache.asKept(id)])),
    // What syncs, imports and edits changed, as this person sees it: their accounts, at their share.
    changes: createChanges(store).list({ limit: 500 }).changes,
    // Price links keep their header names; the sealed values (API keys) stay on this server.
    priceFeeds: (() => {
      const saved = store.cache.get(PRICE_FEEDS_KEY); // nothing when unreadable: it may hold sealed keys anywhere
      return saved ? { ...saved, feeds: saved.feeds.map(({ sealedHeaders: _sealed, ...entry }) => entry) } : null;
    })(),
    // What each connected or hand-kept account holds and did: positions, and the activity (trades, income, transfers)
    // they come from, as saved. Connection settings and credentials are not part of these records.
    investments: accounts
      .filter(account => account.source?.connectionId)
      .map(account => {
        const connectionId = account.source.connectionId;
        const saved = store.sources.details(connectionId);
        if (!saved) return null;
        const archiveId = store.sources.get(connectionId)?.archiveId;
        const details = archiveId ? store.history.compose(archiveId, saved) : saved;
        return { accountId: account.id, positions: details.positions ?? [], activities: details.activities ?? [] };
      })
      .filter(Boolean),
    classificationTargets: Object.fromEntries(
      (store.cache.get('classifications-v1')?.classifications || []).map(item => [
        item.id,
        store.cache.asKept(`allocation-classification:${item.id}`),
      ]),
    ),
  };
}
