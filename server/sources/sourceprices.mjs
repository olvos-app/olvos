// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Daily prices of what is held or was sold: the price service's, or the ones typed by hand in the account that holds it.
import { currencies, dateValid } from '../../shared/core/domain.mjs';
import { addDays, DAY } from '../../shared/core/period.mjs';
import { currentViewer } from '../access/viewer.mjs';
import { typedCloses } from '../connectors/manual/index.mjs';
import { fail } from '../lib/errors.mjs';

/** Reading them, and asking for the history that is missing. */
export function createSourcePrices(core) {
  const { store, prices, priceHistory, timestamp } = core;
  /**
   * A fund's unit prices typed by hand in the account that holds it (an account the viewer sees), or null when the
   * account isn't kept by hand or has none for it: those are its only prices, read from its own records.
   */
  const typedFor = (accountId, symbol, currency) => {
    if (!accountId) return null;
    const account = store.accounts().accounts.find(a => a.id === accountId);
    if (account?.source?.providerId !== 'manual') return null;
    const connection = store.sources.get(account.source.connectionId);
    if (!connection?.archiveId) return null;
    const rows = typedCloses(store.history.compose(connection.archiveId).activities, symbol, currency);
    return rows.length ? rows : null;
  };
  /** Whether a symbol's daily prices are the ones a person entered (no price service is asked for those). */
  const byHand = ({ accountId, symbol, currency }) => typedFor(accountId, symbol, currency) !== null;

  // Prices are kept once for the household, so an answer that is there at once would tell a member what others hold or
  // held: the first time they ask for one, they wait as long as it takes to fetch it.
  const asked = new Map();
  const firstAsked = (symbol, currency) => {
    const viewer = currentViewer();
    if (viewer?.role !== 'member') return false;
    const key = JSON.stringify([viewer.id, symbol.trim().toUpperCase(), currency]);
    if (!asked.has(key)) {
      const theirs = JSON.stringify([viewer.id]).slice(0, -1);
      if ([...asked.keys()].filter(k => k.startsWith(theirs)).length >= 100) {
        throw fail('That’s the most things to compare with for now. Try again tomorrow.', 429);
      }
      asked.set(key, Date.now());
      setTimeout(() => asked.delete(key), DAY).unref();
    }
    return Date.now() - asked.get(key) < 3000;
  };

  return {
    /** Daily closes; for a fund priced by hand in `accountId`, that account's own typed prices. */
    dailyPrices: (symbol, currency, from, to, accountId = null) =>
      typedFor(accountId, symbol, currency)?.filter(r => r.date >= from && r.date <= to) ??
      priceHistory?.prices(symbol, currency, from, to) ??
      [],
    /** Asks for every sale's history before any fetch, so one listing's fetch reaches back to its earliest sale. */
    trackSales(sales, reach) {
      if (!priceHistory || !prices?.enabled()) return;
      for (const sale of sales) {
        if (Object.hasOwn(currencies, sale.currency) && !byHand(sale)) {
          priceHistory.track(sale.symbol, sale.currency, reach(sale));
        }
      }
    },
    /**
     * Daily closes after a sale, fetched in the background on first use, so the first answer may be 'waiting'. Only
     * the symbol is sent, as for holdings.
     */
    pricesAfterSale({ accountId = null, symbol, currency }, from, to) {
      if (!priceHistory || !prices?.enabled() || !Object.hasOwn(currencies, currency)) {
        return { status: 'missing', rows: [] };
      }
      // Prices entered by hand are all there is for that holding: read from its own account, nothing to fetch.
      const typed = typedFor(accountId, symbol, currency);
      if (typed) {
        const rows = typed.filter(r => r.date >= from && r.date <= to);
        return { status: rows.length ? 'ready' : 'missing', rows };
      }
      priceHistory.track(symbol, currency, from);
      // Not fetched back to this sale yet: started now rather than at the next pass, and reported as awaited.
      if (priceHistory.pending(symbol, currency)) {
        void priceHistory.sync().catch(() => {});
        return { status: 'waiting', rows: [] };
      }
      const rows = priceHistory.prices(symbol, currency, from, to);
      return {
        status: priceHistory.status(symbol, currency) === 'missing' || !rows.length ? 'missing' : 'ready',
        rows,
      };
    },
    /** The last close on or before a date, when a holding has daily prices; a typed price holds until the next. */
    closeOn(symbol, currency, date, accountId = null) {
      const typed = typedFor(accountId, symbol, currency);
      if (typed) return typed.filter(r => r.date <= date).at(-1)?.close ?? null;
      const week = addDays(date, -7);
      const rows = priceHistory?.prices(symbol, currency, week, date);
      return rows?.at?.(-1)?.close ?? null;
    },
    /**
     * Daily prices of a benchmark, fetched in the background on first use. `whole`: 'loading' until history reaches
     * back to `from`, rather than 'ready' with the days already kept.
     */
    benchmark({ symbol, from, to, currency = 'USD', whole = false }) {
      if (!priceHistory || !prices?.enabled()) return { status: 'off', rows: [] };
      if (typeof symbol !== 'string' || !symbol.trim() || symbol.length > 20) {
        throw fail('Choose something to compare with.');
      }
      if (!Object.hasOwn(currencies, currency)) throw fail('Choose the currency it trades in.');
      if (!dateValid(from) || !dateValid(to)) throw fail('Choose the dates to compare.');
      const waits = firstAsked(symbol, currency);
      // Five years at once, so changing the period doesn't mean fetching again.
      const year = Number(timestamp().slice(0, 4));
      const start = [from, `${year - 5}-01-01`].sort()[0];
      priceHistory.track(symbol, currency, start);
      const rows = priceHistory.prices(symbol, currency, from, to);
      const status = priceHistory.status(symbol, currency);
      if (status === 'missing' && !waits) return { status, rows: [] };
      if (!waits && rows.length >= 2 && !(whole && priceHistory.pending(symbol, currency))) {
        return { status: 'ready', rows };
      }
      void priceHistory.sync().catch(() => {});
      return { status: 'loading', rows: [] };
    },
  };
}
