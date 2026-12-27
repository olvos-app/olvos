// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Validated tax report requests and workspace-wide reporting settings; no country tax rules.
import { currencies } from '../../shared/core/domain.mjs';
import { validYearStart } from '../../shared/investments/limits.mjs';
import { taxReport } from '../../shared/investments/tax.mjs';
import { fail } from '../lib/errors.mjs';
import { isObject, kept } from '../lib/kept.mjs';
import { lotHistory } from './lots.mjs';

const KEY = kept('taxReportSettings', 'tax', isObject);
const DEFAULTS = { yearStart: '01-01', holdingDays: 365 };
const object = input => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('Choose valid tax report options.');
};

/**
 * A broker's closed positions and the days they are known to be complete for: the last read's window when every page
 * of it was read, and each statement imported whole with its Closed Positions table.
 */
export function brokerTrades(details) {
  const coverage = details?.coverage ?? {};
  const covered = [
    ...(coverage.closedTradesComplete && coverage.windowFrom && (coverage.apiTo || coverage.to)
      ? [{ from: coverage.windowFrom, to: coverage.apiTo || coverage.to }]
      : []),
    ...(details?.imports ?? []).filter(row => row.period && !row.partial && row.closedPositions).map(row => row.period),
  ];
  return { trades: details?.trades ?? [], covered };
}

export function createTax(
  store,
  { fx, connectors = new Map(), history = account => lotHistory(store, account), now } = {},
) {
  const settings = () => ({ ...DEFAULTS, ...store.cache.get(KEY) });
  return {
    settings,
    save(input) {
      object(input);
      if (!validYearStart(input.yearStart)) throw fail('Choose a valid yearly start date (not 29 February).');
      if (
        input.holdingDays !== null &&
        (!Number.isInteger(input.holdingDays) || input.holdingDays < 1 || input.holdingDays > 36500)
      ) {
        throw fail('Choose a holding period from 1 to 36500 days, or turn the split off.');
      }
      const saved = { yearStart: input.yearStart, holdingDays: input.holdingDays };
      store.cache.put(KEY, saved);
      return saved;
    },
    async report(input = {}) {
      object(input);
      if (input.year !== undefined && (!Number.isInteger(input.year) || input.year < 1900 || input.year > 9998)) {
        throw fail('Choose a tax year from 1900 to 9998.');
      }
      const currency = input.currency ?? 'EUR';
      if (typeof currency !== 'string' || !Object.hasOwn(currencies, currency)) {
        throw fail('Choose a supported reporting currency.');
      }
      const accounts = store
        .accounts()
        .accounts.filter(account => ['Cash', 'Investments', 'Crypto'].includes(account.kind));
      const entries = accounts.map(account => {
        const details = history(account);
        return {
          account,
          activities: details?.activities ?? [],
          positions: details?.positions ?? [],
          trades: details?.trades ?? [],
          coverage: details?.coverage ?? null,
          // A source that reports closed positions instead of its trades has paired them: the report takes its pairing.
          ...(connectors.get(account.source?.providerId)?.pairedTrades ? { brokerTrades: brokerTrades(details) } : {}),
        };
      });
      const activities = entries.flatMap(entry => entry.activities);
      // Closed positions are converted on their own open and close days too.
      const opened = entries.flatMap(entry =>
        (entry.brokerTrades?.trades ?? []).flatMap(trade => [trade.openedAt, trade.closedAt]),
      );
      const dates = [...activities.map(row => row.date), ...opened]
        .map(date => (typeof date === 'string' ? date.slice(0, 10) : null))
        .filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date ?? ''))
        .sort();
      const codes = [
        ...new Set([
          currency,
          ...accounts.map(account => account.currency),
          ...activities.map(row => row.currency).filter(code => Object.hasOwn(currencies, code)),
        ]),
      ];
      const ratesOn =
        codes.length > 1 ? await fx?.history?.(codes, dates[0], { strict: true }).catch(() => null) : null;
      return taxReport(entries, {
        ...settings(),
        year: input.year,
        currency,
        ratesOn: ratesOn ?? (() => null),
        ...(now ? { now: now() } : {}),
      });
    },
  };
}
