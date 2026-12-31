// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Interface text catalogues (src/i18n/<language>/<area>.json), English as the fallback, other languages on demand.
// Only `common` ships in the first file; each area's English arrives via ./text/<area>.ts, imported where it is shown.
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import { midSentence } from '../../shared/core/text.mjs';
import { directionOf, inSentence, setDirection } from '../lib/direction.mjs';
import type accounts from './en/accounts.json';
import type activity from './en/activity.json';
import type addholding from './en/addholding.json';
import type alerts from './en/alerts.json';
import type allocation from './en/allocation.json';
import type assign from './en/assign.json';
import type assistant from './en/assistant.json';
import type auth from './en/auth.json';
import type backup from './en/backup.json';
import type budgets from './en/budgets.json';
import type cashflow from './en/cashflow.json';
import type catalogue from './en/catalogue.json';
import type category from './en/category.json';
import type changes from './en/changes.json';
import type chart from './en/chart.json';
import type classify from './en/classify.json';
import common from './en/common.json';
import type datastatus from './en/datastatus.json';
import type dividends from './en/dividends.json';
import type events from './en/events.json';
import type explain from './en/explain.json';
import type facts from './en/facts.json';
import type fees from './en/fees.json';
import type forecast from './en/forecast.json';
import type goals from './en/goals.json';
import type health from './en/health.json';
import type holding from './en/holding.json';
import type importFile from './en/import.json';
import type inbox from './en/inbox.json';
import type insights from './en/insights.json';
import type investments from './en/investments.json';
import type limits from './en/limits.json';
import type loans from './en/loans.json';
import type lots from './en/lots.json';
import type marketfacts from './en/marketfacts.json';
import type markets from './en/markets.json';
import type monthly from './en/monthly.json';
import type overview from './en/overview.json';
import type performance from './en/performance.json';
import type planning from './en/planning.json';
import type pricefeed from './en/pricefeed.json';
import type quick from './en/quick.json';
import type reconcile from './en/reconcile.json';
import type recurring from './en/recurring.json';
import type reports from './en/reports.json';
import type research from './en/research.json';
import type returns from './en/returns.json';
import type review from './en/review.json';
import type risk from './en/risk.json';
import type settings from './en/settings.json';
import type sort from './en/sort.json';
import type source from './en/source.json';
import type sources from './en/sources.json';
import type statement from './en/statement.json';
import type targets from './en/targets.json';
import type tax from './en/tax.json';
import type tokens from './en/tokens.json';
import type transaction from './en/transaction.json';
import type views from './en/views.json';
import type welcome from './en/welcome.json';

/** Every area's English text, by name: for the typed keys only, so nothing here is loaded. */
export type Resources = {
  common: typeof common;
  accounts: typeof accounts;
  activity: typeof activity;
  addholding: typeof addholding;
  alerts: typeof alerts;
  allocation: typeof allocation;
  assign: typeof assign;
  assistant: typeof assistant;
  auth: typeof auth;
  backup: typeof backup;
  budgets: typeof budgets;
  cashflow: typeof cashflow;
  catalogue: typeof catalogue;
  category: typeof category;
  chart: typeof chart;
  classify: typeof classify;
  datastatus: typeof datastatus;
  dividends: typeof dividends;
  events: typeof events;
  explain: typeof explain;
  inbox: typeof inbox;
  changes: typeof changes;
  facts: typeof facts;
  fees: typeof fees;
  forecast: typeof forecast;
  goals: typeof goals;
  health: typeof health;
  holding: typeof holding;
  import: typeof importFile;
  insights: typeof insights;
  investments: typeof investments;
  limits: typeof limits;
  loans: typeof loans;
  lots: typeof lots;
  marketfacts: typeof marketfacts;
  markets: typeof markets;
  monthly: typeof monthly;
  overview: typeof overview;
  performance: typeof performance;
  planning: typeof planning;
  pricefeed: typeof pricefeed;
  quick: typeof quick;
  reconcile: typeof reconcile;
  recurring: typeof recurring;
  reports: typeof reports;
  research: typeof research;
  returns: typeof returns;
  review: typeof review;
  risk: typeof risk;
  settings: typeof settings;
  sort: typeof sort;
  source: typeof source;
  sources: typeof sources;
  statement: typeof statement;
  targets: typeof targets;
  tax: typeof tax;
  tokens: typeof tokens;
  transaction: typeof transaction;
  views: typeof views;
  welcome: typeof welcome;
};
/**
 * Languages offered in Settings, each named in itself. A language joins this list once `npm run check:translations`
 * reports it complete; until then its catalogues load only for a preview (`olvos-language` in browser storage).
 */
export const LANGUAGES: readonly { code: string; name: string }[] = [{ code: 'en', name: 'English' }];

// Every other language's catalogues, as separate chunks fetched only when that language is used.
const catalogues = import.meta.glob<{ default: Record<string, unknown> }>(['./*/*.json', '!./en/*.json']);
/** Languages with catalogues here (offered or in preview). */
export const KNOWN_LANGUAGES = ['en', ...new Set(Object.keys(catalogues).map(path => path.split('/')[1]))];

const loaded = new Set(['en']);
/**
 * Show the interface in `code` (unknown codes mean English), loading its catalogues first. The page's `lang` follows,
 * so screen readers and hyphenation use the right language.
 */
export async function applyLanguage(code: string) {
  const language = KNOWN_LANGUAGES.includes(code) ? code : 'en';
  if (!loaded.has(language)) {
    const files = Object.entries(catalogues).filter(([path]) => path.startsWith(`./${language}/`));
    await Promise.all(
      files.map(async ([path, load]) => {
        const ns = path.slice(path.lastIndexOf('/') + 1, -'.json'.length);
        i18n.addResourceBundle(language, ns, (await load()).default, true, true);
      }),
    );
    loaded.add(language);
  }
  setDirection(language);
  await i18n.changeLanguage(language);
  document.documentElement.lang = language;
  document.documentElement.dir = directionOf(language);
}

void i18n.use(initReactI18next).init({
  resources: { en: { common } },
  lng: 'en',
  fallbackLng: 'en',
  defaultNS: 'common',
  ns: ['common'],
  // React escapes what it renders; this only keeps a value apart from right-to-left words around it.
  interpolation: { escape: inSentence },
  returnNull: false,
  // Text found nowhere (a misspelt key, or an area a file shows without importing its text) is said out loud, so it is
  // caught by the test that opens every page with a clean console. A key given its own fallback text is not missing.
  saveMissing: true,
  missingKeyHandler: (_languages, area, key, _fallback, _update, options) => {
    // eslint-disable-next-line no-console -- the browser test for a clean console relies on this
    if (options?.defaultValue === undefined) console.error(`Missing text: ${area}:${key}`);
  },
});
// "{{label, midsentence}}": each language's text decides whether a label in a sentence starts in lower case, so a
// language that capitalises nouns simply leaves the format out.
i18n.services.formatter?.add('midsentence', value => midSentence(value));

export { i18n };
