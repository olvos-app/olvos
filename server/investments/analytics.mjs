// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Portfolio analytics on the server, so the browser gets summaries rather than every trade.
import { counts, locked } from '../../shared/accounts/accountstatus.mjs';
import { netOfOverdrafts } from '../../shared/accounts/overdraft.mjs';
import { demoDetails } from '../../shared/app/seed.mjs';
import { fitted } from '../../shared/core/currency.mjs';
import { balanceMinor, currencies, dateValid } from '../../shared/core/domain.mjs';
import { isIsin } from '../../shared/core/identifiers.mjs';
import { addDays, localDate } from '../../shared/core/period.mjs';
import { decodeEntities } from '../../shared/core/text.mjs';
import { assetClassOf, knownAssetClass } from '../../shared/investments/assets.mjs';
import { contributions } from '../../shared/investments/contributions.mjs';
import { accountDividends, dividendPayer, estimateYear, paidByHeld } from '../../shared/investments/dividends.mjs';
import { exposureOf } from '../../shared/investments/exposure.mjs';
import { accountFees, feeRow, feesByYear, joinIdentity } from '../../shared/investments/fees.mjs';
import { tagsForTrade } from '../../shared/investments/holdingnotes.mjs';
import { instrumentIdentity, logoIdentity, positionKey } from '../../shared/investments/instruments.mjs';
import { tradeJournal } from '../../shared/investments/journal.mjs';
import {
  combineValues,
  dailyChanges,
  moneyWeighted,
  monthlyReturns,
  timeWeighted,
} from '../../shared/investments/returns.mjs';
import { drawdown, normalizeRules, portfolioChecks, volatility } from '../../shared/investments/risk.mjs';
import { currentViewer } from '../access/viewer.mjs';
import {
  accountInsights,
  accountReturnData,
  costUnknown,
  day,
  downsample,
  historyPage,
  holdings,
  inAccount,
  inRange,
  precisionOf,
  shareOf,
  toDecimal,
  unvaluedPositions,
  valueSeries,
} from '../accounts/accountinsights.mjs';
import { cashAccountSeries, splitOverdraft } from '../accounts/cashhistory.mjs';
import { usualSpending } from '../cashflow/forecast.mjs';
import { fail } from '../lib/errors.mjs';
import { normalTicker } from '../markets/logos.mjs';
import { alternatives, isinName } from '../markets/markets.mjs';
import { reconcileAccount } from '../operations/reconciliation.mjs';
import { completeCashPeriod } from '../storage/coverage.mjs';
import { hash } from '../storage/history.mjs';
import { createDerivedHistory } from './derivedhistory.mjs';
import { INSTRUMENT_KEY } from './instruments.mjs';
import { PROVIDER_FACTS_KEY } from './providerfacts.mjs';
import { RULES_KEY } from './rules.mjs';

/** The key a held fund is known by for its looked-up facts, saved holdings and overlap (`fundKey`, set in `detailsFor`). */
function factsKey(position, accountId) {
  return position.fundKey ?? position.metadataKey ?? instrumentIdentity(position, accountId).key;
}

/** A row by its full name, which is what tells a fund that is cash in all but name; its ticker can't. */
export const fullyNamed = row => ({ ...row, name: row.title });

const MAX_DAYS = 30 * 366;

export function createAnalytics(store, { today = () => localDate() } = {}) {
  const derived = createDerivedHistory(store);
  // Saved names may still contain "&amp;"; clean them on the way out.
  const clean = details =>
    details && {
      ...details,
      positions: (details.positions || []).map(p => ({ ...p, name: decodeEntities(p.name) })),
      trades: (details.trades || []).map(t => ({ ...t, name: decodeEntities(t.name) })),
      activities: (details.activities || []).map(a => ({ ...a, description: decodeEntities(a.description) })),
    };
  function detailsFor(account) {
    const d = clean(rawDetails(account));
    if (!d) return null;
    const entries = store.cache.get(INSTRUMENT_KEY)?.entries || {};
    const provided = store.cache.get(PROVIDER_FACTS_KEY)?.entries || {};
    const handKept = account.source?.providerId === 'manual';
    return {
      ...d,
      positions: d.positions.map(source => {
        const key = instrumentIdentity(source, account.id).key;
        const scopedKey = positionKey(source, account.id);
        // A holding added by hand was picked from the asset list, which knows its ISIN; its key stays the one it had.
        const listed = handKept && !isIsin(source.isin) ? store.catalogue?.get(source.symbol)?.isin : null;
        const position = isIsin(listed) ? { ...source, isin: listed } : source;
        // Facts for this position alone beat shared ones: that's how two holdings sharing a wrong ISIN are told apart.
        const scoped = Object.hasOwn(entries, scopedKey);
        const facts = scoped ? entries[scopedKey] : Object.hasOwn(entries, key) ? entries[key] : position.userFacts;
        // A name you set wins; then the fund's full name for the ISIN in force; then the broker's own.
        const isin = facts?.isin === null ? null : facts?.isin || position.isin;
        const fullName = isinName(store, isin);
        // The fund it is, for its looked-up facts and overlap: the key it is shown by, unless facts saved for this
        // position alone make it another instrument than the shared facts do (a corrected ISIN or class; a charge or a
        // note alone doesn't, nor facts that repeat the shared correction).
        const shared = Object.hasOwn(entries, key) ? entries[key] : position.userFacts;
        const identityWith = given =>
          instrumentIdentity(
            {
              ...position,
              isin: given?.isin === null ? null : given?.isin || position.isin,
              assetClass: given?.assetClass || position.assetClass,
            },
            account.id,
          ).key;
        // Its own key space: the instrument it was corrected to may be another holding's listed key, now itself
        // corrected to something else.
        const fundKey =
          scoped && identityWith(facts) !== identityWith(shared) ? `corrected:${identityWith(facts)}` : key;
        // Looked-up facts are used only for the ISIN they were read for: an entry kept from before a correction
        // describes the other instrument (the job reads it again).
        const found = Object.hasOwn(provided, fundKey) ? provided[fundKey] : null;
        const lookedUp =
          found?.facts && (!Object.hasOwn(found, 'isin') || found.isin === (isin ?? null)) ? found : null;
        return {
          ...position,
          metadataKey: key,
          fundKey,
          ...(lookedUp ? { providerFacts: lookedUp.facts } : {}),
          scopedKey,
          factsScoped: scoped,
          sourceAssetClass: assetClassOf(position.assetClass, position),
          provided: {
            name: position.name,
            isin: position.isin ?? null,
            assetClass: assetClassOf(position.assetClass, position),
          },
          ...(fullName ? { name: fullName } : {}),
          ...(facts
            ? {
                userFacts: facts,
                name: facts.name || fullName || position.name,
                // null is "marked unknown"; blank or missing uses the source's value.
                isin: facts.isin === null ? null : facts.isin || position.isin,
                assetClass: facts.assetClass || position.assetClass,
              }
            : {}),
        };
      }),
    };
  }
  /** The key a closed trade's holding is known by, with the facts saved for that instrument applied. */
  function identityInForce(trade, scope) {
    const { key } = instrumentIdentity(trade, scope);
    const entries = store.cache.get(INSTRUMENT_KEY)?.entries || {};
    const facts = Object.hasOwn(entries, key) ? entries[key] : null;
    if (!facts) return key;
    const isin = facts.isin === null ? null : facts.isin || trade.isin;
    return instrumentIdentity({ ...trade, isin, assetClass: facts.assetClass || trade.assetClass }, scope).key;
  }
  function rawDetails(account) {
    const connectionId = account.source?.connectionId;
    if (!connectionId) return null;
    // The demo workspace carries synthetic history so every view can be explored before connecting anything.
    if (connectionId.startsWith('demo:')) return store.accounts().demo ? demoDetails(connectionId, today()) : null;
    const connection = store.sources.get(connectionId);
    const saved = store.sources.details(connectionId);
    const cached = saved?.accounts
      ? saved.accounts.find(d => d.accountExternalId === account.source.externalAccountId) || null
      : saved;
    if (cached?.accountExternalId && cached.accountExternalId !== account.source.externalAccountId) return null;
    if (
      !cached?.accountExternalId &&
      // Counted over the whole household: a member who sees one account of a shared connection mustn't be handed the
      // connection's details as if they were that account's.
      store.allAccounts().accounts.filter(a => a.source?.connectionId === connectionId).length > 1
    ) {
      return null;
    }
    if (connection?.archiveId && store.history.get(connection.archiveId)) {
      return store.history.compose(connection.archiveId, cached);
    }
    return cached;
  }
  function account(id) {
    const found = store.accounts().accounts.find(a => a.id === id);
    if (!found) throw fail('Account not found.', 404);
    return found;
  }
  // A position still held: a quantity, or money in it where the source gives no quantity.
  const stillHeld = position => Number(position.quantity) > 0 || Number(position.invested) > 0;
  // One account when asked for; otherwise every connected investment account that counts on a date: never a hidden one,
  // and a closed one only for periods that start before it was closed (its past results stay in those).
  const ALL_TIME = '0000-01-01';
  // A closed account's figures stop the day before it was closed.
  const until = (account, to) => {
    if (account.status !== 'archived') return to;
    const last = addDays(account.archivedOn, -1);
    return to && to < last ? to : last;
  };
  let keysMemo = null;
  const chosenAccounts = (accountId, on = today()) =>
    store
      .accounts()
      .accounts.filter(a =>
        accountId
          ? a.id === accountId
          : (a.kind === 'Investments' || a.kind === 'Crypto') && a.source?.connectionId && counts(a, on),
      );
  const factorFor = (code, currency, rates) => {
    if (code === currency) return 1;
    const converted = inAccount('1000000', code, currency, rates);
    return converted === null ? null : converted / 10 ** precisionOf(currency) / 1000000;
  };
  /**
   * Values and cash movements where both are known, over accounts that still count at the period's end: a closed one
   * would cut the period short.
   */
  function knownReturns({ from, to, accountId, currency, rates, ratesOn = null, on = to || today() }) {
    const included = [];
    const excluded = [];
    for (const a of chosenAccounts(accountId, on)) {
      const details = detailsFor(a);
      const known = details && accountReturnData(details, { from, to, account: a, currency, rates, ratesOn });
      if (!known?.values) {
        // Kept by hand: its value follows prices day by day, but no record of money put in measures a return against.
        const handKept = a.source?.providerId === 'manual';
        excluded.push({
          name: a.name,
          accountId: a.id,
          knownFrom: known?.knownFrom ?? null,
          reason: handKept && (!known || known.reason === 'no-values') ? 'hand-kept' : (known?.reason ?? 'no-values'),
        });
      } else if (!accountId && known.partial) {
        excluded.push({ name: a.name, accountId: a.id, knownFrom: known.knownFrom, reason: 'deposits' });
      } else {
        included.push({ ...known, name: a.name, accountId: a.id });
      }
    }
    if (!included.length) return { included, excluded, values: [], flows: [] };
    const end = included.map(i => i.values.at(-1).date).sort()[0];
    const values = combineValues(
      included.map(i => i.values.filter(p => p.date <= end)),
      included.map(i => i.flows),
    );
    // Each flow keeps its account, so money moved between two of them cancels instead of counting as in and out.
    const flows = included.flatMap(i => i.flows.map(f => ({ ...f, account: i.accountId }))).filter(f => f.date <= end);
    return { included, excluded, values, flows };
  }
  /**
   * What the investment accounts hold today, each instrument once over all of them, at the share owned. Holdings with
   * no known value are counted in `unvalued`, accounts without an exchange rate named in `noRate`: neither is in the sums.
   * `noHoldings`: accounts whose value is known but not what they hold.
   */
  function heldToday({ accountId, currency, rates }) {
    const accounts = chosenAccounts(accountId);
    const merged = new Map();
    const byCurrency = {};
    const byAccount = {};
    let total = 0;
    let invested = 0;
    let unvalued = 0;
    const noRate = [];
    const noHoldings = [];
    for (const a of accounts) {
      const rate = factorFor(a.currency, currency, rates);
      const details = detailsFor(a);
      if (!details) noHoldings.push(a.name);
      if (rate === null) {
        noRate.push(a.name);
        continue;
      }
      const factor = rate * shareOf(a);
      const worth = Number(a.amount) * factor;
      total += worth;
      byCurrency[a.currency] = (byCurrency[a.currency] ?? 0) + worth;
      byAccount[a.name] = (byAccount[a.name] ?? 0) + worth;
      // Positions with no value today, a rate or a price included: holdings() leaves out one without a rate, and
      // one counted at cost isn't known to be worth that, so neither makes the rest of the account cash.
      let unvaluedHere = 0;
      for (const h of details ? holdings(details, { currency: a.currency, rates, scope: a.id }) : []) {
        // A holding with no known value is left out and counted, never taken as worth nothing.
        if (h.value === null) {
          unvaluedHere += 1;
          continue;
        }
        const value = Number(h.value) * factor;
        invested += value;
        const row = merged.get(h.key) ?? {
          key: h.key,
          name: h.symbol || h.name,
          title: h.name || h.symbol,
          assetClass: h.assetClass,
          value: 0,
          facts: null,
          factsFrom: null,
          isin: h.isin ?? null,
          fundKeys: [],
        };
        // Facts someone saved beat a provider's, whichever account they came from.
        const useNew = h.facts && (!row.facts || (row.factsFrom !== 'you' && h.factsFrom === 'you'));
        merged.set(h.key, {
          ...row,
          value: row.value + value,
          fundKeys: [...new Set([...row.fundKeys, ...h.fundKeys])],
          facts: useNew ? h.facts : row.facts,
          factsFrom: useNew ? h.factsFrom : row.factsFrom,
        });
      }
      unvalued += Math.max(unvaluedHere, details ? unvaluedPositions(details, { currency: a.currency, rates }) : 0);
    }
    return { list: [...merged.values()], total, invested, unvalued, noRate, noHoldings, byCurrency, byAccount };
  }
  return {
    fundingHistory: account => rawDetails(account),
    /**
     * Held instruments nobody has saved facts for: what the provider facts job looks up. A fund whose saved facts list
     * no holdings is looked up too, for its holdings (your facts still stand before the provider's).
     */
    instrumentsToDescribe() {
      const seen = new Map();
      for (const account of chosenAccounts()) {
        for (const position of detailsFor(account)?.positions ?? []) {
          if (!stillHeld(position)) continue;
          const assetClass = assetClassOf(position.assetClass, position);
          const ownHoldings = position.userFacts?.constituents?.length > 0;
          if (position.userFacts && (!['ETF', 'Fund'].includes(assetClass) || ownHoldings)) continue;
          const identity = instrumentIdentity(position, account.id);
          // Kept under the key the holding is shown by: a fact you corrected (its ISIN or class) doesn't move it.
          const key = factsKey(position, account.id);
          if (seen.has(key)) continue;
          if (!['Stock', 'ETF', 'Fund'].includes(assetClass)) continue;
          const symbol = identity.symbol || null;
          const currency = identity.quoteCurrency || position.currency || null;
          seen.set(key, {
            key,
            name: position.name ?? null,
            symbol,
            // As the price service is asked for it, and where the broker says it trades: to find its listing.
            ticker: symbol ? normalTicker(symbol) : null,
            exchange: identity.exchange ?? null,
            currency,
            isin: isIsin(position.isin) ? position.isin : null,
            assetClass,
            // A broker's own session marks (".RTH", ".US") are not part of the listing the price service knows.
            listing: symbol
              ? (alternatives(normalTicker(symbol), identity.exchange, currency)[0] ?? normalTicker(symbol))
              : null,
          });
        }
      }
      return [...seen.values()];
    },
    /**
     * ISINs held directly in the accounts that count now; funds' holdings are in their lines.
     */
    isinsHeldOtherwise() {
      const held = new Set();
      for (const account of chosenAccounts()) {
        for (const position of detailsFor(account)?.positions ?? []) {
          if (!stillHeld(position)) continue;
          if (!['ETF', 'Fund'].includes(assetClassOf(position.assetClass, position))) {
            if (isIsin(position.isin)) held.add(position.isin);
            continue;
          }
        }
      }
      return held;
    },
    /** Held funds' holdings saved by hand, as lines by instrument key: they stand before the issuer's. */
    savedFundLines() {
      const lines = {};
      for (const account of chosenAccounts()) {
        for (const position of detailsFor(account)?.positions ?? []) {
          if (!stillHeld(position)) continue;
          if (!['ETF', 'Fund'].includes(assetClassOf(position.assetClass, position))) continue;
          const saved = position.userFacts?.constituents ?? [];
          if (!saved.length) continue;
          // Saved holdings stand even when none has an ISIN: then nothing is compared, never the issuer's old list.
          const parts = saved.filter(part => isIsin(part?.isin));
          const key = factsKey(position, account.id);
          lines[key] = {
            lines: parts.map(part => [part.isin, null, Number(part.weight), part.name]),
            source: null,
            asOf: position.userFacts.asOf ?? null,
          };
        }
      }
      return lines;
    },
    /**
     * The keys the viewer's holdings and accounts are known by, `facts` as instrument facts are kept and `groups` as
     * holding groups are: what a member may see of the household's shared lists. Worked out once per change.
     */
    visibleKeys() {
      const viewer = currentViewer();
      const at = `${store.dataRevision()}|${viewer?.id ?? ''}|${viewer?.mode ?? ''}`;
      if (keysMemo?.at === at) return keysMemo.keys;
      const facts = new Set();
      const groups = new Set();
      for (const account of store.accounts().accounts) {
        facts.add(`account:${account.id}`);
        groups.add(`account:${account.id}`);
        for (const position of detailsFor(account)?.positions ?? []) {
          facts.add(position.metadataKey);
          facts.add(position.scopedKey);
          groups.add(position.metadataKey);
          groups.add(instrumentIdentity(position, account.id).key);
        }
      }
      keysMemo = { at, keys: { facts, groups } };
      return keysMemo.keys;
    },
    /** The key each saved position's holding is shown by now, by the position's own key. */
    keysByPosition() {
      const keys = new Map();
      for (const account of store.accounts().accounts) {
        for (const position of detailsFor(account)?.positions ?? []) {
          keys.set(position.scopedKey, instrumentIdentity(position, account.id).key);
        }
      }
      return keys;
    },
    /** Each held fund's ISIN in force by its fund key (null when none): looked-up lines must be for that ISIN. */
    fundIsins() {
      const isins = {};
      for (const account of chosenAccounts()) {
        for (const position of detailsFor(account)?.positions ?? []) {
          if (!stillHeld(position)) continue;
          if (!['ETF', 'Fund'].includes(assetClassOf(position.assetClass, position))) continue;
          isins[factsKey(position, account.id)] = isIsin(position.isin) ? position.isin : null;
        }
      }
      return isins;
    },
    /** Every held fund's instrument key, whatever facts are saved for it. */
    heldFunds() {
      const keys = new Set();
      for (const account of chosenAccounts()) {
        for (const position of detailsFor(account)?.positions ?? []) {
          if (!stillHeld(position)) continue;
          if (['ETF', 'Fund'].includes(assetClassOf(position.assetClass, position))) {
            keys.add(factsKey(position, account.id));
          }
        }
      }
      return [...keys];
    },
    reconciliation() {
      const accounts = store.accounts().accounts;
      return {
        generatedOn: today(),
        accounts: accounts.map(account =>
          reconcileAccount(account, {
            details: detailsFor(account),
            ...(account.source
              ? (() => {
                  const id = hash([account.source.providerId, account.source.externalAccountId]);
                  const archive = store.history.get(id) ? store.history.compose(id) : null;
                  return { ledger: archive?.ledger || [], transactionCoverage: archive?.transactionCoverage || [] };
                })()
              : {}),
            valuations: account.source ? store.sources.valuations(account.source.connectionId) : [],
            sharedConnection: Boolean(
              account.source &&
              store.allAccounts().accounts.filter(a => a.source?.connectionId === account.source.connectionId).length >
                1,
            ),
          }),
        ),
      };
    },
    /** Every saved value of each source account, unsampled, for rebuilding month ends. */
    fullSeries({ from, to }) {
      const series = {};
      for (const a of store.accounts().accounts.filter(a => a.source?.connectionId)) {
        const details = detailsFor(a);
        if (!details) continue;
        const precision = precisionOf(a.currency);
        series[a.id] = valueSeries(details.balances, a.currency)
          .filter(p => inRange(p.date, from, to))
          .map(p => ({
            date: p.date,
            total: toDecimal(p.total, precision),
            invested: toDecimal(p.invested, precision),
          }));
      }
      return series;
    },
    /** The first date any source reports a value, so past rates cover the whole chart. */
    firstBalanceDate() {
      const dates = store
        .accounts()
        .accounts.filter(a => a.source?.connectionId)
        .flatMap(a => {
          const details = detailsFor(a);
          // Statement accounts can be estimated back to their first movement, so rates must reach that far too.
          const activities = details?.derived ? (details.activities ?? []).map(x => day(x.date)) : [];
          return [...(details?.balances ?? []).map(b => b.date), ...activities];
        });
      // Bank ledgers can be rolled back to the start of their proven coverage.
      for (const a of store.accounts().accounts.filter(a => a.kind === 'Cash' && a.source?.connectionId)) {
        const archiveId = hash([a.source.providerId, a.source.externalAccountId]);
        if (!store.history.get(archiveId)) continue;
        for (const c of store.history.compose(archiveId).transactionCoverage) {
          if (c.status === 'complete') dates.push(c.from);
        }
      }
      return dates.sort()[0] ?? null;
    },
    /** Currencies that source accounts' cash movements are in, so past rates can cover them too. */
    movementCurrencies() {
      const codes = new Set();
      for (const a of store.accounts().accounts.filter(a => a.source?.connectionId)) {
        for (const activity of detailsFor(a)?.activities ?? []) if (activity.currency) codes.add(activity.currency);
      }
      return [...codes];
    },
    insights({ from, to, currency: report = null, ratesOn = null }) {
      if (!dateValid(from) || !dateValid(to)) throw fail('Choose a period.');
      // Days are worked out one by one, for as long back as a broker's or bank's history goes.
      const drawnFrom = [from, addDays(to, -MAX_DAYS)].sort().at(-1);
      const accounts = store.accounts().accounts.filter(a => a.source?.connectionId);
      const result = {};
      for (const a of accounts) {
        const details = detailsFor(a);
        if (!details) continue;
        result[a.id] = accountInsights(details, {
          from,
          to,
          currency: a.currency,
          accountValue: a.amount,
          // A value worked out from saved entries holds all of them, whatever day its prices are from.
          valueDate: a.asOf && !details.derived ? String(a.asOf).slice(0, 10) : null,
          scope: a.id,
          today: today(),
          rates: store.cache.get('fx-latest')?.rates ?? null,
          ratesOn,
          report: report && Object.hasOwn(currencies, report) ? report : null,
          // A closed account's flows stop the day before it was closed, as the journal and dividends do.
          changeTo: until(a, to),
          estimate: derived.estimate(a, details, { from: drawnFrom, to }),
        });
      }
      // Synced cash accounts (banks): every sync is a verified balance, and days between or before syncs roll back
      // through the bank's own ledger where its coverage proves it complete. Kept apart from investment insights.
      const cash = {};
      const all = store.accounts().accounts;
      for (const a of all.filter(
        a => a.kind === 'Cash' && a.source?.connectionId && !a.source.connectionId.startsWith('demo:'),
      )) {
        const archiveId = hash([a.source.providerId, a.source.externalAccountId]);
        if (!store.history.get(archiveId)) continue;
        const composed = store.history.compose(archiveId);
        const overdraft = all.find(o => o.overdraftOf === a.id && o.source);
        const overdraftId = overdraft && hash([overdraft.source.providerId, overdraft.source.externalAccountId]);
        const series = cashAccountSeries({
          valuations: composed.valuations,
          overdrafts:
            overdraftId && store.history.get(overdraftId) ? store.history.compose(overdraftId).valuations : [],
          ledger: composed.ledger,
          coverage: composed.transactionCoverage,
          currency: a.currency,
          from: drawnFrom,
          to,
        });
        if (!series.length) continue;
        const entry = points => ({
          currency: a.currency,
          series: points,
          derived: points.filter(p => p.derived).length,
        });
        const { held, owed } = overdraft ? splitOverdraft(series) : { held: series, owed: null };
        cash[a.id] = entry(held);
        if (owed) cash[overdraft.id] = entry(owed);
      }
      return { from, to, accounts: result, cash };
    },
    /**
     * Returns over dates where both values and cash movements are known: a missing deposit would read as profit. One
     * account uses whatever dates it has; several use only accounts known for the whole period, and name the rest.
     */
    returns({ from, to, accountId, currency = 'EUR', rates = null, ratesOn = null, daily = false }) {
      const known = knownReturns({ from, to, accountId, currency, rates, ratesOn });
      const { included, excluded, values, flows } = known;
      if (!included.length) return { status: 'unknown', from, to, included: [], excluded };
      const time = timeWeighted(values, flows);
      const money = moneyWeighted(values, flows);
      if (!time) return { status: 'unknown', from, to, included: [], excluded };
      return {
        status: 'ready',
        from: values[0].date,
        to: values.at(-1).date,
        time: time.percent,
        money: money?.percent ?? null,
        yearly: money?.yearly ?? null,
        series: downsample(time.series),
        // From the full daily index, before thinning, so each month's end is exact.
        months: monthlyReturns(time.series),
        // Each day's gain or loss in money, for the calendar; only when asked, since it is one entry a day.
        ...(daily ? { days: dailyChanges(values, flows, precisionOf(currency)) } : {}),
        included: included.map(i => i.name),
        excluded,
      };
    },
    /** Which holdings drove the period, in the reporting currency; see shared/investments/contributions.mjs. */
    contributions({ from, to, accountId, currency = 'EUR', rates = null, closeOn = () => null }) {
      const accounts = store
        .accounts()
        .accounts.filter(a => a.source?.connectionId && (accountId ? a.id === accountId : counts(a, from || ALL_TIME)));
      const lists = { positions: [], trades: [], income: [] };
      const scale = 10 ** precisionOf(currency);
      const inReporting = (amount, code) => {
        const minor = inAccount(amount, code, currency, rates);
        return minor === null ? null : minor / scale;
      };
      for (const account of accounts) {
        const details = detailsFor(account);
        if (!details) continue;
        const share = shareOf(account);
        const value = (amount, code) => {
          const converted = inReporting(amount, code);
          return converted === null ? null : converted * share;
        };
        const code = item => item.currency || account.currency;
        // A closed account adds what it realised and received before closing, and no holdings.
        const closed = !accountId && account.status === 'archived' ? account.archivedOn : null;
        const before = date => !closed || (date && date.slice(0, 10) < closed);
        if (!closed) {
          for (const p of details.positions || []) {
            lists.positions.push({ ...p, share, pnl: value(p.pnl, code(p)), account: account.id });
          }
        }
        for (const t of details.trades || []) {
          if (before(t.closedAt)) lists.trades.push({ ...t, pnl: value(t.pnl, code(t)) });
        }
        const held = new Map((details.positions || []).map(p => [String(p.externalId), p]));
        const bySymbol = new Map((details.positions || []).map(p => [String(p.symbol ?? '').toUpperCase(), p]));
        const payerOf = dividendPayer(details);
        for (const a of details.activities || []) {
          if (a.kind !== 'Dividend' || !before(day(a.date))) continue;
          // The holding by the source's link; without one, named as the dividends card names it.
          const named = payerOf(a);
          const position = held.get(String(a.positionId)) ?? (named ? bySymbol.get(named) : undefined);
          const amount = value(a.amount, a.currency);
          if (amount !== null) {
            lists.income.push({ date: day(a.date), amount, symbol: position?.symbol ?? named, name: position?.name });
          }
        }
      }
      const priceChange = p => {
        if (p.direction === 'Sell' || Number(p.leverage ?? 1) !== 1 || !p.symbol || !from) return null;
        const end = closeOn(p.symbol, p.currency, to || today(), p.account);
        if (end === null) return null;
        const quantity = Number(p.quantity);
        // Bought during the period: measured from what it cost, not from a price before it was held.
        const bought = p.openedAt && day(p.openedAt) >= from;
        const close = bought ? null : closeOn(p.symbol, p.currency, from, p.account);
        const start = bought ? (costUnknown(p) ? null : p.invested) : close === null ? null : Number(close) * quantity;
        if (start == null) return null;
        const change = inReporting(String(Number(end) * quantity - Number(start)), p.currency);
        return change === null ? null : change * p.share;
      };
      return contributions({ ...lists, from, to, today: today(), priceChange });
    },
    /** Risk over the last 12 months (a few weeks would say little), plus checks on what's held today. */
    risk({ accountId, currency = 'EUR', rates = null, ratesOn = null }) {
      const to = today();
      const from = addDays(to, -365);
      // Risk is about what's held now: accounts that count today.
      const { included, excluded, values, flows } = knownReturns({
        from,
        to,
        accountId,
        currency,
        rates,
        ratesOn,
        on: to,
      });
      const time = included.length ? timeWeighted(values, flows) : null;
      const held = heldToday({ accountId, currency, rates });
      const { list, total, invested, unvalued, noRate, noHoldings, byCurrency, byAccount } = held;
      // Emergency fund: cash accounts against usual monthly spending; unknown without spending history. It is the
      // household's, so one account's page tells the same figure as the combined one.
      const meta = store.accounts();
      const transactions = store.transactions.all().filter(row => row.date <= to);
      const usual = usualSpending(transactions, meta, { currency, rates, today: to });
      const scale = 10 ** precisionOf(currency);
      const unknownCash = [];
      const cashHeld = netOfOverdrafts(meta.accounts)
        .filter(row => row.kind === 'Cash' && !locked(row, to) && counts(row))
        .reduce((sum, account) => {
          try {
            return sum + Number(balanceMinor(account, { currency, rates })) / scale;
          } catch {
            unknownCash.push(account.name); // no balance or no exchange rate: left out and named, never nothing
            return sum;
          }
        }, 0);
      const emergency = { months: usual ? Math.max(0, cashHeld) / usual : null, cash: cashHeld, unknown: unknownCash };
      const exposure = list.length ? exposureOf(list.map(fullyNamed), invested) : null;
      let rules;
      try {
        rules = normalizeRules(store.cache.get(RULES_KEY));
      } catch {
        rules = normalizeRules(null);
      }
      return {
        from: values[0]?.date ?? from,
        to: values.at(-1)?.date ?? to,
        drawdown: time ? drawdown(time.series) : null,
        volatility: time ? volatility(time.series) : null,
        checks: portfolioChecks({
          holdings: list,
          // What isn't in a valued holding is cash only when every holding is known and has a value.
          cash: unvalued || noHoldings.length ? null : total - invested,
          unvalued,
          noHoldings,
          noRate,
          total,
          byCurrency,
          byAccount,
          reporting: currency,
          emergency,
          fees: exposure
            ? { annualCost: exposure.annualCost, charged: exposure.charged, fundValue: exposure.fundValue }
            : null,
          rules,
        }),
        rules,
        included: included.map(i => i.name),
        excluded,
      };
    },
    /** What is held today by class, country and sector, with the largest holdings; unknown parts stay named as that. */
    mix({ currency = 'EUR', rates = null }) {
      const held = heldToday({ currency, rates });
      const { list, total, invested, unvalued, noHoldings } = held;
      const classes = {};
      for (const h of list) classes[h.assetClass] = (classes[h.assetClass] ?? 0) + h.value;
      // What isn't in a holding is cash only when every holding has a value.
      const cash = unvalued || noHoldings.length ? null : Math.max(0, total - invested);
      if (cash) classes.Cash = (classes.Cash ?? 0) + cash;
      const { sectors, countries, annualCost, charged, fundValue } = exposureOf(list.map(fullyNamed), invested);
      return { ...held, cash, classes, sectors, countries, annualCost, charged, fundValue };
    },
    /** Dividends received, and an estimate of the next 12 months where a full year of history allows one. */
    dividends({ from, to, accountId, currency = 'EUR', rates = null }) {
      const chosen = chosenAccounts(accountId, from || ALL_TIME);
      const scale = 10 ** precisionOf(currency);
      const now = today();
      const lastTwelve = Array.from({ length: 12 }, (_, i) =>
        new Date(Date.UTC(Number(now.slice(0, 4)), Number(now.slice(5, 7)) - 12 + i, 1)).toISOString().slice(0, 7),
      );
      const past = new Map(lastTwelve.map(m => [m, 0]));
      // Who paid in each of those months, so a month picked on the chart can name its payers.
      const payers = new Map(lastTwelve.map(m => [m, new Map()]));
      const next = new Map();
      const holdings = new Map();
      // Who each payer is, from the holdings and closed positions already saved: its name and identifiers for a logo.
      // A payment only says its ticker; no outside lookup is made for it.
      const identities = new Map();
      const notEstimated = [];
      const unrated = []; // accounts with a payout of the last year that no exchange rate converts
      const missingMonths = new Set();
      let received = 0;
      let taxes = 0;
      let value = 0;
      // Yield on cost: what holdings still owned paid in the last year, against what was paid for them. Only from
      // accounts with a complete year of history, and only when every position's cost is known.
      let paidLastYear = 0;
      let cost = 0;
      let costKnown = true;
      let valueKnown = true;
      let any = false;
      let unconverted = 0;
      for (const a of chosen) {
        const details = detailsFor(a);
        if (!details) continue;
        const converted = a.currency === currency ? null : inAccount('1000000', a.currency, currency, rates);
        const rate = a.currency === currency ? 1 : converted === null ? null : converted / scale / 1000000;
        // No rate for the account's own currency: its payments still count, each converted or named as unconverted;
        // only what needs the account's value (yield, cost) becomes unknown.
        const factor = rate === null ? null : rate * shareOf(a);
        // Each payment straight into the reporting currency, rounded once to its minor unit, then at the share owned:
        // every total, holding and month below adds the same cents, so one dividend reads the same everywhere. One in
        // another currency than the account's (a US dividend into a euro account) counts too.
        const result = accountDividends(details, {
          currency: a.currency,
          from,
          to: until(a, to),
          value: (amount, fromCurrency) => {
            const converted = inAccount(fitted(amount, fromCurrency), fromCurrency, currency, rates);
            return converted === null ? null : converted * shareOf(a);
          },
        });
        unconverted += result.unconverted;
        for (const date of result.missing) missingMonths.add(date.slice(0, 7));
        // A payout of the last year without a rate: a year repeated without it, or a yield on it, would be too small.
        const lacksPayout = counts(a, now) && result.missing.some(date => date >= addDays(now, -400));
        if (lacksPayout) unrated.push(a.name);
        if (!result.rows.length) continue;
        any = true;
        // In minor units of the reporting currency, already at the share owned.
        received += result.received;
        taxes += result.taxes;
        for (const h of result.holdings) holdings.set(h.name, (holdings.get(h.name) ?? 0) + h.amount);
        for (const p of [...(details.positions ?? []), ...(details.trades ?? [])]) {
          const key = String(p.symbol ?? '').toUpperCase();
          if (!key || identities.has(key) || !p.name) continue;
          identities.set(key, {
            symbol: p.symbol,
            name: decodeEntities(p.name),
            isin: p.isin ?? null,
            exchange: p.exchange ?? null,
            assetClass: assetClassOf(p.assetClass, p),
          });
        }
        for (const [month, amount] of result.months) {
          if (past.has(month)) past.set(month, past.get(month) + amount);
        }
        for (const r of result.rows) {
          const month = payers.get(r.date.slice(0, 7));
          if (month) month.set(r.name ?? 'Other', (month.get(r.name ?? 'Other') ?? 0) + r.amount);
        }
        const held =
          details.positions &&
          new Set(
            details.positions
              .flatMap(p => [p.symbol, p.name])
              .filter(Boolean)
              .map(n => String(n).toUpperCase()),
          );
        // A closed account pays nothing more: its past counts, but no estimate looks ahead from it.
        if (!counts(a, now) || lacksPayout) continue;
        const estimate = estimateYear(result.rows, { known: completeCashPeriod(details), today: now, held });
        if (!estimate) {
          notEstimated.push(a.name);
        } else {
          if (factor === null) valueKnown = costKnown = false;
          else value += Number(a.amount) * factor;
          for (const m of estimate) next.set(m.month, (next.get(m.month) ?? 0) + m.amount / scale);
          paidLastYear += paidByHeld(result.rows, { today: now, held }) / scale;
          for (const p of details.positions ?? []) {
            const minor = costUnknown(p) ? null : inAccount(p.invested, p.currency ?? a.currency, a.currency, rates);
            if (minor === null || !Number.isFinite(minor) || factor === null) costKnown = false;
            else cost += (minor / 10 ** precisionOf(a.currency)) * factor;
          }
        }
      }
      const estimate = [...next.values()].reduce((s, v) => s + v, 0);
      return {
        currency,
        any,
        received: received / scale,
        taxes: taxes / scale,
        holdings: [...holdings]
          .map(([name, amount]) => ({
            name,
            amount: amount / scale,
            identity: identities.get(name.toUpperCase()) ?? null,
          }))
          .sort((a, b) => b.amount - a.amount)
          .slice(0, 5),
        past: [...past].map(([month, amount]) => ({
          month,
          // A payout that month had no exchange rate: the amount is only the rest.
          ...(missingMonths.has(month) ? { incomplete: true } : {}),
          amount: amount / scale,
          payers: [...payers.get(month)]
            .map(([name, amount]) => ({
              name,
              amount: amount / scale,
              identity: identities.get(name.toUpperCase()) ?? null,
            }))
            .sort((a, b) => b.amount - a.amount)
            .slice(0, 5),
        })),
        next: [...next].map(([month, amount]) => ({ month, amount })),
        estimate: next.size ? estimate : null,
        yield: next.size && valueKnown && value > 0 ? (estimate / value) * 100 : null,
        yieldOnCost: next.size && costKnown && cost > 0 && paidLastYear > 0 ? (paidLastYear / cost) * 100 : null,
        notEstimated,
        unrated,
        // Paid in a currency with no exchange rate: left out, and said so.
        unconverted,
      };
    },
    /** Fees across accounts in the reporting currency. Accounts reporting none are named, not counted as free. */
    fees({ from, to, accountId, currency = 'EUR', rates = null }) {
      const chosen = chosenAccounts(accountId, from || ALL_TIME);
      const totals = { commission: 0, spread: 0, other: 0, total: 0 };
      const holdings = new Map();
      const identities = new Map();
      const years = new Map();
      const sources = [];
      const unknown = [];
      let value = 0;
      let mixed = false;
      let unconverted = 0;
      for (const a of chosen) {
        const rate = factorFor(a.currency, currency, rates);
        const details = detailsFor(a);
        if (rate === null || !details) {
          unknown.push(a.name);
          continue;
        }
        const factor = rate * shareOf(a);
        if (counts(a)) value += Number(a.amount) * factor; // a closed account holds nothing to weigh fees against
        // A fee in another currency than the account's counts, converted; one without a rate is counted, not lost.
        const convert = (amount, code) => {
          const value = inAccount(fitted(amount, code), code, a.currency, rates);
          return value === null ? null : value / 10 ** precisionOf(a.currency);
        };
        const fees = accountFees(details, { from, to: until(a, to), currency: a.currency, convert });
        unconverted += fees.unconverted;
        mixed ||= fees.mixed;
        if (!fees.reported) unknown.push(a.name);
        else sources.push({ name: a.name, amount: fees.total * factor });
        for (const key of Object.keys(totals)) totals[key] += fees[key] * factor;
        for (const h of fees.holdings) {
          holdings.set(h.name, (holdings.get(h.name) ?? 0) + h.amount * factor);
          identities.set(h.name, joinIdentity(identities.get(h.name), h));
        }
        for (const y of feesByYear(details, a.currency, convert)) {
          const before = years.get(y.year) ?? { amount: 0, unconverted: 0 };
          years.set(y.year, {
            amount: before.amount + y.amount * factor,
            unconverted: before.unconverted + y.unconverted,
          });
        }
      }
      return {
        currency,
        ...totals,
        share: value > 0 ? (totals.total / value) * 100 : null,
        sources: sources.sort((a, b) => b.amount - a.amount),
        holdings: [...holdings]
          .map(([name, amount]) => feeRow(name, amount, identities.get(name)))
          .sort((a, b) => b.amount - a.amount)
          .slice(0, 5),
        years: [...years].map(([year, sum]) => ({ year, ...sum })).sort((a, b) => a.year.localeCompare(b.year)),
        unknown,
        mixed,
        // Fees in a currency with no exchange rate: left out of the totals, and said so.
        unconverted,
      };
    },
    /**
     * Positions closed in the period (shared/investments/journal.mjs), converted to `currency` at today's rate and counted at the
     * share owned. `notes`: the person's notes and tags, for the results by tag.
     */
    journal({ from, to, accountId, currency = 'EUR', rates = null, notes = null }) {
      const scale = 10 ** precisionOf(currency);
      const rows = [];
      const unknown = [];
      for (const a of chosenAccounts(accountId, from || ALL_TIME)) {
        const details = detailsFor(a);
        if (!details?.trades?.length) continue;
        const end = until(a, to);
        for (const trade of details.trades) {
          const day = String(trade.closedAt ?? '').slice(0, 10);
          if (!day || (from && day < from) || (end && day > end)) continue;
          const minor = trade.pnl == null ? null : inAccount(trade.pnl, trade.currency ?? a.currency, currency, rates);
          if (trade.pnl != null && minor === null && !unknown.includes(a.name)) unknown.push(a.name);
          rows.push({
            name: trade.symbol || trade.name,
            closedAt: trade.closedAt,
            openedAt: trade.openedAt,
            result: minor === null ? null : (minor / scale) * shareOf(a),
            assetClass: assetClassOf(trade.assetClass, trade),
            account: a.name,
            accountId: a.id,
            tags: tagsForTrade(notes, {
              accountId: a.id,
              externalId: trade.externalId,
              holdingKey: identityInForce(trade, a.id),
              symbol: trade.symbol,
              derivative:
                Number(trade.leverage) > 1 ||
                ['CFD', 'Option', 'Future'].includes(trade.sourceAssetClass || assetClassOf(trade.assetClass, trade)),
            }),
          });
        }
      }
      return { currency, ...tradeJournal(rows), unknown };
    },
    /** Closed positions whose price can be followed after the sale: long, unleveraged shares, funds and coins. */
    sales({ from, to, accountId }) {
      const rows = [];
      for (const a of chosenAccounts(accountId, from || ALL_TIME)) {
        const details = detailsFor(a);
        const end = until(a, to);
        // The other saved records of a symbol may give the ISIN or listing its closed trade leaves out.
        const named = Map.groupBy([...(details?.activities ?? []), ...(details?.positions ?? [])], row => row.symbol);
        for (const trade of details?.trades ?? []) {
          const day = String(trade.closedAt ?? '').slice(0, 10);
          if (!day || (from && day < from) || (end && day > end) || !trade.symbol) continue;
          // Only a source-stated share, fund or coin: a metal's or index's symbol (GOLD, SPX500) could match another
          // security, and an unknown class ("Other") is not taken for a share.
          const said = [trade.sourceAssetClass, trade.assetClass].filter(
            word => typeof word === 'string' && word.trim(),
          );
          const kinds = said.map(word => knownAssetClass(word, trade));
          if (!kinds.length) continue;
          const share = a.kind !== 'Crypto' && kinds.every(kind => ['Stock', 'ETF', 'Fund'].includes(kind));
          // A coin's own letters (BTC) could name a share somewhere, so it is followed as its market against the
          // currency it was sold for (BTC-EUR), and only when its symbol is plain letters and digits.
          const coin = kinds.every(kind => kind === 'Crypto') && /^[A-Za-z0-9]{2,10}$/.test(trade.symbol);
          if (!share && !coin) continue;
          if (trade.direction === 'Short' || Number(trade.leverage) > 1) continue;
          // The quote currency names the listing; a broker may report results in the account's own.
          const currency = trade.quoteCurrency ?? trade.currency ?? a.currency;
          // A coin sold for another coin, or for no known currency, has no such market to follow.
          if (coin && !Object.hasOwn(currencies, currency)) continue;
          // Coins reuse letters, so the sale price (when given) is checked against that day's close before use.
          const soldFor = coin ? Number(trade.closePrice) : NaN;
          rows.push({
            // The account it was sold from: a fund priced by hand is followed by that account's own typed prices.
            accountId: a.id,
            name: trade.name || trade.symbol,
            symbol: coin ? `${trade.symbol.toUpperCase()}-${currency}` : trade.symbol,
            // The coin itself, not its market: that symbol only finds prices.
            logo: logoIdentity(
              coin ? trade.symbol.toUpperCase() : trade.symbol,
              [trade, ...(named.get(trade.symbol) ?? [])],
              a.kind,
            ),
            currency,
            soldOn: day,
            ...(Number.isFinite(soldFor) && soldFor > 0 ? { soldFor } : {}),
          });
        }
      }
      return rows;
    },
    history(input) {
      // Without an account: the activity of every investment source together, each row saying where it is from.
      if (!input.accountId && input.kind === 'activity') {
        const activities = chosenAccounts().flatMap(a =>
          (detailsFor(a)?.activities ?? []).map(row => ({ ...row, accountId: a.id, accountName: a.name })),
        );
        const kinds = Array.isArray(input.kinds) ? new Set(input.kinds.map(String)) : null;
        const sources = Array.isArray(input.accountIds) ? new Set(input.accountIds.map(String)) : null;
        const filtered = activities.filter(
          row => (!kinds || kinds.has(row.kind)) && (!sources || sources.has(row.accountId)),
        );
        return historyPage({ activities: filtered }, { ...input, group: 'all', sort: input.sort || 'date-desc' });
      }
      const chosen = account(input.accountId);
      const details = detailsFor(chosen);
      if (!details) return { total: 0, page: 0, pages: 1, rows: [] };
      return historyPage(details, { ...input, currency: chosen.currency });
    },
  };
}
