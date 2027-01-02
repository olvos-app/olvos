// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The server's services, built once and shared by every endpoint and background job.

import { countedTransactions } from '../shared/accounts/accountstatus.mjs';
import { PREFERENCES_KEY } from '../shared/app/preferences.mjs';
import { SYNC_INTERVALS } from '../shared/app/sourcehealth.mjs';
import { keptSplit, usualOf } from '../shared/cashflow/monthplan.mjs';
import { currencies, metrics, ownedTransactions } from '../shared/core/domain.mjs';
import { localDate, monthEnd } from '../shared/core/period.mjs';
import { monthsBack, planFollowed } from '../shared/planning/planfollowed.mjs';
import { createAgreement } from './access/agreement.mjs';
import { createAuth } from './access/auth.mjs';
import { createBeneficiaries } from './access/beneficiaries.mjs';
import { createOidc } from './access/oidc.mjs';
import { asServer, viewerKey } from './access/viewer.mjs';
import { createTimelineNotes } from './accounts/timelinenotes.mjs';
import { createValuations } from './accounts/valuations.mjs';
import { createApi } from './assistant/api.mjs';
import { createAssistant } from './assistant/assistant.mjs';
import { createMcp } from './assistant/mcp.mjs';
import { createReadTools } from './assistant/readtools.mjs';
import { createSignalChat } from './assistant/signalchat.mjs';
import { createAutoCategory } from './cashflow/autocategory.mjs';
import { createCategorization, isOpen } from './cashflow/categorization.mjs';
import { cashForecast, cashRunway } from './cashflow/forecast.mjs';
import { learnPrefixes } from './cashflow/merchants.mjs';
import { createMonthReview, unusualCategories } from './cashflow/monthreview.mjs';
import { withoutOneOffs } from './cashflow/oneoffs.mjs';
import { createReceipts } from './cashflow/receipts.mjs';
import { createReports } from './cashflow/reports.mjs';
import { categoryChanges } from './cashflow/spending.mjs';
import { connectors } from './connectors/index.mjs';
import { createFigures } from './figures.mjs';
import { createClassifications } from './investments/classifications.mjs';
import { createDerivedHistory } from './investments/derivedhistory.mjs';
import { createHoldingKeys } from './investments/holdingkeys.mjs';
import { createHoldingNotes } from './investments/holdingnotes.mjs';
import { createInstruments } from './investments/instruments.mjs';
import { createLots } from './investments/lots.mjs';
import { createProviderFacts } from './investments/providerfacts.mjs';
import { createRules } from './investments/rules.mjs';
import { createStrategies } from './investments/strategies.mjs';
import { createTax } from './investments/tax.mjs';
import { fail } from './lib/errors.mjs';
import { createLive } from './markets/live.mjs';
import { createLogos } from './markets/logos.mjs';
import { createMarkets } from './markets/markets.mjs';
import { createNews } from './markets/news.mjs';
import { pricesAllowed, switchedOn } from './markets/prices.mjs';
import { createProviders } from './markets/providers.mjs';
import { createWatchlist } from './markets/watchlist.mjs';
import {
  alertInputs,
  alertWanted,
  createAlerts,
  followedListings,
  heldItems,
  householdAlerts,
  newsWanted,
  resolveHeld,
} from './operations/alerts.mjs';
import { createDataHealth } from './operations/datahealth.mjs';
import { createInbox } from './operations/inbox.mjs';
import { createNotifications } from './operations/notifications.mjs';
import { createSignalWatch } from './operations/signalwatch.mjs';
import { createUpdateCheck } from './operations/updates.mjs';
import { VERSION } from './operations/useragent.mjs';
import { wording } from './operations/wording.mjs';
import { createDecisions } from './planning/decisions.mjs';
import { createLifeEvents } from './planning/lifeevents.mjs';
import { createMarketYears } from './planning/marketyears.mjs';
import { depositRoute } from './planning/monthlyplan.mjs';
import { createPlanningProfile } from './planning/planningprofile.mjs';
import { createPlanningScenarios } from './planning/planningscenarios.mjs';
import { createProjection } from './planning/projection.mjs';
import { createScheduler, DEFAULT_SYNC } from './scheduler.mjs';
import { createImporter } from './sources/fileimport.mjs';
import { createHandEntry } from './sources/handentry.mjs';
import { createStatements } from './sources/statements.mjs';
import { createBackups } from './storage/backup.mjs';
import { createChanges } from './storage/changes.mjs';
import { createReadCache } from './storage/readcache.mjs';
import { createScheduledBackups } from './storage/scheduledbackups.mjs';
import { createWorkspaceEdits } from './storage/workspaceedits.mjs';

/**
 * Builds every service the server answers with, once per server. Endpoints (server/endpoints/) take what they need
 * from the returned object; the handler keeps only the HTTP pipeline.
 * @typedef {ReturnType<typeof createServices>} Services
 */
export function createServices(
  store,
  {
    sources,
    fx,
    config,
    logger,
    meter,
    markets: marketsOption = null,
    live: liveOption = null,
    providers: providersOption = null,
    newsFetch = fetch,
    assistant: assistantOption = null,
    marketYears: marketYearsOption = null,
    oidc: oidcOptions,
    notifications: notificationOptions,
    signalChat: signalChatOption = {},
  },
) {
  // The address people open Olvos at (OLVOS_URL); defaults to this machine.
  const appUrl = req => config.appUrl || `http://127.0.0.1:${req.socket?.localPort || 5173}`;

  // Optional sign-in (OLVOS_PASSWORD, OLVOS_2FA): see auth.mjs.
  const auth = createAuth(store, config);
  // Household members sign in with their own password, so it needs password sign-in on the server.
  const passwordSignIn = Boolean(config.password) && !config.oidc?.only;
  const household = () => ({
    available: auth.enabled && passwordSignIn,
    people: [{ id: 'admin', name: null, role: 'admin', joined: true }, ...auth.people.list()],
  });
  const figures = createFigures(store, {
    // Only an importer that brings dated deposits is a way to them (a holdings list isn't).
    deposits: account => depositRoute(connectors.get(account.source?.providerId)),
  });
  const { analytics, recurring, budgets, goals, limits, snapshots, events } = figures;
  const { allocation, plannedTransfers, netWorthChanges, monthlyPlan } = figures;
  // Whatever answers outside the app's own pages gets this read-only face, never the services themselves.
  const readTools = createReadTools(store, figures, { closeOn: sources?.closeOn });
  const mcp = createMcp(store, config, readTools);
  const rest = createApi(store, config, readTools);
  const oidc = createOidc(config, auth, logger, oidcOptions);

  // Logos: on unless the server forbids it (OLVOS_LOGOS=off) or the user turned them off in Settings.
  const logosAllowed = () => config.logos !== false && switchedOn(store, 'logos');
  const logos = createLogos(store, { enabled: logosAllowed });

  const categories = createCategorization(store);
  // A card's rows read the other way round (server/sources/cardrows.mjs) start again from their new kind: categorise them.
  store.onReoriented = () => categories.apply();
  const strategies = createStrategies(store, allocation);
  // Past amounts convert at the rate of their day. Everything looking ahead (forecasts, budgets) keeps today's.
  // Which currencies and from which day are worked out once per data change and viewer (a member sees fewer
  // accounts): that reads every account's history.
  // The rates themselves are asked for each time, so a newer day is still fetched behind an unchanged workspace.
  let rateNeeds = { revision: null, codes: [], from: '' };
  /** `strict`: a day before a currency's first stored rate has no rate for it, rather than the earliest one. */
  async function pastRates(currency, { strict = false } = {}) {
    if (!Object.hasOwn(currencies, currency)) throw fail('Choose a supported currency.');
    if (!fx.history) return undefined;
    const revision = `${store.dataRevision()}\n${viewerKey()}`;
    if (rateNeeds.revision !== revision) {
      const { accounts } = store.accounts();
      const dates = store.transactions.all().map(t => t.date);
      const steps = accounts.flatMap(a => a.valuations?.map(v => v.date) ?? []);
      const first = analytics.firstBalanceDate();
      const from = [...dates, ...steps, ...(first ? [first] : [])].sort()[0] ?? `${localDate().slice(0, 7)}-01`;
      rateNeeds = { revision, codes: [...accounts.map(a => a.currency), ...analytics.movementCurrencies()], from };
    }
    // Kept for this read: while it waits, another person's read can replace the shared one with theirs.
    const needs = rateNeeds;
    const codes = [...needs.codes, currency];
    // The figures read today's rates as kept: on a new server the first answer waits for them, or it would say
    // realised gains and dividends in another currency are unknown until the page is opened again.
    if (!fx.saved?.() && codes.some(code => code !== 'EUR')) await fx.latest().catch(() => {});
    return (await fx.history(codes, needs.from, { strict })) ?? undefined;
  }
  const reports = createReports(store);
  const valuations = createValuations(store);
  const importer = createImporter(store, categories, fx);
  try {
    categories.apply(); // existing transactions, e.g. after an upgrade or new merchant data
  } catch (error) {
    // Saved rules that can't be used leave the categories as they were, never the server stopped.
    logger.error('categories_not_applied', { error });
  }

  const scheduler = createScheduler({
    store,
    sources,
    afterSync: () => categories.apply(),
    afterTick: async results => {
      // New transactions the rules couldn't sort: the person's AI provider, when one is set up (see autocategory.mjs).
      if (results.some(result => result.status === 'synced')) void autoCategory.run().catch(() => {});
      // Each on its own: a day's figures that couldn't be saved never stop the backup.
      const force = results.some(result => ['synced', 'error', 'repriced'].includes(result.status));
      for (const work of [
        () => snapshots.capture(),
        () => scheduled.run(),
        () => beneficiaries.tick(),
        () => notifications.tick({ force }),
      ]) {
        try {
          await work();
        } catch (error) {
          meter.backgroundFailure();
          logger.warn('background_work_failed', { error });
        }
      }
    },
    report: outcome => {
      meter.sync(outcome);
      logger.info('source_synced', outcome);
    },
    log: (event, fields) => {
      meter.backgroundFailure();
      logger.warn(event, fields);
    },
  });

  const backups = createBackups(store, { log: (event, fields) => logger.warn(event, fields) });
  const scheduled = createScheduledBackups({
    store,
    backups,
    options: config.backup,
    dir: config.backup?.dir ?? config.backupDir,
    // Test restores are unencrypted copies: next to the live data, never on a backup disk that may be synced.
    scratch: config.dataDir,
    log: (event, error) => {
      if (error) {
        meter.backgroundFailure();
        logger.warn(event, { error });
      } else {
        logger.info(event);
      }
    },
  });
  const statements = createStatements(store);
  const alerts = createAlerts(store, {
    inputs: alertInputs(store, {
      budgets,
      recurring,
      limits,
      analytics,
      sources,
      nextSync: connection => scheduler.nextSync(connection),
      tones: () => news.tones(),
      signals: () => signalWatch.kept(),
    }),
  });
  const notifications = createNotifications(store, {
    ...notificationOptions,
    alerts: householdAlerts(alerts),
    channels: config.notificationChannels,
    appUrl: config.notificationUrl,
    log: (event, fields) => logger.warn(event, fields),
  });
  // Beneficiaries (docs/beneficiaries.md): their notices reach every channel, in the household's language, never
  // amounts. A member's say whose they are, since the channels are the household's.
  const NOTICES = {
    requested: [
      'Someone asked to read your summary',
      '{{name}} used their release code. It opens on {{date}} unless you stop it.',
    ],
    reminder: ['Your summary opens soon', 'It opens for {{name}} on {{date}} unless you stop it in Olvos.'],
    idle: [
      'Olvos hasn’t seen you for a while',
      'Open Olvos within {{days}} days, or the wait for your beneficiaries starts on {{date}}.',
    ],
    refused: ['A wrong release code was tried', 'Someone tried a release code Olvos doesn’t know. Nothing was shown.'],
  };
  const beneficiaries = createBeneficiaries(store, {
    signInOn: () => Boolean(auth.enabled),
    members: () => auth.people.list(),
    tools: readTools,
    announce: (kind, values) => {
      const t = wording(store.cache.get(PREFERENCES_KEY)?.values?.['olvos-language'] ?? 'en', 'settings');
      const at = values.opensAt ?? values.startsAt;
      const filled = { name: values.name, days: values.days, date: at ? localDate(new Date(at)) : '' };
      const [title, message] = NOTICES[kind];
      const heading = t(`beneficiaries.notice.${kind}.title`, filled, title);
      return notifications.announce({
        title: values.holder
          ? t('beneficiaries.notice.whose', { name: values.holder, title: heading }, `${values.holder}: ${heading}`)
          : heading,
        message: t(
          `beneficiaries.notice.${kind}.message`,
          filled,
          message.replace(/\{\{(\w+)\}\}/g, (_, k) => String(filled[k] ?? '')),
        ),
        route: '/#/settings/beneficiaries',
      });
    },
  });
  const instruments = createInstruments(store);
  const classifications = createClassifications(store);
  const markets = marketsOption ?? createMarkets(store, { enabled: () => pricesAllowed(config, store) });
  const live = liveOption ?? createLive({ enabled: () => pricesAllowed(config, store) });
  // Past markets for Retirement: read only when outside data is allowed, like prices.
  const marketYears = marketYearsOption ?? createMarketYears(store, { enabled: () => pricesAllowed(config, store) });
  const providers = providersOption ?? createProviders(store);
  const assistant = assistantOption ?? createAssistant(store, { tools: readTools });
  // Questions from Signal, through the person's own bridge (OLVOS_SIGNAL_*); read by server/index.mjs every few seconds.
  const signalChat = createSignalChat(store, {
    channel: config.signal ?? null,
    assistant,
    ...signalChatOption,
    log: (event, fields) => logger.warn(event, fields),
  });
  const autoCategory = createAutoCategory({ store, categories, assistant });
  const handEntry = createHandEntry(store, categories);
  const receipts = createReceipts(store, { assistant, logger });
  // What each listing's signals were when last worked out, kept for the signals alert.
  const signalWatch = createSignalWatch(store, { enabled: () => pricesAllowed(config, store) });
  // Headlines and sentiment from the news providers that are on, added to a listing's details.
  const news = createNews(store, {
    providers,
    assistant,
    fetchImpl: newsFetch,
    enabled: () => pricesAllowed(config, store),
  });
  const planningProfile = createPlanningProfile(store);
  const planningScenarios = createPlanningScenarios(store);
  const timelineNotes = createTimelineNotes(store);
  const projection = createProjection(store);
  const lifeEvents = createLifeEvents(store);
  const updates = createUpdateCheck(store, { enabled: config.updateCheck === true, current: VERSION });
  const derivedHistory = createDerivedHistory(store);
  const rules = createRules(store);
  const watchlist = createWatchlist(store);
  const holdingNotes = createHoldingNotes(store);
  const holdingKeys = createHoldingKeys(store, analytics);
  const lots = createLots(store);
  const tax = createTax(store, { fx, connectors });
  const dataHealth = createDataHealth(store, { categories, analytics, lots, fx, nextSync: scheduler.nextSync });
  // Today's cash as the forecast and runway see it, 90 days out: what a decision is weighed against.
  const cashNow = async ({ currency, today }) => {
    const meta = store.accounts();
    const rates = (await fx.latest().catch(() => null))?.rates;
    const transactions = store.transactions.all();
    const items = recurring.current({ transactions, accounts: meta.accounts, currency, rates, today });
    return {
      forecast: cashForecast({
        meta,
        transactions,
        recurring: items,
        corrections: recurring.saved(),
        planned: plannedTransfers.prune({ today }),
        currency,
        rates,
        today,
        days: 90,
      }),
      runway: cashRunway({ meta, transactions, recurring: items, currency, rates, today }),
    };
  };
  const decisions = createDecisions(store, { cashNow });
  const agreement = createAgreement(store, { household });
  const inbox = createInbox(store, { categories, dataHealth, fx, recurring, decisions, beneficiaries, agreement });
  const changes = createChanges(store, { logger });
  // Categories far above usual in a month, against the three months before (as cash flow compares them), and only
  // once the history reaches back over them.
  const unusual = (from, to, currency, rates, day) => {
    const { accounts } = store.accounts();
    const all = ownedTransactions(store.transactions.all(), accounts);
    const since = all.reduce((first, t) => (t.date < first ? t.date : first), '9999-12-31');
    return unusualCategories(categoryChanges(all, accounts, { from, to, currency, rates, today: day }), { since });
  };
  // A month as the cash flow page counts it, for the monthly review.
  const monthReview = createMonthReview(store, {
    health: currency => dataHealth.get({ currency }),
    async month(month, currency, day, { plan = false } = {}) {
      const [from, to] = [`${month}-01`, monthEnd(month)];
      const rates = (await fx.latest().catch(() => null))?.rates;
      const rows = store.transactions.inRange({ from, to });
      const summary = metrics(
        { ...store.accounts(), transactions: rows },
        { start: from, end: to },
        { currency, rates, ratesOn: await pastRates(currency), purchaseOf: id => store.transactions.get(id) },
      );
      // The transactions the figures count (none from a hidden account, a closed one's only up to its last day):
      // the count, what is unsorted and what a review looked at are the same ones.
      const counted = summary.transactions;
      return {
        figures: { income: summary.income, spending: summary.spending, saved: summary.saved, count: counted.length },
        // Beside the figures, never in them, and never part of what a review records.
        pending: summary.pending,
        // Unsorted as the sorting inbox means it, so the step never asks for what its own link can't show.
        uncategorized: counted.filter(isOpen).length,
        // As stored (whole amounts), so a review's record of them only changes when they do.
        rows: countedTransactions(rows, store.accounts().accounts),
        // Against the three months before, as the cash flow page compares them.
        unusual: unusual(from, to, currency, rates, day),
        ...(plan ? { plan: await planned(month, currency, rates, summary, rows) } : {}),
      };
    },
  });
  /**
   * The month against what was planned: kept against a usual month (the three before, one-offs left out), the
   * budgets, and the investment plan. Each is null when there is nothing to compare it with.
   */
  async function planned(month, currency, rates, summary, rows) {
    const options = {
      currency,
      rates,
      ratesOn: await pastRates(currency),
      purchaseOf: id => store.transactions.get(id),
      leaveOut: true,
    };
    const meta = store.accounts();
    // A one-off's refund goes with it, so regular spending isn't made smaller by money back on a one-off.
    const regularOnly = list =>
      withoutOneOffs(list).filter(t => !(t.refundOf && store.transactions.get(t.refundOf)?.reviewed === 'oneoff'));
    const regular = metrics(
      { ...meta, transactions: regularOnly(rows) },
      { start: `${month}-01`, end: monthEnd(month) },
      options,
    );
    const before = monthsBack(month, 4).slice(0, 3);
    // Only once the history reaches back over all three months: a month it starts partway through isn't a usual one.
    const since = ownedTransactions(store.transactions.all(), meta.accounts).reduce(
      (first, t) => (t.date < first ? t.date : first),
      '9999-12-31',
    );
    const earlier = store.transactions.inRange({ from: `${before[0]}-01`, to: monthEnd(before[2]) });
    const usual =
      since > `${before[0]}-01`
        ? null
        : usualOf(
            before.map(m => {
              const figures = metrics(
                { ...meta, transactions: regularOnly(earlier) },
                { start: `${m}-01`, end: monthEnd(m) },
                options,
              );
              return figures.unconverted
                ? null
                : { income: figures.income, spending: figures.spending, count: figures.transactions.length };
            }),
          );
    const known = figures => (figures.unconverted ? null : figures);
    const kept = keptSplit({ all: known(summary) ?? {}, regular: known(regular), usual });
    let budget = null;
    try {
      const status = budgets.status({ month, currency, rates });
      if (status.items.length) {
        // A purchase or a budget that can't be worked out leaves the comparison unknown, never a partial sum.
        const unknown =
          status.limit === null || (status.unconverted ?? 0) > 0 || status.items.some(item => item.state === 'unknown');
        budget = unknown
          ? { unknown: true }
          : {
              limit: status.limit,
              spent: Math.round(status.spent * 100) / 100,
              over: status.items.filter(item => item.state === 'over').map(item => item.category),
            };
      }
    } catch {
      budget = null;
    }
    let investing = null;
    try {
      const followed = planFollowed(monthlyPlan.actual({ month }).monthResult);
      if (followed.checks) investing = followed;
    } catch {
      investing = null;
    }
    return { kept, budgets: budget, investing };
  }
  /** Today's exchange rates, or undefined when none can be read: figures that need one then say they don't know. */
  const latestRates = async () => (await fx.latest().catch(() => null))?.rates;
  const workspaceEdits = createWorkspaceEdits(store);

  const workspace = () => ({ ...store.accounts(), transactionCount: store.transactions.count() });
  // A person clicked something in the app: lets banks skip their background-read limits.
  const psu = req => ({
    userAgent: req.headers['user-agent'] || null,
    acceptLanguage: req.headers['accept-language'] || null,
    ip: auth.clientOf(req) || null,
  });

  const settings = () => store.cache.get('settings') || {};
  // Where providers send the user back after sign-in: this machine, or a configured public https address for
  // providers that require one (an ngrok domain or a static bounce page).
  const localCallback = req => `${appUrl(req)}/api/sources/callback`;
  const redirectUrl = req => settings().redirectUrl || localCallback(req);
  const publicSettings = () => ({
    // Backups are on this page too, so it opens and says so, rather than being refused.
    ...(store.cache.unreadable('settings') ? { unreadable: true } : {}),
    redirectUrl: settings().redirectUrl || null,
    logos: logosAllowed(),
    logosForcedOff: config.logos === false,
    prices: pricesAllowed(config, store),
    pricesForcedOff: config.prices === false,
    priceHistory: sources.priceSummary?.() ?? null,
    syncEvery: settings().syncEvery || DEFAULT_SYNC,
    backups: scheduled.status(),
    version: updates.status(),
  });
  /**
   * A restored return address that isn't this server's and wasn't in use here before is asked about once: it is often
   * the old server's, and the bank would refuse it or send the person there.
   */
  function checkRestoredReturn(req, before) {
    const { returnCheck: asked, ...restored } = settings();
    const to = restored.redirectUrl;
    const foreign = Boolean(to) && to !== before && to !== localCallback(req);
    if (foreign || asked) store.cache.put('settings', { ...restored, ...(foreign ? { returnCheck: true } : {}) });
  }
  async function saveSettings(input) {
    const value = String(input.redirectUrl ?? '').trim();
    if (value) {
      let url;
      try {
        url = new URL(value);
      } catch {
        throw fail('Enter a full address, e.g. https://example.ngrok-free.app/api/sources/callback');
      }
      if (url.protocol !== 'https:' || url.search || url.hash) {
        throw fail('Use an https address without ?query or #fragment.');
      }
    }
    const next = { ...settings() };
    if ('redirectUrl' in input) {
      next.redirectUrl = value || null;
      delete next.returnCheck;
    }
    if (typeof input.logos === 'boolean') next.logos = input.logos;
    const pricesChanged = typeof input.prices === 'boolean' && input.prices !== (settings().prices !== false);
    if (typeof input.prices === 'boolean') next.prices = input.prices;
    if (input.syncEvery !== undefined) {
      if (!SYNC_INTERVALS.includes(input.syncEvery)) {
        throw fail('Choose how often to sync.');
      }
      next.syncEvery = input.syncEvery;
    }
    store.cache.put('settings', next);
    // Revalue statement-based holdings now: at market when turned on, back at cost when turned off.
    if (pricesChanged) await sources.reprice?.({ maxAgeMs: 0, force: true }).catch(() => []);
    return publicSettings();
  }

  const afterImport = async result => {
    try {
      return await result;
    } finally {
      categories.apply();
      // What the rules and the merchant list couldn't sort goes to the person's AI provider, when one is set up: in
      // the background, since nobody is waiting for it, and quietly when the provider can't be reached.
      void autoCategory.run().catch(() => {});
      await notifications.tick({ force: true });
    }
  };

  const reads = createReadCache({ revision: store.dataRevision });
  // Each account's own generic leading words, learnt from all its descriptions once per database revision.
  let learnt = { revision: null, prefixes: new Map() };
  function merchantPrefixes() {
    const revision = store.dataRevision();
    if (learnt.revision !== revision) {
      const texts = new Map();
      // Each account's from its own rows, the same for anyone who can see it: learnt over every account, so the
      // first viewer to ask doesn't decide which accounts have them.
      for (const t of asServer(() => store.transactions.all())) {
        if (!texts.has(t.accountId)) texts.set(t.accountId, []);
        texts.get(t.accountId).push(t.counterparty || t.description || '');
      }
      learnt = { revision, prefixes: new Map([...texts].map(([id, list]) => [id, learnPrefixes(list)])) };
    }
    return learnt.prefixes;
  }
  // Facts from market data providers for held instruments nobody has described: run by server/index.mjs.
  const providerFacts = createProviderFacts(store, {
    yahooFacts: markets.facts,
    providers,
    enabled: () => pricesAllowed(config, store),
    // The same finding of a holding's listing that prices it day to day (by name and currency, kept a week).
    listings: async due => {
      const found = {};
      // Only a symbol one holding has: two holdings with the same symbol may be different companies on different
      // markets, and the finder answers by symbol. Those keep their own first guess.
      const symbols = due.map(h => (h.ticker ? h.ticker.toUpperCase() : null));
      const asked = due.filter((h, i) => symbols[i] && symbols.indexOf(symbols[i]) === symbols.lastIndexOf(symbols[i]));
      for (let i = 0; i < asked.length; i += 40) {
        const group = asked.slice(i, i + 40);
        const { listings, online } = await markets.held({
          items: group.map(h => ({ symbol: h.ticker, exchange: h.exchange, currency: h.currency, name: h.name })),
        });
        for (const h of group) {
          const listing = listings?.[h.ticker.toUpperCase()];
          // Found, or looked for and not there (null). Unreached, it says nothing either way.
          if (listing || (online && listing === null)) found[h.key] = listing;
        }
      }
      return found;
    },
  });
  const describeHoldings = async () => providerFacts.refresh(analytics.instrumentsToDescribe());
  // The followed listings, each holding's own listing found first (and kept), as on Markets: a broker's symbol is often
  // not the listing's. None once the workspace was erased or restored meanwhile.
  const listingsToRead = async () => {
    const generation = store.generation();
    const same = () => generation === store.generation();
    await resolveHeld(input => markets.held(input), heldItems(store, analytics, localDate()), same);
    return same() ? followedListings(store, analytics, localDate()) : null;
  };
  // Background news and signals for their alerts, each only while that alert is on, so no provider allowance is wasted.
  // Run by server/index.mjs.
  const readNews = async () => {
    const listings = newsWanted(alerts.settings(), notifications.settings()) && (await listingsToRead());
    return listings ? news.refresh(listings, input => markets.details(input)) : { read: 0 };
  };
  const readSignals = async () => {
    const listings = alertWanted('signal', alerts.settings(), notifications.settings()) && (await listingsToRead());
    return listings ? signalWatch.refresh(listings, input => markets.chart(input), localDate()) : { read: 0 };
  };
  return {
    store,
    sources,
    fx,
    latestRates,
    config,
    logger,
    appUrl,
    auth,
    passwordSignIn,
    household,
    readTools,
    mcp,
    rest,
    oidc,
    logos,
    categories,
    budgets,
    goals,
    events,
    allocation,
    strategies,
    monthlyPlan,
    recurring,
    pastRates,
    netWorthChanges,
    reports,
    snapshots,
    valuations,
    importer,
    scheduler,
    backups,
    scheduled,
    statements,
    analytics,
    limits,
    alerts,
    notifications,
    beneficiaries,
    agreement,
    instruments,
    classifications,
    markets,
    live,
    providers,
    assistant,
    signalChat,
    autoCategory,
    handEntry,
    receipts,
    signalWatch,
    news,
    planningProfile,
    marketYears,
    planningScenarios,
    timelineNotes,
    plannedTransfers,
    projection,
    lifeEvents,
    updates,
    derivedHistory,
    rules,
    watchlist,
    holdingNotes,
    holdingKeys,
    lots,
    tax,
    dataHealth,
    inbox,
    changes,
    decisions,
    monthReview,
    workspaceEdits,
    workspace,
    psu,
    settings,
    localCallback,
    redirectUrl,
    publicSettings,
    saveSettings,
    checkRestoredReturn,
    afterImport,
    reads,
    merchantPrefixes,
    providerFacts,
    describeHoldings,
    readNews,
    readSignals,
  };
}
