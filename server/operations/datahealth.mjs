// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Bounded, local-only health checks with actions and explicit unknowns; never repairs financial records.
import { countedOn } from '../../shared/accounts/accountstatus.mjs';
import { OLD_AFTER } from '../../shared/app/explain.mjs';
import { hashFor } from '../../shared/app/routes.mjs';
import { sourceIssues } from '../../shared/app/sourcehealth.mjs';
import { reportMinor } from '../../shared/core/currency.mjs';
import { currencies } from '../../shared/core/domain.mjs';
import { DAY, localDate } from '../../shared/core/period.mjs';
import { currentViewer } from '../access/viewer.mjs';
import { fail } from '../lib/errors.mjs';
import { followedListings, heldItems } from './alerts.mjs';

const AREAS = ['sources', 'prices', 'fx', 'transfers', 'categories', 'coverage', 'lots'];
const MAX_ACCOUNTS = 50;
const MAX_HISTORY = 10000;
const MAX_MATCHING = 2000;
const MAX_AFFECTED = 10;
const ACTIONS = {
  sources: { label: 'Open sources', route: hashFor('sources') },
  prices: { label: 'Review investment values', route: hashFor('investments') },
  fx: { label: 'Review account exchange rates', route: hashFor('assets') },
  transfers: { label: 'Review transfers', route: hashFor('cash-flow', '', { review: 'matches' }) },
  categories: { label: 'Sort transactions', route: hashFor('cash-flow', '', { review: 'sort' }) },
  coverage: { label: 'Check saved data', route: hashFor('sources', '', { check: 'saved' }) },
  lots: { label: 'Review holding lots', route: hashFor('investments') },
};

/** `nextSync(connection)`: when a source is read again by itself (ISO), or null when it won't be. */
export function createDataHealth(
  store,
  { categories, analytics, lots, fx, nextSync = () => null, now = () => new Date() },
) {
  return {
    get({ currency = 'EUR' } = {}) {
      if (!Object.hasOwn(currencies, currency)) {
        throw fail('Choose a supported reporting currency.');
      }
      const issues = [];
      const checks = [];
      const all = store.accounts().accounts;
      const today = localDate(now());
      // Hidden and closed (archived) accounts raise no issues; a connection still knows all of its accounts.
      const accounts = countedOn(all, today);
      const affected = rows => rows.slice(0, MAX_AFFECTED).map(row => ({ id: row.id, name: row.name }));
      // `key` and `params` let the page say the issue in its own language; title and detail stay as English for the
      // monthly review's saved records and anything reading the API.
      function add(area, id, severity, title, detail, rows = [], params = rows.length ? { count: rows.length } : {}) {
        const key = id === 'unavailable' ? 'unavailable' : `${area}.${id}`;
        issues.push({
          id: `${area}:${id}`,
          area,
          severity,
          title,
          detail,
          key,
          params,
          affected: affected(rows),
          action: ACTIONS[area],
        });
      }
      function check(area, run) {
        try {
          run();
          checks.push({ area, status: 'checked' });
        } catch (error) {
          add(
            area,
            'unavailable',
            'info',
            'Check not completed',
            error.healthLimit
              ? 'This check exceeds the quick-review limit (2,000 payments for matching; 50 accounts and 10,000 evidence records for reconciliation and lots). Open its review for the full check.'
              : 'This check could not run on the saved data. Open its review to investigate.',
            [],
            { limit: Boolean(error.healthLimit) },
          );
          checks.push({ area, status: 'unavailable' });
        }
      }
      check('sources', () => {
        const connections = new Map(store.sources.list().map(row => [row.id, { ...row, nextSyncAt: nextSync(row) }]));
        const flagged = accounts.filter(
          account => sourceIssues(account, connections.get(account.source?.connectionId), null, today).length,
        );
        if (flagged.length) {
          add(
            'sources',
            'saved',
            'attention',
            'Source values need review',
            `${flagged.length} accounts have old values, connection warnings or holdings valued at cost.`,
            flagged,
          );
        }
        const undated = accounts.filter(account => !account.asOf);
        if (undated.length) {
          add(
            'sources',
            'undated',
            'info',
            'Values have no recorded date',
            `${undated.length} accounts have no valuation date.`,
            undated,
          );
        }
        const unlinked = accounts.filter(
          account =>
            account.source &&
            !account.source.connectionId.startsWith('demo:') &&
            !connections.has(account.source.connectionId),
        );
        if (unlinked.length) {
          add(
            'sources',
            'unlinked',
            'info',
            'Accounts without their connection',
            `${unlinked.length} accounts have values from a source, but their connections aren’t saved here, so they can’t be checked.`,
            unlinked,
          );
        }
        const unattached = [...connections.values()].filter(
          connection =>
            !all.some(account => account.source?.connectionId === connection.id) &&
            sourceIssues({}, connection, null, today).length,
        );
        if (unattached.length) {
          add(
            'sources',
            'connections',
            'attention',
            'Source connections need review',
            `${unattached.length} connections without linked accounts have sync or access warnings.`,
            unattached.map(connection => ({ id: connection.id, name: connection.name || connection.providerId })),
          );
        }
      });
      check('prices', () => {
        // Prices are kept for the whole household; a member hears only about listings they hold or watch.
        const viewer = currentViewer();
        const mine =
          viewer?.role === 'member'
            ? new Set([
                ...heldItems(store, analytics, today).map(item => String(item.symbol).toUpperCase()),
                ...followedListings(store, analytics, today).map(listing => String(listing.symbol).toUpperCase()),
              ])
            : null;
        const series = store.prices.series().filter(row => !mine || mine.has(String(row.symbol).toUpperCase()));
        const missing = series.filter(row => row.status !== 'ready' || !row.last_date);
        const stale = series.filter(
          row => row.last_date && sourceIssues({ asOf: row.last_date, source: {} }, null, null, today).length,
        );
        if (missing.length) {
          add(
            'prices',
            'missing',
            'attention',
            'Price history is incomplete',
            `${missing.length} tracked listings have missing or unfinished daily prices.`,
            missing.map(row => ({ id: `${row.symbol}:${row.currency}`, name: row.symbol })),
          );
        }
        if (stale.length) {
          add(
            'prices',
            'stale',
            'attention',
            'Saved prices are old',
            `${stale.length} tracked listings have no close in the last seven days.`,
            stale.map(row => ({ id: `${row.symbol}:${row.currency}`, name: row.symbol })),
          );
        }
        const atCost = accounts.filter(account => account.source?.atCost);
        if (atCost.length) {
          add(
            'prices',
            'cost',
            'attention',
            'Current holding prices are missing',
            `${atCost.length} accounts include holdings valued at cost rather than a current price.`,
            atCost,
          );
        }
        // A market price is old after a week, a price typed by hand after months (OLD_AFTER); an account saved before
        // the two were dated apart is judged by its oldest price, as a market one.
        const olderThan = (day, days) => !!day && Date.parse(today) - Date.parse(day.slice(0, 10)) > days * DAY;
        const dated = accounts.filter(({ source }) =>
          source?.quotedAt || source?.typedAt
            ? olderThan(source.quotedAt, OLD_AFTER.source) || olderThan(source.typedAt, OLD_AFTER.hand)
            : olderThan(source?.pricedAt, OLD_AFTER.source),
        );
        if (dated.length) {
          add(
            'prices',
            'valuations',
            'attention',
            'Holding prices need updating',
            `${dated.length} accounts have old holding prices: a market price over a week old, or a typed one over three months.`,
            dated,
          );
        }
      });
      check('fx', () => {
        const foreign = accounts.filter(account => account.currency !== currency);
        if (!foreign.length) return;
        const saved = fx.saved();
        const missing = foreign.filter(account => {
          try {
            reportMinor('1', account, { currency, rates: saved?.rates });
            return false;
          } catch {
            return true;
          }
        });
        if (missing.length) {
          add(
            'fx',
            'missing',
            'attention',
            'Exchange rates are missing',
            `${missing.length} accounts need an exchange rate; currencies outside reference-rate coverage need a manual rate.`,
            missing,
          );
        }
        if (!saved || saved.stale) {
          add(
            'fx',
            'dated',
            'info',
            'Reference rates are unavailable or old',
            'No recent saved reference rates are available. Manual account rates may still be used.',
            foreign,
          );
        }
      });
      check('transfers', () => {
        if (store.transactions.count() > MAX_MATCHING) throw Object.assign(Error(), { healthLimit: true });
        const matches = categories.matches().items.filter(row => row.type === 'transfer');
        if (matches.length) {
          add(
            'transfers',
            'suggested',
            'attention',
            'Possible transfers need confirmation',
            `Possible transfer pairs: ${matches.length}. These may be money moving between your accounts, not income or spending.`,
            matches.map(row => ({ id: row.outId, name: `${row.out.account} → ${row.in.account}` })),
          );
        }
        const transfers = store.transactions
          .all()
          .filter(row => row.kind === 'Transfer' || row.kind === 'Contribution');
        if (transfers.length) {
          add(
            'transfers',
            'limits',
            'info',
            'The other side of transfers isn’t checked',
            `Olvos doesn’t check that the other side of ${transfers.length} transfers or contributions was recorded. A missing one doesn’t mean the transfer is wrong.`,
            [],
            { count: transfers.length },
          );
        }
      });
      check('categories', () => {
        const count = categories.openCount();
        if (count) {
          add(
            'categories',
            'open',
            'attention',
            'Transactions need categories',
            `${count} transactions are waiting to be sorted.`,
            [],
            {
              count,
            },
          );
        }
      });
      let evidenceWithinBudget;
      const evidenceReady = () => {
        if (evidenceWithinBudget === undefined) {
          let records = store.history
            .list()
            .reduce(
              (sum, archive) => sum + Object.values(archive.counts).reduce((total, count) => total + count, 0),
              0,
            );
          const connectionIds = new Set(accounts.map(account => account.source?.connectionId).filter(Boolean));
          if (accounts.length <= MAX_ACCOUNTS && records <= MAX_HISTORY) {
            for (const connectionId of connectionIds) {
              const details = store.sources.details(connectionId);
              records += Object.values(details ?? {}).reduce(
                (total, value) => total + (Array.isArray(value) ? value.length : 0),
                0,
              );
              if (records > MAX_HISTORY) break;
            }
          }
          evidenceWithinBudget = accounts.length <= MAX_ACCOUNTS && records <= MAX_HISTORY;
        }
        if (!evidenceWithinBudget) throw Object.assign(Error(), { healthLimit: true });
      };
      check('coverage', () => {
        evidenceReady();
        const counted = new Set(accounts.map(account => account.id));
        const report = analytics.reconciliation();
        report.accounts = report.accounts.filter(account => counted.has(account.id));
        for (const status of ['difference', 'unknown']) {
          const flagged = report.accounts.filter(account => account.checks.some(row => row.status === status));
          if (flagged.length) {
            add(
              'coverage',
              status,
              status === 'difference' ? 'attention' : 'info',
              status === 'difference' ? 'Saved records don’t agree' : 'Some values can’t be checked',
              `${flagged.length} accounts ${status === 'difference' ? 'have saved records that don’t agree with each other' : 'are missing a saved value, holdings or cash movements to check against'}.`,
              flagged,
            );
          }
        }
        const partial = report.accounts.filter(account => account.coverage && account.coverage.status !== 'complete');
        if (partial.length) {
          add(
            'coverage',
            'partial',
            'info',
            'Some transactions may be missing',
            `${partial.length} accounts from sources have only some of their booked transactions, or none.`,
            partial,
          );
        }
      });
      check('lots', () => {
        evidenceReady();
        const investments = accounts.filter(account => ['Investments', 'Crypto'].includes(account.kind));
        const unknown = investments.filter(account => {
          const result = lots.get({ accountId: account.id });
          return !result.holdings.length || result.holdings.some(row => row.status === 'unknown');
        });
        if (unknown.length) {
          add(
            'lots',
            'unknown',
            'info',
            'Lot history is unknown',
            `${unknown.length} investment accounts have missing or unsupported saved trades. This is not a tax or completeness audit.`,
            unknown,
          );
        }
      });
      return {
        generatedOn: today,
        issues,
        checks: AREAS.map(area => checks.find(row => row.area === area)),
        summary: {
          attention: issues.filter(row => row.severity === 'attention').length,
          info: issues.filter(row => row.severity === 'info').length,
        },
      };
    },
  };
}
