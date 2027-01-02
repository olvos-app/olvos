// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Holdings added by hand: entries, prices typed in or read from a price feed, and the sources they live in (one "Added
// by hand" per currency, and pension pots the person names). The source engine (server/sources/sources.mjs) rebuilds the
// accounts from them.
import { createHash, randomUUID } from 'node:crypto';

import { currencies, dateValid, minor, toAmount } from '../../shared/core/domain.mjs';
import { localDate } from '../../shared/core/period.mjs';
import { asServer, currentViewer } from '../access/viewer.mjs';
import { holdingEntry, unitPriceEntry } from '../connectors/manual/index.mjs';
import { fail } from '../lib/errors.mjs';
import { createTurns } from '../lib/turns.mjs';
import { SYMBOL } from '../markets/marketformats.mjs';
import { createPriceFeeds, validateFeed } from '../markets/pricefeeds.mjs';
import { switchedOn } from '../markets/prices.mjs';
import { recordIdentity } from '../storage/history.mjs';

/** Who can pay into a pension by hand: you, or your employer. */
const CONTRIBUTORS = ['you', 'employer'];
const TINY = 1e-9; // what adding fractions of a unit can be off by

/** @param {object} deps what it needs from the source engine: connecting a file source and rebuilding one */
export function createManualHoldings(
  store,
  { connectors, now, prices, feedOptions, get, connectFile, rebuild, whose },
) {
  // Holdings added by hand: one "Added by hand" source per currency, so every price is in its account's currency.
  // Only sources whose account still exists: one whose account was removed is left alone, and a new one is made.
  const manualSources = () => {
    const accounts = new Set(store.accounts().accounts.map(a => a.id));
    return store.sources
      .list()
      .filter(
        c =>
          c.providerId === 'manual' &&
          c.archiveId &&
          Object.values(c.accountMappings || {}).some(id => accounts.has(id)),
      );
  };
  const today = () => localDate(now());
  const ownManualSources = () => manualSources().filter(c => whose(c) === (currentViewer()?.id ?? 'admin'));
  const accountOf = connection => Object.values(connection.accountMappings || {})[0];
  /** The viewer's named pension pots: each its own account, in one currency. */
  const namedPots = () =>
    ownManualSources()
      .filter(c => c.pot)
      .map(c => ({ id: c.id, name: c.label, currency: manualCurrency(c), accountId: accountOf(c) }));
  const manualCurrency = connection =>
    String(Object.keys(connection.accountMappings || {})[0] || '')
      .split(':')
      .at(-1);
  /** Names exactly the records a move carries: what was previewed is what moves. */
  const revisionOf = (records, context) =>
    createHash('sha256')
      .update(
        JSON.stringify([
          context,
          records
            .map(r => [
              r.externalId,
              r.kind,
              r.date,
              String(r.quantity ?? ''),
              String(r.amount ?? ''),
              r.unitPrice ?? '',
              r.contributor ?? '',
            ])
            .sort((a, b) => a[0].localeCompare(b[0])),
        ]),
      )
      .digest('hex')
      .slice(0, 24);
  /**
   * What an account's entries are counted under: who owns it and at what share, and how sales are matched to buys. A
   * move keeps them, so no one's part and no gain changes. Read as stored, not as one person's view of the account.
   */
  const contextOf = accountId => {
    const account = asServer(() => store.accounts()).accounts.find(a => a.id === accountId);
    const owners = account?.owners && Object.keys(account.owners).length ? account.owners : null;
    return {
      owners: owners ? Object.fromEntries(Object.entries(owners).sort(([a], [b]) => a.localeCompare(b))) : null,
      share: owners ? null : (account?.share ?? null),
      method: account?.costBasisMethod ?? 'fifo',
    };
  };
  const sameContext = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  /** The fund's records in one of the viewer's own hand-kept accounts, for a move into a pot. */
  const moving = input => {
    const symbol = String(input.symbol ?? '')
      .trim()
      .toUpperCase();
    const currency = input.currency;
    if (!SYMBOL.test(symbol) || !Object.hasOwn(currencies, currency)) throw fail('Choose a holding.');
    const from = ownManualSources().find(c => accountOf(c) === input.accountId);
    if (!from) throw fail('Only a holding you added by hand can be moved.', 404);
    const records = store.history
      .compose(from.archiveId)
      .activities.filter(a => a.symbol === symbol && a.currency === currency);
    if (!records.some(r => r.kind === 'TradeOpen' || r.kind === 'TradeClose')) {
      throw fail('That account holds no entries of this fund.', 404);
    }
    return { from, symbol, currency, records };
  };
  const inTurn = createTurns();
  /** The viewer's "Added by hand" account in this currency, made when there is none. */
  const defaultSource = currency =>
    findOrMake(() => {
      const plain = ownManualSources().filter(c => !c.pot);
      return (
        plain.find(c => manualCurrency(c) === currency) ?? {
          create: { label: plain.length ? `Added by hand (${currency})` : 'Added by hand', currency },
        }
      );
    });
  const potNamed = (name, currency) =>
    ownManualSources().find(
      c => c.pot && manualCurrency(c) === currency && c.label.toLowerCase() === name.toLowerCase(),
    );
  /** The viewer's pot of this name, made when there is none; `made` runs on a new one before anyone else can use it. */
  const namedPot = (name, currency, made) =>
    findOrMake(() => potNamed(name, currency) ?? { create: { label: name, currency, pot: true } }, made);
  /** Looks and makes in one turn per person: making waits for a rate, and two first entries must share one account. */
  const findOrMake = (find, made = () => {}) =>
    inTurn(currentViewer()?.id ?? 'admin', async () => {
      const found = find();
      if (!found.create) return found;
      const connection = get((await connectFile(connectors.get('manual'), found.create)).id);
      made(connection);
      return connection;
    });
  const entriesOf = (accountId, symbol, currency) =>
    holdings.entries().filter(e => e.symbol === symbol && e.currency === currency && e.accountId === accountId);
  /** Whether the sales ever go past what was held by then; on one day, buys come first. */
  const fallsShort = entries => {
    let held = 0;
    return [...entries]
      .sort((a, b) => a.date.localeCompare(b.date) || b.quantity - a.quantity)
      .some(e => (held += e.quantity) < -TINY);
  };
  const holdings = {
    /** The viewer's pension pots, each its own account, for choosing where a buy goes. */
    pots: namedPots,
    /** Every entry, newest first, with the account it belongs to. */
    entries() {
      return manualSources().flatMap(connection => {
        const accountId = Object.values(connection.accountMappings || {})[0];
        return store.history
          .compose(connection.archiveId)
          .activities.filter(a => a.symbol && (a.kind === 'TradeOpen' || a.kind === 'TradeClose'))
          .map(a => ({
            id: a.externalId,
            accountId,
            date: a.date.slice(0, 10),
            symbol: a.symbol,
            name: a.name ?? a.symbol,
            quantity: Number(a.quantity) * (a.kind === 'TradeClose' ? -1 : 1),
            price: a.price === undefined ? Math.abs(Number(a.amount)) / Number(a.quantity) : Number(a.price),
            currency: a.currency,
            ...(a.assetClass ? { assetClass: a.assetClass } : {}),
            ...(a.exchange ? { exchange: a.exchange } : {}),
            ...(a.contributor ? { contributor: a.contributor } : {}),
          }));
      });
    },
    async add(input) {
      const symbol = String(input.symbol ?? '')
        .trim()
        .toUpperCase();
      if (!SYMBOL.test(symbol)) throw fail('Choose an asset.');
      const currency = input.currency;
      if (!Object.hasOwn(currencies, currency)) throw fail('Choose the currency the asset is priced in.');
      const quantity = Number(input.quantity);
      if (!Number.isFinite(quantity) || quantity === 0 || Math.abs(quantity) > 1e12) {
        throw fail('Enter how many you have.');
      }
      const price = Number(input.price);
      if (!Number.isFinite(price) || price < 0 || price > 1e12) throw fail('Enter the price per unit.');
      const date = String(input.date ?? today());
      if (!dateValid(date) || date > today()) throw fail('Choose a date up to today.');
      const assetClass =
        typeof input.assetClass === 'string' && /^[A-Za-z]{2,20}$/.test(input.assetClass) ? input.assetClass : null;
      const name = typeof input.name === 'string' ? input.name.trim().slice(0, 120) : '';
      // Where it is listed, when it was picked from the market: a fund named by hand has none.
      const exchange = typeof input.exchange === 'string' ? input.exchange.trim().slice(0, 60) : '';
      // Who paid for units bought into a pension: you or your employer. Only a buy has a payer.
      const contributor = input.contributor ?? null;
      if (contributor !== null && !CONTRIBUTORS.includes(contributor)) throw fail('Choose who paid in.');
      if (contributor !== null && quantity < 0) throw fail('Only money paid in has a payer.');
      // A price link applies wherever the holding is held, so in a household it is the admin's to set.
      if (input.priceFeed && currentViewer()?.role === 'member') {
        throw fail('Price links are set by the household’s admin.', 403);
      }
      const priceFeed = input.priceFeed ? validateFeed(input.priceFeed) : null;
      if (priceFeed && priceFeed.currency !== currency) throw fail('The price link currency must match the holding.');
      // Into a named pension pot (an existing one, or a new one named here), else the "Added by hand" account.
      const pot = input.pot ?? null;
      let connection;
      let make;
      if (pot === null) {
        connection = ownManualSources().find(c => !c.pot && manualCurrency(c) === currency);
        make = () => defaultSource(currency);
      } else if (typeof pot?.id === 'string') {
        connection = ownManualSources().find(c => c.pot && c.id === pot.id);
        if (!connection) throw fail('That pension pot is gone. Choose another.', 404);
        if (manualCurrency(connection) !== currency) {
          throw fail(`That pot is kept in ${manualCurrency(connection)}: choose one in ${currency}, or a new one.`);
        }
      } else if (typeof pot?.name === 'string') {
        const named = pot.name.trim();
        if (!named || named.length > 80) throw fail('Name the pension pot (up to 80 characters).');
        connection = potNamed(named, currency);
        make = () => namedPot(named, currency);
      } else {
        throw fail('Choose a pension pot.');
      }
      // A sale comes out of what that account holds; a new account holds nothing, so nothing is made for it.
      if (!connection && quantity < 0) throw fail('You hold none there; you can’t sell from it.');
      connection ??= await make();
      if (quantity < 0) {
        const entries = entriesOf(accountOf(connection), symbol, currency);
        const held = entries.reduce((s, e) => s + e.quantity, 0);
        if (held + quantity < -TINY) {
          throw fail(`You hold ${Number(held.toPrecision(12))}; you can’t sell more than that.`);
        }
        if (fallsShort([...entries, { date, quantity }]) && !fallsShort(entries)) {
          throw fail('You didn’t hold that many on that date, counting what you sold later.');
        }
      }
      const record = holdingEntry({
        symbol,
        name,
        assetClass,
        quantity,
        price,
        date,
        currency,
        id: `manual:${randomUUID()}`,
        contributor,
      });
      if (exchange) record.exchange = exchange;
      store.history.put(connection.archiveId, 'activity', record, { type: 'statement', batchId: 'manual' });
      // Prices already typed for this fund in another of the viewer's accounts value it here too, from the first buy.
      const kept = new Set(store.history.compose(connection.archiveId).activities.map(a => a.externalId));
      for (const other of ownManualSources()) {
        if (other.id === connection.id || manualCurrency(other) !== currency) continue;
        for (const a of store.history.compose(other.archiveId).activities) {
          if (!a.unitPrice || a.symbol !== symbol || kept.has(a.externalId)) continue;
          kept.add(a.externalId);
          store.history.put(connection.archiveId, 'activity', a, { type: 'statement', batchId: 'manual' });
        }
      }
      const { workspace } = await rebuild(connection.archiveId, { reason: 'import' });
      if (priceFeed) {
        priceFeeds.save({ symbol, currency, name, feed: priceFeed });
        await holdings.setPrice({ symbol, currency, name, price, date });
      }
      return {
        workspace: priceFeed ? store.accounts() : workspace,
        accountId: accountOf(connection),
        entryId: record.externalId,
      };
    },
    /** Unit prices entered by hand, newest first; one kept in several accounts (pots) is listed once. */
    prices() {
      const all = manualSources().flatMap(connection =>
        store.history
          .compose(connection.archiveId)
          .activities.filter(a => a.unitPrice && a.symbol)
          .map(a => ({
            id: a.externalId,
            date: a.date.slice(0, 10),
            symbol: a.symbol,
            price: Number(a.unitPrice),
            currency: a.currency,
          })),
      );
      return [...new Map(all.map(p => [p.id, p])).values()];
    },
    /** A unit price for something held by hand, from a statement or the provider's app; it values the holding from then. */
    async setPrice(input, { fromFeed = false } = {}) {
      const symbol = String(input.symbol ?? '')
        .trim()
        .toUpperCase();
      const currency = input.currency;
      // Kept with the holding: in the hand-added account that holds it, a member's own, else the viewer's before another's.
      const holds = c =>
        manualCurrency(c) === currency &&
        holdings.entries().some(e => e.symbol === symbol && e.currency === currency && e.accountId === accountOf(c));
      const me = currentViewer()?.id ?? 'admin';
      const candidates = manualSources().filter(
        c => holds(c) && (currentViewer()?.role !== 'member' || whose(c) === me),
      );
      const connection = candidates.find(c => whose(c) === me) ?? candidates[0];
      if (!connection) throw fail('Add the holding first, then its price.');
      if (input.priceFeed && currentViewer()?.role === 'member') {
        throw fail('Price links are set by the household’s admin.', 403);
      }
      const price = Number(input.price);
      if (!Number.isFinite(price) || price <= 0 || price > 1e12) throw fail('Enter the price per unit.');
      const date = String(input.date ?? today());
      if (!dateValid(date) || date > today()) throw fail('Choose a date up to today.');
      const name = typeof input.name === 'string' ? input.name.trim().slice(0, 120) : '';
      const priceFeed = input.priceFeed ? validateFeed(input.priceFeed) : null;
      if (priceFeed && priceFeed.currency !== currency) throw fail('The price link currency must match the holding.');
      if (priceFeed) priceFeeds.save({ symbol, currency, name, feed: priceFeed });
      const id = fromFeed ? `manual-feed:${symbol}:${date}` : `manual-price:${randomUUID()}`;
      const record = unitPriceEntry({ symbol, name, price, date, currency, id });
      if (fromFeed) record.unitPrice = input.price;
      // The price is the fund's, not one account's: it is kept in every one of the viewer's accounts that holds it (the
      // "Added by hand" one and any pension pot), each valued from its own records.
      const holders = candidates.filter(c => fromFeed || whose(c) === whose(connection));
      for (const holder of holders) {
        if (fromFeed) {
          const previous = store.history
            .compose(holder.archiveId)
            .activities.find(activity => activity.externalId === id);
          if (previous) store.history.removeRecord(holder.archiveId, 'activity', recordIdentity('activity', previous));
        }
        store.history.put(holder.archiveId, 'activity', record, { type: 'statement', batchId: 'manual' });
      }
      let workspace;
      for (const holder of holders) ({ workspace } = await rebuild(holder.archiveId, { reason: 'import' }));
      return { workspace, entryId: record.externalId };
    },
    /**
     * What moving one fund's whole record from a hand-kept account into a pension pot would carry: every buy, sale and
     * typed price, as entered. `revision` names exactly those records, so the move goes ahead only on what was shown.
     */
    movePreview(input) {
      const { from, symbol, currency, records } = moving(input);
      const context = contextOf(accountOf(from));
      const trades = records.filter(r => r.kind === 'TradeOpen' || r.kind === 'TradeClose');
      const buys = trades.filter(r => r.kind === 'TradeOpen');
      const precision = currencies[currency] ?? 2;
      const units = trades.reduce((sum, r) => sum + Number(r.quantity) * (r.kind === 'TradeClose' ? -1 : 1), 0);
      const dates = trades.map(r => r.date.slice(0, 10)).sort();
      const paid = who => buys.filter(r => (r.contributor ?? null) === who).length;
      return {
        from: { accountId: accountOf(from), name: from.label },
        symbol,
        currency,
        buys: buys.length,
        sales: trades.length - buys.length,
        prices: records.filter(r => r.unitPrice).length,
        units: Number(units.toPrecision(12)),
        paid: toAmount(
          buys.reduce((sum, r) => sum + minor(String(r.amount).replace('-', ''), precision), 0n),
          precision,
        ),
        firstDate: dates[0] ?? null,
        lastDate: dates.at(-1) ?? null,
        payers: { you: paid('you'), employer: paid('employer'), unsaid: paid(null) },
        revision: revisionOf(records, context),
        // Only pots the fund can go into: same currency, owned and matched alike, not holding it already.
        pots: ownManualSources()
          .filter(
            c =>
              c.pot &&
              c.id !== from.id &&
              manualCurrency(c) === currency &&
              sameContext(contextOf(accountOf(c)), context) &&
              !store.history
                .compose(c.archiveId)
                .activities.some(a => a.symbol === symbol && a.currency === currency && !a.unitPrice),
          )
          .map(c => ({ id: c.id, name: c.label })),
      };
    },
    /**
     * Moves one fund's whole record into a pension pot: the same entries (ids, dates, prices, who paid), not a sale and
     * a new buy, so nothing paid in or gained is made up. Only from an account kept by hand to one of the same person's
     * pots, in the same currency, holding none of that fund yet; checked against the preview's `revision`.
     */
    async move(input) {
      const { from, symbol, currency, records } = moving(input);
      const context = contextOf(accountOf(from));
      if (input.revision !== revisionOf(records, context)) {
        throw fail('This fund’s entries changed since you looked. Look again, then move it.', 409);
      }
      const pot = input.pot ?? null;
      let to;
      let name = null;
      if (typeof pot?.id === 'string') {
        to = ownManualSources().find(c => c.pot && c.id === pot.id);
        if (!to) throw fail('That pension pot is gone. Choose another.', 404);
      } else if (typeof pot?.name === 'string') {
        const named = pot.name.trim();
        if (!named || named.length > 80) throw fail('Name the pension pot (up to 80 characters).');
        name = named;
      } else {
        throw fail('Choose a pension pot.');
      }
      // A new pot is owned and matched like the account the fund comes from.
      const asOwned = made => {
        const potId = accountOf(made);
        asServer(() => {
          const w = store.accounts();
          store.saveAccounts({
            ...w,
            accounts: w.accounts.map(a => {
              if (a.id !== potId) return a;
              const { owners: _o, share: _s, costBasisMethod: _m, ...rest } = a;
              return {
                ...rest,
                ...(context.owners ? { owners: context.owners } : {}),
                ...(context.share !== null ? { share: context.share } : {}),
                ...(context.method !== 'fifo' ? { costBasisMethod: context.method } : {}),
              };
            }),
          });
        });
      };
      to ??= await namedPot(name, currency, asOwned);
      if (to.id === from.id) throw fail('It is in that pot already.');
      if (manualCurrency(to) !== currency) throw fail(`That pot is kept in ${manualCurrency(to)}.`);
      const there = store.history.compose(to.archiveId).activities;
      if (there.some(a => a.symbol === symbol && a.currency === currency && !a.unitPrice)) {
        throw fail('That pot holds this fund already: moving into it would mix two records.');
      }
      if (!sameContext(contextOf(accountOf(to)), context)) {
        throw fail(
          'That pot is owned or matches sales to buys differently from this account, so the fund’s figures would change. Choose a new pot instead.',
        );
      }
      // One step: the entries are read again and checked against the preview, then each leaves the account and joins
      // the pot, or none does.
      const moved = store.transaction(() => {
        const now = moving(input).records;
        if (revisionOf(now, contextOf(accountOf(from))) !== input.revision) {
          throw fail('This fund’s entries changed since you looked. Look again, then move it.', 409);
        }
        const kept = new Set(store.history.compose(to.archiveId).activities.map(a => a.externalId));
        for (const record of now) {
          store.history.removeRecord(from.archiveId, 'activity', recordIdentity('activity', record));
          if (!kept.has(record.externalId)) {
            store.history.put(to.archiveId, 'activity', record, { type: 'statement', batchId: 'manual' });
          }
        }
        return now.length;
      });
      // The pot first, so its value is right even when the account it left can't be valued just now; the answer is the
      // workspace after both, never one that counts the fund in each.
      await rebuild(to.archiveId, { reason: 'import' });
      const { workspace } = await rebuild(from.archiveId, { reason: 'import' });
      return { workspace, accountId: accountOf(to), moved };
    },
    async remove({ id }) {
      // A typed price sits in every account that holds its fund: it is taken back from each.
      let result = null;
      for (const connection of manualSources()) {
        const found = store.history.compose(connection.archiveId).activities.find(a => a.externalId === id);
        if (!found) continue;
        // In a joint account too, a member takes back only what they added.
        if (currentViewer()?.role === 'member' && whose(connection) !== currentViewer().id) {
          throw fail('Only the person who added this, or the household’s admin, can remove it.', 403);
        }
        if (found.kind === 'TradeOpen') {
          const entries = entriesOf(accountOf(connection), found.symbol, found.currency);
          if (fallsShort(entries.filter(e => e.id !== id)) && !fallsShort(entries)) {
            throw fail('A sale needs these units. Remove the sale first.');
          }
        }
        store.history.removeRecord(connection.archiveId, 'activity', recordIdentity('activity', found));
        result = await rebuild(connection.archiveId, { reason: 'import' });
      }
      if (result) return result;
      throw fail('Entry not found.', 404);
    },
  };

  const priceFeeds = createPriceFeeds(store, {
    ...feedOptions,
    now,
    enabled: () => prices?.enabled() === true && switchedOn(store, 'prices'),
    held: (symbol, currency) =>
      holdings.entries().some(entry => entry.symbol === symbol && entry.currency === currency),
    // Whoever asks for the check, the price is everyone's who holds it.
    applyPrice: input => asServer(() => holdings.setPrice(input, { fromFeed: true })),
  });
  // Typed prices are read from the account that holds the fund, never from a shared price history: any shared history
  // of them (listing MANUAL:...) is cleared, and the typed records themselves stay.
  const rebuildManualPrices = () => {
    for (const s of store.prices.series()) {
      if (s.status !== 'manual' && !s.listing?.startsWith('MANUAL:')) continue;
      if (s.listing) store.prices.replace(s.listing, []);
      store.prices.forget(s.symbol, s.currency);
    }
  };
  return { holdings, priceFeeds, rebuildManualPrices };
}
