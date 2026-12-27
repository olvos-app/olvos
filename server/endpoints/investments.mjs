// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Investments: holdings, instruments, allocation, limits, risk, returns, dividends, fees, lots and the journal.
import { currencies } from '../../shared/core/domain.mjs';
import { addDays, localDate } from '../../shared/core/period.mjs';
import { afterSale, benchmarkFrom, followedSales, neededFrom, salesOf } from '../../shared/investments/aftersale.mjs';
import { benchmarkIn } from '../../shared/investments/returns.mjs';
import { currentViewer } from '../access/viewer.mjs';
import { fundOverlap } from '../investments/fundoverlap.mjs';
import { fail } from '../lib/errors.mjs';
import { pricesAllowed } from '../markets/prices.mjs';

// A week early, so a first day without published rates (a bank holiday) still has the last rate before it.
const ratesFrom = day => addDays(day, -7);

/** @param {import('../services.mjs').Services} services */
export function investmentsEndpoints({
  allocation,
  analytics,
  classifications,
  config,
  derivedHistory,
  fx,
  latestRates,
  holdingKeys,
  holdingNotes,
  instruments,
  limits,
  lots,
  netWorthChanges,
  pastRates,
  providerFacts,
  rules,
  sources,
  store,
  strategies,
}) {
  const member = () => currentViewer()?.role === 'member';
  return {
    get: {
      // Shared lists, keyed by instrument: a member sees only what is kept for holdings they can see, so they never
      // learn what someone else holds.
      '/api/instruments': () => {
        const data = instruments.get();
        if (!member()) return data;
        const { facts } = analytics.visibleKeys();
        const { revision: _revision, ...rest } = data;
        return { ...rest, entries: Object.fromEntries(Object.entries(data.entries).filter(([key]) => facts.has(key))) };
      },
      '/api/classifications': () => {
        const data = classifications.get();
        if (!member()) return data;
        const { groups } = analytics.visibleKeys();
        const { revision: _revision, ...rest } = data;
        return {
          ...rest,
          assignments: Object.fromEntries(Object.entries(data.assignments).filter(([key]) => groups.has(key))),
        };
      },
      '/api/allocation': query => allocation.shown(query.get('dimension') || 'assetClass'),
      '/api/allocation/strategies': query => strategies.get({ dimension: query.get('dimension') || 'assetClass' }),
      '/api/limits': async () => limits.list({ rates: await latestRates() }),
      '/api/risk/rules': () => rules.get(),
      '/api/holdings/notes': () => holdingNotes.list(),
      '/api/funds/overlap': () => {
        // Looked-up lines count only for the ISIN they were read for; saved holdings always stand.
        const isins = analytics.fundIsins();
        const readFor = providerFacts.readFor();
        const lines = Object.fromEntries(
          Object.entries(providerFacts.lines()).filter(
            ([key]) => !Object.hasOwn(readFor, key) || !Object.hasOwn(isins, key) || readFor[key] === isins[key],
          ),
        );
        return fundOverlap(
          { ...lines, ...analytics.savedFundLines() },
          analytics.heldFunds(),
          analytics.isinsHeldOtherwise(),
        );
      },
    },
    post: {
      // With `reporting`, each charted day's rates come too, so the browser converts that day at its own rate whatever
      // period the rest of the page reads (never today's rate for a past day).
      '/api/investment-history/derived': async input => {
        const result = derivedHistory.get(input);
        const reporting = input?.reporting;
        if (typeof reporting !== 'string' || !/^[A-Z]{3}$/.test(reporting) || !result.series?.length) return result;
        // Rates are an extra: if they can't be read, the history still comes, drawn at today's rates and said so.
        const ratesOn = await pastRates(reporting, { strict: true }).catch(() => undefined);
        return ratesOn
          ? { ...result, fx: Object.fromEntries(result.series.map(point => [point.date, ratesOn(point.date)])) }
          : result;
      },
      '/api/lots': input => lots.get(input),
      '/api/instruments/save': input => holdingKeys.follow(() => instruments.save(input)),
      '/api/classifications/save': input => classifications.save(input),
      '/api/instruments/undo': input => holdingKeys.followUndo(() => instruments.undo(input)),
      '/api/allocation/save': input => allocation.save(input),
      '/api/allocation/strategies/save': input => strategies.save(input),
      '/api/allocation/strategies/remove': input => strategies.remove(input),
      '/api/allocation/strategies/use': input => strategies.use(input),
      '/api/limits/save': input => limits.save(input),
      '/api/risk/rules': input => rules.save(input),
      '/api/limits/remove': input => limits.remove(input),
      '/api/holdings/entries': () => ({ entries: sources.holdings.entries(), pots: sources.holdings.pots() }),
      '/api/holdings/add': input => sources.holdings.add(input),
      '/api/holdings/remove': input => sources.holdings.remove(input),
      '/api/holdings/move/preview': input => sources.holdings.movePreview(input),
      '/api/holdings/move': input => sources.holdings.move(input),
      '/api/holdings/prices': () => ({ prices: sources.holdings.prices() }),
      '/api/holdings/price': input => sources.holdings.setPrice(input),
      // A link's address can carry a key in its query: a member, who can't change links, sees only the site it comes
      // from, and only the links of holdings they can see.
      '/api/holdings/feeds': () => {
        if (!member()) return { feeds: sources.priceFeeds.list() };
        const held = new Set(sources.holdings.entries().map(entry => `${entry.currency}:${entry.symbol}`));
        return {
          feeds: sources.priceFeeds
            .list()
            .filter(f => held.has(`${f.currency}:${f.symbol}`))
            .map(f => ({ ...f, feed: { ...f.feed, url: new URL(f.feed.url).origin } })),
        };
      },
      '/api/holdings/feed/save': input => sources.priceFeeds.save(input),
      '/api/holdings/feed/test': input => {
        if (!pricesAllowed(config, store)) throw fail('Prices are turned off.');
        return sources.priceFeeds.test(input);
      },
      '/api/holdings/feed/check': input => {
        if (!pricesAllowed(config, store)) throw fail('Prices are turned off.');
        return sources.priceFeeds.check(input);
      },
      '/api/insights': async input => {
        const ratesOn = await pastRates(input.currency || 'EUR');
        const insights = analytics.insights({ ...input, ratesOn: ratesOn ?? null });
        if (!ratesOn) return insights;
        // The rates of each charted day, so the browser can convert history the way the server does.
        const dates = new Set(
          [...Object.values(insights.accounts), ...Object.values(insights.cash ?? {})].flatMap(a =>
            a.series.map(p => p.date),
          ),
        );
        for (const account of store.accounts().accounts) for (const v of account.valuations ?? []) dates.add(v.date);
        return { ...insights, fx: Object.fromEntries([...dates].map(date => [date, ratesOn(date)])) };
      },
      // Why net worth changed between the chart's two days: movements by account and money put into investments.
      '/api/networth/changes': async input =>
        netWorthChanges.changes({
          ...input,
          rates: (await latestRates()) ?? null,
          ratesOn: (await pastRates(input.currency || 'EUR')) ?? null,
        }),
      '/api/history': async input => analytics.history({ ...input, rates: await latestRates() }),
      '/api/returns': async input =>
        analytics.returns({
          ...input,
          rates: await latestRates(),
          ratesOn: (await pastRates(input.currency || 'EUR')) ?? null,
        }),
      '/api/contributions': async input =>
        analytics.contributions({
          ...input,
          rates: await latestRates(),
          closeOn: sources.closeOn,
        }),
      // In the reporting currency at each day's rate, so it compares like with like; in its own when rates are missing.
      '/api/benchmark': async input => {
        const result = sources.benchmark(input);
        const own = input.currency ?? 'USD';
        const reporting = input.reporting;
        if (result.status !== 'ready' || !reporting || reporting === own || !Object.hasOwn(currencies, reporting)) {
          return { ...result, currency: own };
        }
        const ratesOn = await fx
          .history?.([own, reporting], ratesFrom(result.rows[0].date), { strict: true })
          .catch(() => null);
        // Every day converted, or none: a gap would compare a shorter stretch than the portfolio's.
        const rows = ratesOn ? benchmarkIn(result.rows, own, reporting, ratesOn) : null;
        return rows ? { ...result, rows, currency: reporting } : { ...result, currency: own };
      },
      '/api/dividends': async input => analytics.dividends({ ...input, rates: await latestRates() }),
      // Deposits in another currency convert at their day's rate, as in returns, so both draw the same series.
      '/api/risk': async input =>
        analytics.risk({
          ...input,
          rates: await latestRates(),
          ratesOn: (await pastRates(input.currency || 'EUR')) ?? null,
        }),
      '/api/fees': async input => analytics.fees({ ...input, rates: await latestRates() }),
      // What the price did after each sale in the period (long, unleveraged positions), from saved daily closes.
      '/api/journal/after': async input => {
        // `symbols`: only the sales of a holding's listings (its own page), in every account.
        const sales = salesOf(analytics.sales(input ?? {}), input?.symbols);
        const today = localDate();
        const followed = followedSales(sales, today).followed;
        // History is asked for the sales that will be shown, all of them before any fetch starts.
        sources.trackSales(followed, neededFrom);
        // The benchmark's move after each sale, in the sale's currency at each day's rate (as /api/benchmark does), so
        // both moves count the exchange rate alike. A currency missing any day's rate leaves its sales uncompared.
        const from = input?.benchmark ? benchmarkFrom(sales, today) : null;
        let benchmark = null;
        if (from) {
          try {
            const own = input.benchmark.currency ?? 'USD';
            const read = sources.benchmark({
              symbol: input.benchmark.symbol,
              currency: own,
              from,
              to: addDays(today, -1),
              whole: true,
            });
            if (read.status !== 'ready') {
              benchmark = { status: read.status, byCurrency: {} };
            } else {
              const byCurrency = {};
              for (const currency of new Set(followed.map(sale => sale.currency))) {
                if (currency === own) {
                  byCurrency[currency] = read.rows;
                } else {
                  const ratesOn = await fx
                    .history?.([own, currency], ratesFrom(read.rows[0].date), { strict: true })
                    .catch(() => null);
                  byCurrency[currency] = ratesOn ? benchmarkIn(read.rows, own, currency, ratesOn) : null;
                }
              }
              benchmark = { status: 'ready', byCurrency };
            }
          } catch {
            benchmark = { status: 'missing', byCurrency: {} };
          }
        }
        return afterSale({
          sales,
          prices: (sale, from, to) => sources.pricesAfterSale(sale, from, to),
          today,
          benchmark,
        });
      },
      '/api/journal': async input =>
        analytics.journal({
          ...input,
          rates: await latestRates(),
          notes: holdingNotes.list(),
        }),
      '/api/holdings/notes/save': input => holdingNotes.save(input),
    },
  };
}
