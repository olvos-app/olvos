// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Sources filled from files or by hand: one account each, its holdings and value rebuilt from the saved history.
import { randomUUID } from 'node:crypto';

import { currencies, validateWorkspace } from '../../shared/core/domain.mjs';
import { asServer, currentViewer } from '../access/viewer.mjs';
import { fail } from '../lib/errors.mjs';
import { createTurns } from '../lib/turns.mjs';
import { treasuryCusip } from '../markets/treasuries.mjs';
import { createManualHoldings } from './manualholdings.mjs';
import { MAX_SOURCES, requireName } from './sourcecore.mjs';

/**
 * What a value rebuilt from history rests on, dated by the evidence itself: the oldest market price (`quotedAt`), the
 * oldest price typed by hand (`typedAt`) and, for holdings with no price at all, the oldest buy they stand in at
 * (`costSince`). Each is null when nothing of that kind is used.
 */
export function evidenceDates(positions, quotes) {
  const oldest = list => list.filter(Boolean).sort()[0] ?? null;
  const priced = positions.filter(p => p.priceDate && !p.valueUnknown);
  return {
    quotedAt: oldest(priced.filter(p => !quotes[p.symbol]?.manual).map(p => p.priceDate.slice(0, 10))),
    typedAt: oldest(priced.filter(p => quotes[p.symbol]?.manual).map(p => p.priceDate.slice(0, 10))),
    costSince: oldest(positions.filter(p => p.valueUnknown).map(p => p.openedAt?.slice(0, 10))),
  };
}

/** Connecting, rebuilding and repricing them, with the holdings and price links kept by hand. */
export function createFileSources(core) {
  const {
    store,
    connectors,
    now,
    fx,
    prices,
    priceHistory,
    treasuries,
    feedOptions,
    view,
    busy,
    timestamp,
    get,
    connectorFor,
    locked,
    run,
    whose,
    markMaturities,
  } = core;
  const inTurn = createTurns();
  /** File-only sources: one account in the chosen currency, filled by importing statements. */
  async function connectFile(connector, input) {
    if (!connector.fromHistory) throw fail('This source is file-only. Import a file instead.');
    requireName(input.label);
    const currency = input.currency || 'USD';
    if (!Object.hasOwn(currencies, currency)) throw fail('Choose a currency.');
    if (store.accounts().demo) {
      throw fail(
        'Start an empty workspace before importing real financial data. Export any changes you want to keep first.',
      );
    }
    if (asServer(() => store.sources.list()).length >= MAX_SOURCES) {
      throw fail('Source limit reached. Reconnect an existing source.');
    }
    // There is no manual rate here: a currency without a daily rate can't start a source yet.
    const rate = await fx.toEUR(currency).catch(error => {
      if (!error.noRate) throw error;
      throw fail(
        error.never
          ? `There is no daily exchange rate for ${currency}, so this can't be kept in it. Choose another currency.`
          : `No daily exchange rate for ${currency} yet, so this can't be kept in it. Try again later.`,
      );
    });
    const id = randomUUID();
    const label = input.label.trim();
    // Each file-only source gets its own history, so two Revolut accounts never mix.
    const externalId = `${id}:${currency}`;
    return store.transaction(() => {
      const archiveId = store.history.ensure(
        connector.manifest.id,
        externalId,
        label,
        currentViewer()?.role === 'member' ? currentViewer().id : undefined,
      );
      const w = store.accounts();
      const account = {
        id: randomUUID(),
        name: label,
        institution: connector.manifest.name,
        kind: 'Investments',
        currency,
        amount: (0).toFixed(currencies[currency]),
        asOf: timestamp().slice(0, 10),
        fx: rate.fx,
        fxDate: rate.fxDate,
        ...(rate.fxProvider ? { fxProvider: rate.fxProvider } : {}),
        // atCost: valued from statements (cost plus cash), so screens don't show gains as zero.
        source: {
          providerId: connector.manifest.id,
          connectionId: id,
          externalAccountId: externalId,
          asOf: timestamp(),
          atCost: true,
        },
      };
      const next = { ...w, accounts: [...w.accounts, account] };
      validateWorkspace({ ...next, transactions: [] });
      const workspace = store.saveAccounts(next);
      const connection = {
        id,
        providerId: connector.manifest.id,
        adapterVersion: connector.manifest.version,
        label,
        environment: 'real',
        status: 'ready',
        fileOnly: true,
        createdAt: timestamp(),
        lastError: null,
        retryAfter: null,
        identityVerified: true,
        consentExpiresAt: null,
        pendingAuth: null,
        archiveId,
        externalAccountIds: [externalId],
        accountMappings: { [externalId]: account.id },
        // A pension pot named by hand: holdings go into it by choice, never into it by default.
        ...(input.pot === true ? { pot: true } : {}),
        // A member's file-only source (or hand-added holdings) is theirs, like the account it fills.
        ...(currentViewer()?.role === 'member' ? { person: currentViewer().id } : {}),
      };
      store.sources.put(connection, {});
      return { ...view(connection), next: 'import', archiveId, workspace };
    });
  }

  /**
   * After a statement import (or with new prices): rebuild positions, trades and the account value of
   * file-only sources. Holdings are valued at market when `prices` knows them, otherwise at cost. One rebuild of a
   * history at a time: each waits for prices, and one begun earlier must not save its older value last.
   */
  const rebuild = (archiveId, options) => inTurn(archiveId, () => rebuildNow(archiveId, options));

  async function rebuildNow(archiveId, { reason = 'import' } = {}) {
    const generation = store.generation();
    const linked = store.sources.list().filter(c => c.fileOnly && c.archiveId === archiveId);
    for (const connection of linked) {
      const connector = connectorFor(connection);
      const accountId = Object.values(connection.accountMappings || {})[0];
      const current = store.accounts().accounts.find(a => a.id === accountId);
      if (!current) continue;
      const rate = await fx.toEUR(current.currency).catch(() => ({ fx: current.fx, fxDate: current.fxDate }));
      const history = store.history.compose(archiveId);
      const options = { currency: current.currency, now: now() };
      const feedSymbols = new Set(
        priceFeeds
          .list()
          .filter(feed => feed.currency === current.currency)
          .map(feed => feed.symbol),
      );
      // A fund priced by hand or by a price link in an account kept by hand has its own prices: its code, typed by the
      // person, is never sent to a price service for a history.
      const ownPrices = new Set(
        connector.manifest.id === 'manual'
          ? [...feedSymbols, ...history.activities.filter(a => a.unitPrice && a.symbol).map(a => a.symbol)]
          : [],
      );
      // One followed before its first own price (bought, then priced by hand) stops being followed unless the price
      // service knew it: then it is a public listing, its history market data, and nothing of the person's.
      for (const symbol of ownPrices) {
        if (
          store.prices.get(symbol, current.currency) &&
          store.prices.get(symbol, current.currency).status !== 'ready'
        ) {
          store.prices.forget(symbol, current.currency);
        }
      }
      // Daily prices for everything ever held, from its first trade: for value history and returns.
      // Not for US Treasuries: the quote service doesn't know them, and their CUSIP has no business going there.
      for (const a of history.activities) {
        if (a.symbol && !treasuryCusip(a.symbol) && !ownPrices.has(a.symbol)) {
          priceHistory?.track(a.symbol, current.currency, a.date.slice(0, 10));
        }
      }
      const held = connector.fromHistory(history, options).details.positions;
      // US Treasuries (by CUSIP or ISIN) aren't asked of the quote service: they're priced from the yield curve below.
      const symbols = held.map(p => p.symbol).filter(symbol => !treasuryCusip(symbol));
      const marketSymbols =
        connector.manifest.id === 'manual' ? symbols.filter(symbol => !feedSymbols.has(symbol)) : symbols;
      const quotes =
        prices && marketSymbols.length ? await prices.quotes(marketSymbols, current.currency).catch(() => ({})) : {};
      // Hand-entered unit prices value what no price service knows (pension and insurance funds): the latest one counts.
      if (connector.manifest.id === 'manual') {
        for (const a of history.activities) {
          if (a.unitPrice && a.symbol && !quotes[a.symbol]) {
            // A price fetched from a price link the person added is fetched, like a market price, not typed.
            const typed = !String(a.externalId ?? '').startsWith('manual-feed:');
            quotes[a.symbol] = { price: a.unitPrice, currency: a.currency, date: a.date.slice(0, 10), manual: typed };
          }
        }
      }
      // US Treasuries with no price of the person's own: an estimate from the yield curve, tied to this rebuild's
      // generation so nothing is asked once the workspace is erased or restored meanwhile.
      const unpricedHeld = held.filter(
        p => !quotes[p.symbol] && !(connector.manifest.id === 'manual' && feedSymbols.has(p.symbol)),
      );
      const estimated = treasuries
        ? await treasuries.quotes(unpricedHeld, current.currency, { generation }).catch(() => ({}))
        : {};
      Object.assign(quotes, estimated);
      // Restored or erased while waiting for quotes: writing now would bring old data back.
      if (generation !== store.generation()) return { workspace: store.accounts() };
      const { details, value, unpriced, pricedAt } = connector.fromHistory(history, { ...options, prices: quotes });
      await markMaturities(details.positions, generation);
      if (generation !== store.generation()) return { workspace: store.accounts() };
      const estimates = details.positions.filter(p => estimated[p.symbol] && quotes[p.symbol] === estimated[p.symbol]);
      for (const p of estimates) p.priceEstimated = true;
      if (estimates.length) {
        details.warnings = [
          ...(details.warnings ?? []),
          `${estimates.map(p => p.name || p.symbol).join(', ')}: priced from the official US Treasury yield curve, an estimate rather than a market price.`,
        ];
      }
      const dated = evidenceDates(details.positions, quotes);
      store.transaction(() => {
        const w = store.accounts();
        const asOf = timestamp();
        // asOf is when this value was worked out; what it rests on is dated apart (see evidenceDates).
        const source = { ...current.source, asOf, atCost: unpriced > 0, pricedAt, ...dated };
        for (const key of ['pricedAt', 'quotedAt', 'typedAt', 'costSince']) if (!source[key]) delete source[key];
        const account = {
          ...w.accounts.find(a => a.id === accountId),
          amount: value,
          asOf: asOf.slice(0, 10),
          fx: rate.fx,
          fxDate: rate.fxDate,
          // atCost: some holdings have no price (valued at what was paid); pricedAt: date of the oldest price used.
          source,
        };
        const next = { ...w, accounts: w.accounts.map(a => (a.id === accountId ? account : a)) };
        validateWorkspace({ ...next, transactions: [] });
        store.saveAccounts(next);
        store.sources.putDetails(connection.id, details);
        const valuation = {
          id: JSON.stringify([connection.providerId, current.source.externalAccountId, asOf]),
          connectionId: connection.id,
          accountId,
          amount: value,
          currency: current.currency,
          asOf,
          importedAt: asOf,
        };
        store.sources.putValuation(valuation);
        store.history.put(archiveId, 'valuation', valuation, { type: 'statement' });
        if (reason === 'import') {
          store.sources.put({ ...get(connection.id), status: 'ready', lastAppliedAt: asOf, lastError: null });
          run(connection.id, 'import', 'success', asOf, 'Rebuilt holdings from imported statements.');
        } else {
          run(
            connection.id,
            'prices',
            'success',
            asOf,
            unpriced
              ? `Prices updated; ${unpriced} holding${unpriced === 1 ? '' : 's'} still at cost.`
              : 'Prices updated.',
          );
        }
      });
    }
    // In the background: an import never waits for price history.
    if (reason === 'import') void priceHistory?.sync().catch(() => {});
    return { workspace: store.accounts() };
  }

  /** Revalue file-only sources whose prices are older than `maxAgeMs` (called by the scheduler). */
  async function reprice({ maxAgeMs = 12 * 3_600_000, force = false, onError = () => {} } = {}) {
    if (!prices || (!force && !prices.enabled())) return []; // force: prices were just turned off, back to cost
    const done = [];
    for (const connection of store.sources.list().filter(c => c.fileOnly && c.archiveId)) {
      if (busy.has(connection.id)) continue; // read again on the next run
      const account = store.accounts().accounts.find(a => a.id === Object.values(connection.accountMappings || {})[0]);
      if (!account || now().getTime() - Date.parse(account.source?.asOf || 0) < maxAgeMs) continue;
      if (!store.sources.details(connection.id)?.positions?.length) continue; // nothing held: nothing to price
      try {
        await locked(connection.id, () => rebuild(connection.archiveId, { reason: 'prices' }));
        done.push(connection.id);
      } catch (error) {
        onError(connection, error); // the other sources still get today's prices
      }
    }
    return done;
  }

  const { holdings, priceFeeds, rebuildManualPrices } = createManualHoldings(store, {
    connectors,
    now,
    prices,
    feedOptions,
    get,
    connectFile,
    rebuild,
    whose,
  });
  rebuildManualPrices();

  return { connectFile, rebuild, reprice, holdings, priceFeeds, rebuildManualPrices };
}
