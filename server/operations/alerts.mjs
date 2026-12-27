// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Local alert settings and expiring responses; rules only read already-saved financial data.
import { countedOn } from '../../shared/accounts/accountstatus.mjs';
import { ALERT_DEFAULTS, currentAlerts } from '../../shared/app/alerts.mjs';
import { waitsForRetry } from '../../shared/app/sourcehealth.mjs';
import { dateValid, ownedTransactions } from '../../shared/core/domain.mjs';
import { ADMIN_ID } from '../../shared/core/ownership.mjs';
import { addDays, daysBetween, localDate } from '../../shared/core/period.mjs';
import { assetClassOf } from '../../shared/investments/assets.mjs';
import { asViewer } from '../access/viewer.mjs';
import { upcomingBills } from '../cashflow/recurring.mjs';
import { fail } from '../lib/errors.mjs';
import { isObject, isRecords, kept, orNone } from '../lib/kept.mjs';
import { heldListing } from '../markets/markets.mjs';

export const ALERTS_KEY = kept(
  'alerts-v1',
  'alerts',
  v => isObject(v) && orNone(v.responses, isRecords) && orNone(v.enabled, isObject),
);
const object = value => value && typeof value === 'object' && !Array.isArray(value);

/** What a person holds, as markets.held takes it: broker symbol, exchange, currency and whether it's crypto. */
export function heldItems(store, analytics, today) {
  const found = new Map();
  const { accounts: all } = store.accounts();
  for (const account of countedOn(all, today).filter(account => (account.share ?? 100) > 0)) {
    for (const position of analytics.fundingHistory(account)?.positions ?? []) {
      if (!position.symbol || !(Number(position.quantity) > 0)) continue;
      const item = {
        symbol: position.symbol,
        name: position.name || position.symbol,
        exchange: position.exchange ?? null,
        currency: position.currency ?? account.currency ?? null,
        crypto: account.kind === 'Crypto' || assetClassOf(position.assetClass, position) === 'Crypto',
      };
      const { key } = heldListing(item);
      if (!found.has(key)) found.set(key, item);
    }
  }
  return [...found.values()];
}

/** The listings a person holds (once found by markets.held) or watches, each once, with their own name for it. */
export function followedListings(store, analytics, today) {
  const found = new Map();
  for (const item of heldItems(store, analytics, today)) {
    const listing = store.cache.get(heldListing(item).key)?.symbol;
    if (typeof listing === 'string' && listing && !found.has(listing)) {
      found.set(listing, { symbol: listing, name: item.name });
    }
  }
  const watched = store.cache.get('watchlist-v1')?.items;
  for (const item of Array.isArray(watched) ? watched : []) {
    if (typeof item?.symbol === 'string' && !found.has(item.symbol)) {
      found.set(item.symbol, { symbol: item.symbol, name: item.name || item.symbol });
    }
  }
  return [...found.values()];
}

/** Listings per call of the listing lookup (markets.held takes no more at once). */
const LOOKUP_BATCH = 40;
/**
 * Find every holding's listing in lookup-sized turns (a symbol on two exchanges goes in separate turns). `live` is
 * asked before each turn: a workspace replaced meanwhile ends it.
 */
export async function resolveHeld(held, items, live = () => true) {
  const batches = [];
  for (const item of items) {
    const symbol = String(item.symbol).trim().toUpperCase();
    let batch = batches.find(candidate => candidate.items.length < LOOKUP_BATCH && !candidate.symbols.has(symbol));
    if (!batch) batches.push((batch = { items: [], symbols: new Set() }));
    batch.items.push(item);
    batch.symbols.add(symbol);
  }
  for (const batch of batches) {
    if (!live()) return;
    await held({ items: batch.items });
  }
}

/** Whether an alert kind is worth reading for in the background: on in the app, or on for notifications. */
export const alertWanted = (kind, alertSettings, notificationSettings) =>
  alertSettings?.enabled?.[kind] === true ||
  (notificationSettings?.enabled === true && notificationSettings?.kinds?.[kind] === true);
export const newsWanted = (alertSettings, notificationSettings) =>
  alertWanted('news', alertSettings, notificationSettings);

/** The household as its admin sees it: every account at the household's share. */
const HOUSEHOLD = { id: ADMIN_ID, role: 'admin', mode: 'household' };
/** Alerts read as on the household's cards, for the server's own scheduled checks, which have no viewer. */
export const householdAlerts = alerts => ({
  ...alerts,
  list: options => asViewer(HOUSEHOLD, () => alerts.list(options)),
});

export function alertInputs(
  store,
  { budgets, recurring, limits, analytics, sources, nextSync = () => null, tones = () => [], signals = () => [] },
) {
  return ({ today, enabled, billDays }) => {
    const rates = store.cache.get('fx-latest')?.rates ?? null;
    const currency = store.cache.get('budgets')?.currency ?? 'EUR';
    // Hidden and archived accounts raise no alerts; lookups still know every account.
    const { accounts: all } = store.accounts();
    const accounts = countedOn(all, today);
    /** What is kept for the listings held or watched, under the names they are followed by. */
    const ofFollowed = list => {
      const kept = new Map(list.map(entry => [entry.symbol, entry]));
      return followedListings(store, analytics, today).flatMap(listing =>
        kept.has(listing.symbol) ? [{ ...kept.get(listing.symbol), name: listing.name }] : [],
      );
    };
    // The budget reads the month's rows as its card does; bills look at what happened up to today.
    const rows = store.transactions.all();
    const transactions = ownedTransactions(
      rows.filter(row => row.date <= today),
      all,
    );
    const payments = enabled.bill
      ? recurring
          .current({ transactions, accounts: all, currency, rates, today })
          .items.filter(item => item.confirmed || item.manual)
      : [];
    return {
      budgets:
        // A rate missing for a row leaves its budget's state unknown, never quietly within the limit.
        enabled.budget ? budgets.status({ month: today.slice(0, 7), currency, rates, transactions: rows }) : null,
      // One that is read again by itself is left alone until its values are a week old.
      sources: enabled.source
        ? store.sources
            .list()
            .filter(
              c =>
                !waitsForRetry({ ...c, nextSyncAt: nextSync(c) }) ||
                daysBetween(c.lastAppliedAt.slice(0, 10), today) > 7,
            )
        : [],
      bills: upcomingBills(payments, today, billDays).items.map(bill => ({ ...bill, confirmed: true })),
      limits: enabled.contribution ? limits.list({ rates, now: today }).limits : [],
      // The kept tone of the week's headlines, for listings held or watched (read in the background, never here).
      tones: enabled.news ? ofFollowed(tones()) : [],
      // The kept signals of listings held or watched (worked out in the background, never here).
      signals: enabled.signal ? ofFollowed(signals()) : [],
      holdings: enabled.price
        ? accounts
            .filter(account => (account.share ?? 100) > 0)
            .flatMap(account =>
              (analytics.fundingHistory(account)?.positions ?? [])
                .filter(position => position.symbol && Number(position.quantity) > 0)
                .map(position => ({
                  ...position,
                  currency: position.currency ?? account.currency,
                  prices:
                    sources?.dailyPrices?.(
                      position.symbol,
                      position.currency ?? account.currency,
                      addDays(today, -7),
                      today,
                      account.id,
                    ) ?? [],
                })),
            )
        : [],
    };
  };
}

export function validateAlertSettings(value) {
  if (!object(value) || Object.keys(value).some(key => !['enabled', 'billDays', 'responses'].includes(key))) {
    throw fail('Invalid alert settings.');
  }
  if (
    !object(value.enabled) ||
    Object.entries(value.enabled).some(([kind, on]) => !Object.hasOwn(ALERT_DEFAULTS, kind) || typeof on !== 'boolean')
  ) {
    throw fail('Choose which alerts are enabled.');
  }
  if (!Number.isInteger(value.billDays) || value.billDays < 1 || value.billDays > 30) {
    throw fail('Choose a bill reminder window from 1 to 30 days.');
  }
  if (!Array.isArray(value.responses) || value.responses.length > 1000) throw fail('Invalid alert responses.');
  const ids = new Set();
  for (const response of value.responses) {
    if (
      !object(response) ||
      Object.keys(response).some(key => !['id', 'expiresOn', 'until'].includes(key)) ||
      typeof response.id !== 'string' ||
      !response.id ||
      response.id.length > 1000 ||
      ids.has(response.id) ||
      !dateValid(response.expiresOn) ||
      (response.until !== undefined && (!dateValid(response.until) || response.until > addDays(response.expiresOn, 1)))
    ) {
      throw fail('Invalid alert response.');
    }
    ids.add(response.id);
  }
}

export function createAlerts(store, { inputs = () => ({}), today = () => localDate() } = {}) {
  const saved = () => {
    const value = store.cache.get(ALERTS_KEY);
    return { billDays: 7, responses: [], ...value, enabled: { ...ALERT_DEFAULTS, ...value?.enabled } };
  };
  function state() {
    const value = saved();
    const responses = value.responses.filter(
      response => response.expiresOn >= today() && (!response.until || response.until > today()),
    );
    if (responses.length !== value.responses.length) store.cache.put(ALERTS_KEY, { ...value, responses });
    return { ...value, responses };
  }
  function list({ enabled = {} } = {}) {
    const settings = state();
    const rules = { ...settings, enabled: { ...settings.enabled, ...enabled } };
    const items = currentAlerts({ ...inputs({ today: today(), ...rules }), today: today(), ...rules });
    const hidden = new Set(settings.responses.map(response => response.id));
    return {
      items: items.filter(item => !hidden.has(item.id)),
      settings: { enabled: settings.enabled, billDays: settings.billDays },
    };
  }
  return {
    list,
    settings: () => list().settings,
    save(input) {
      if (!object(input) || Object.keys(input).some(key => !['enabled', 'billDays'].includes(key))) {
        throw fail('Invalid alert settings.');
      }
      const previous = state();
      const next = { ...previous, ...input, enabled: { ...previous.enabled, ...input.enabled } };
      if (input.enabled !== undefined && !object(input.enabled)) throw fail('Choose which alerts are enabled.');
      validateAlertSettings(next);
      store.cache.put(ALERTS_KEY, next);
      return { enabled: next.enabled, billDays: next.billDays };
    },
    respond(input) {
      if (
        !object(input) ||
        Object.keys(input).some(key => !['id', 'mode', 'days'].includes(key)) ||
        typeof input.id !== 'string' ||
        !['dismiss', 'snooze'].includes(input.mode)
      ) {
        throw fail('Choose an alert and a response.');
      }
      if (
        (input.mode === 'snooze' && (!Number.isInteger(input.days) || input.days < 1 || input.days > 30)) ||
        (input.mode === 'dismiss' && input.days !== undefined)
      ) {
        throw fail('Snooze for 1 to 30 days.');
      }
      const alert = list().items.find(item => item.id === input.id);
      if (!alert) throw fail('This alert is no longer current.');
      const settings = state();
      const response = { id: alert.id, expiresOn: alert.expiresOn };
      if (input.mode === 'snooze') {
        response.until = [addDays(today(), input.days), addDays(alert.expiresOn, 1)].sort()[0];
      }
      const next = { ...settings, responses: [...settings.responses.filter(item => item.id !== alert.id), response] };
      validateAlertSettings(next);
      store.cache.put(ALERTS_KEY, next);
      return { saved: true };
    },
  };
}
