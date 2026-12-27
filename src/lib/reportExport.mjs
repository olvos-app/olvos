// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A custom report's CSV, named and headed by the request that produced its rows, never by the controls shown later.
import { csvCell, csvSafe } from '../../shared/core/csv.mjs';
import { currencies } from '../../shared/core/domain.mjs';
import { plainDecimal } from './numbers.mjs';

/**
 * @typedef {{ show: string, by: string, over: string, from: string, to: string, currency: string,
 *   view: 'household' | 'me' }} ReportRequest
 * @typedef {{ over: string, columns: string[], rows: { name: string, total: number,
 *   cells: Record<string, number> }[] }} ReportRows
 * @typedef {{ by: string, total: string }} ReportLabels
 */

/** Two requests are the same question: same choices, dates, currency and household view. */
export const sameRequest = (/** @type {ReportRequest} */ a, /** @type {ReportRequest} */ b) =>
  a.show === b.show &&
  a.by === b.by &&
  a.over === b.over &&
  a.from === b.from &&
  a.to === b.to &&
  a.currency === b.currency &&
  a.view === b.view;

/**
 * Whether Export may write a file now, and if not, why: only a finished answer to the request on screen.
 * @param {{ request: ReportRequest, result: { rows: unknown[] } } | null} answer
 * @param {ReportRequest} shown
 * @param {{ reading: boolean, failed: boolean }} read
 * @returns {'ready' | 'reading' | 'failed' | 'empty'}
 */
export function exportState(answer, shown, read) {
  if (read.failed) return 'failed';
  if (read.reading || !answer || !sameRequest(answer.request, shown)) return 'reading';
  return answer.result.rows.length ? 'ready' : 'empty';
}

/** The file name: what the report shows, its dates, currency and, for just your own money, that too. */
export function reportFileName(/** @type {ReportRequest} */ request) {
  const dates = !request.from && !request.to ? 'all-time' : `${request.from || 'start'}-to-${request.to || 'today'}`;
  const mine = request.view === 'me' ? '-mine' : '';
  return `olvos-report-${request.show}-by-${request.by}-${request.over}-${dates}-${request.currency}${mine}.csv`;
}

/**
 * The CSV: a plain table, one row per group.
 * @param {ReportRows} result
 * @param {ReportLabels} labels
 * @param {string} currency the amounts' decimals follow it
 */
export function reportCsv(result, labels, currency) {
  const places = currencies[currency] ?? 2;
  const multi = result.over !== 'total';
  const head = [labels.by, ...(multi ? result.columns : []), labels.total];
  const body = result.rows.map(r => [
    r.name,
    ...(multi ? result.columns.map(c => plainDecimal(r.cells[c] ?? 0, places)) : []),
    plainDecimal(r.total, places),
  ]);
  return [head, ...body].map(row => row.map(text => csvCell(csvSafe(text))).join(',')).join('\n');
}
