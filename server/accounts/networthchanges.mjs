// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What moved net worth between two days, from saved records: booked cash and debt movements by account, whether a
// synced bank's ledger is proven complete for the span, and money put into investments (shared/accounts/networthbridge.mjs).
import { counts } from '../../shared/accounts/accountstatus.mjs';
import { scaleChange } from '../../shared/accounts/combined.mjs';
import { bridgePart, movementCauses } from '../../shared/accounts/networthbridge.mjs';
import { reportMinor } from '../../shared/core/currency.mjs';
import { currencies, dateValid, ownedTransactions, toAmount } from '../../shared/core/domain.mjs';
import { addDays } from '../../shared/core/period.mjs';
import { fail } from '../lib/errors.mjs';
import { coveredLedger } from '../storage/evidence.mjs';
import { hash } from '../storage/history.mjs';

/**
 * @param {ReturnType<import('../storage/store.mjs').createStore>} store
 * @param {ReturnType<import('../investments/analytics.mjs').createAnalytics>} analytics
 */
export function createNetWorthChanges(store, analytics) {
  return {
    /**
     * Movements after `from` through `to` (the chart's two days), in `currency`: each past amount at its day's rate,
     * today's where none is known.
     */
    changes({ from, to, currency = 'EUR', rates = null, ratesOn = null }) {
      if (!dateValid(from) || !dateValid(to) || from > to) throw fail('Choose two days, the first one earlier.');
      if (!Object.hasOwn(currencies, currency)) throw fail('Choose a supported currency.');
      const places = currencies[currency];
      const after = addDays(from, 1);
      const all = store.accounts().accounts;
      const accounts = all.filter(a => counts(a, from) || counts(a, to));
      const shown = new Set(accounts.map(a => a.id));
      // Money paid back counts at its purchase's share, also when the purchase is from before these days.
      const rows = ownedTransactions(store.transactions.inRange({ from: after, to }), all, id =>
        store.transactions.get(id),
      ).filter(t => shown.has(t.accountId) && t.date >= after && t.date <= to);
      const convert = (amount, account, date) => {
        try {
          return reportMinor(String(amount), account, {
            currency,
            rates: ratesOn ? { ...(rates ?? {}), ...(ratesOn(date) ?? {}) } : rates,
          });
        } catch {
          return null;
        }
      };
      const moved = movementCauses(rows, accounts, (t, account) => convert(t.amount, account, t.date));
      const text = value => toAmount(value, places);
      const result = {};
      for (const [id, entry] of Object.entries(moved)) {
        result[id] = {
          causes: Object.fromEntries(Object.entries(entry.causes).map(([key, value]) => [key, text(value)])),
          ...(entry.unconverted ? { unconverted: entry.unconverted } : {}),
          ...(entry.undirected ? { undirected: entry.undirected } : {}),
        };
      }
      // A synced bank's movements count as complete only where its ledger is proven so for the whole span.
      for (const a of accounts.filter(a => a.kind === 'Cash' && a.source?.connectionId && after <= to)) {
        if (a.source.connectionId.startsWith('demo:')) continue;
        const archiveId = hash([a.source.providerId, a.source.externalAccountId]);
        if (!store.history.get(archiveId)) continue;
        const composed = store.history.compose(archiveId);
        if (coveredLedger(composed.ledger, composed.transactionCoverage, after, to, a.currency)) continue;
        const proven = composed.transactionCoverage.filter(c => c.status === 'complete' && c.to >= to);
        result[a.id] = {
          causes: {},
          ...result[a.id],
          complete: false,
          from: proven.map(c => c.from).sort()[0] ?? null,
        };
      }
      Object.assign(result, contributions());
      return { from, to, currency, accounts: result };

      // Money put into each synced investment account over the span, at your share: known only when all its deposits
      // and withdrawals are saved and converted, the rule "What moved your investments" uses. Accounts kept by hand
      // have no such record and get no entry.
      function contributions() {
        const investing = new Map(
          accounts.filter(a => bridgePart(a.kind) === 'investments' && a.status !== 'hidden').map(a => [a.id, a]),
        );
        if (!investing.size || after > to) return {};
        const entries = {};
        for (const [id, details] of Object.entries(
          analytics.insights({ from: after, to, currency, ratesOn }).accounts,
        )) {
          const account = investing.get(id);
          if (!account) continue;
          const change = scaleChange(account, details.change);
          // Each deposit at its own day's rate: a rate that moved after it is not money put in.
          const put = change.netDepositsIn;
          const value = put?.amount == null ? null : convert(put.amount, { currency: put.currency }, to);
          const covered = change.coverage?.from ?? null;
          entries[id] =
            value === null || !change.cashMovementsComplete || change.unknownFlows > 0
              ? { causes: {}, complete: false, from: covered && covered > after ? covered : null }
              : { causes: { contributions: text(value) } };
        }
        return entries;
      }
    },
  };
}
