// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// User preferences kept in the browser: reporting currency, appearance (theme, accent, density),
// privacy (hidden amounts), navigation, exchange rates and formatting.
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useTranslation } from 'react-i18next';

import { OPTIONAL_PAGES as SHARED_OPTIONAL_PAGES, orderPages, pageKey, type PAGES } from '../../shared/app/pages.mjs';
import { SYNCED_PREFERENCES } from '../../shared/app/preferences.mjs';
import { normalizeViews } from '../../shared/app/views.mjs';
import { convertMinor } from '../../shared/core/currency.mjs';
import { currencies } from '../../shared/core/domain.mjs';
import { appLocale, setLocale as applyLocale } from '../../shared/core/locale.mjs';
import { DAY } from '../../shared/core/period.mjs';
import { priceDecimals } from '../../shared/markets/chart.mjs';
import { applyLanguage, i18n } from '../i18n';
import { api, readNow, sendOnLeave } from '../lib/api';
import { DETAIL_KEY, readDetail } from '../lib/detail.mjs';
import { figure } from '../lib/direction.mjs';
import { DRAFTS_CLEARED } from '../lib/drafts';
import { claim, forget, keptValue, known, nameRecent, ours as oursIn, personal, whose } from '../lib/keptfor.mjs';
import { formatPercent, hasShortForm, maskedNumber } from '../lib/numbers.mjs';
import { serverAddress } from '../lib/server';
import { paintBars } from '../lib/systembars';
import { setChosenTextSize } from '../lib/textsize';

type FX = { date: string; provider: string; stale: boolean; rates: Record<string, string> };
export type SavedView = { id: string; name: string; data: unknown; chartStyles?: Record<string, string> };
export type PageLayout = { preset: string; order?: string[]; hidden?: string[] };
export type Theme = 'light' | 'dark' | 'system';
/** How complete the saved daily prices are. */
export type PriceHistory = { total: number; ready: number; missing: number; through: string | null; failing: boolean };
export type Density = 'comfortable' | 'compact';
/** Simple shows the essentials with nothing to arrange; Advanced adds views, Customise and technical sections. */
export type Detail = 'simple' | 'advanced';
/** Text size: scales the root, so every rem-based size in the type scale follows. */
export type TextSize = 'small' | 'default' | 'large' | 'xlarge';
/** Theme presets: the neutrals around ink and the pop colour (Settings → Appearance). */
export const PRESETS = ['field', 'grove', 'paper', 'slate', 'stone', 'contrast'] as const;
export type Preset = (typeof PRESETS)[number];
const TEXT_SIZES: TextSize[] = ['small', 'default', 'large', 'xlarge'];
/** The typeface: Olvos's own (Manrope, served from this server) or the device's system font. */
export type Font = 'manrope' | 'system';
/** Which colour means up: green (most markets) or red (China, Japan, Korea, Taiwan and others). Signs never change. */
export type Gains = 'green-up' | 'red-up';
/** Accent colours, named in the settings language file. */
export const ACCENTS = [
  'olive',
  'indigo',
  'teal',
  'green',
  'violet',
  'amber',
  'rose',
  'slate',
  'signal',
  'tomato',
] as const;
/** The default accent: used sparingly, on the few things that call for a press. */
export const DEFAULT_ACCENT = 'olive';
export type Accent = (typeof ACCENTS)[number];
/** Pages that can be hidden from the menu (Overview, Sources and Settings always stay); see shared/app/pages.mjs. */
export type OptionalPage = Extract<(typeof PAGES)[number], { optional: true }>['slug'];
export const OPTIONAL_PAGES = SHARED_OPTIONAL_PAGES as OptionalPage[];

type Preferences = {
  currency: string;
  theme: Theme;
  accent: Accent;
  density: Density;
  detail: Detail;
  textSize: TextSize;
  font: Font;
  preset: Preset;
  gains: Gains;
  /** Fill net worth history an account has no record for, marked as estimated; off: such days are a gap. */
  estimateHistory: boolean;
  /** The Overview chart's own range (a period mode such as 3months), separate from the reporting period. */
  heroRange: string;
  /** Region format for numbers and dates (a locale tag); empty follows the browser. */
  locale: string;
  /** Interface language (src/i18n/<code>); English by default. */
  language: string;
  /** Amounts are masked everywhere (for screen sharing or working in public). */
  hidden: boolean;
  /** Round amounts to whole units. */
  whole: boolean;
  sidebarCollapsed: boolean;
  startPage: string;
  hiddenPages: string[];
  /** The optional pages in the sidebar's order; Overview stays first and Sources last. */
  pageOrder: string[];
  /** Holdings table columns switched off; the defaults hide quantity and invested. */
  holdingsColumns: string[];
  setHoldingsColumns: (value: string[]) => void;
  /** How each page is arranged: a preset, or the order and hidden sections of a custom layout. */
  namedViews: Record<string, SavedView[]>;
  setNamedViews: (scope: string, views: SavedView[]) => void;
  pageLayouts: Record<string, PageLayout>;
  setPageLayout: (page: string, layout: PageLayout) => void;
  /** Logos for holdings and sources (server setting; false when the server forbids them). */
  logos: boolean;
  logosForcedOff: boolean;
  setLogos: (value: boolean) => Promise<void>;
  /** Market prices for statement-imported holdings (server setting; false when the server forbids them). */
  prices: boolean;
  pricesForcedOff: boolean;
  priceHistory: PriceHistory | null;
  setPrices: (value: boolean) => Promise<void>;
  fx: FX | null;
  fxError: string;
  setCurrency: (value: string) => void;
  setTheme: (value: Theme) => void;
  setAccent: (value: Accent) => void;
  setDensity: (value: Density) => void;
  setDetail: (value: Detail) => void;
  setTextSize: (value: TextSize) => void;
  setFont: (value: Font) => void;
  setGains: (value: Gains) => void;
  setEstimateHistory: (value: boolean) => void;
  setHeroRange: (value: string) => void;
  setPreset: (value: Preset) => void;
  setLocale: (value: string) => void;
  setLanguage: (value: string) => void;
  setHidden: (value: boolean) => void;
  setWhole: (value: boolean) => void;
  setSidebarCollapsed: (value: boolean) => void;
  setStartPage: (value: string) => void;
  setHiddenPages: (value: string[]) => void;
  setPageOrder: (value: string[]) => void;
  /** What investments are compared with (a ticker). */
  benchmark: string;
  setBenchmark: (value: string) => void;
  /** Values typed into the Planning calculators. */
  planning: Record<string, number>;
  /** The server's planning numbers have been merged in (or couldn't be read): what's shown is the whole set. */
  planningReady: boolean;
  /** Whether the planning profile is saved on the server: false after a failed save or a profile that couldn't load. */
  planningSaved: boolean;
  /** The plan's save in words: being saved (a change waiting or on its way), saved, or failed. */
  planningSave: 'saving' | 'saved' | 'failed';
  /** Save the planning profile again, after it failed. */
  retryPlanningSave: () => void;
  /** `replace`: the numbers replace the whole set (a loaded scenario), even before the server's copy loads. */
  setPlanning: (value: Record<string, number>, options?: { replace?: boolean }) => void;
  /** One typed value, merged onto the latest values (not a render's copy, which two quick edits would race). */
  editPlanning: (key: string, value: number) => void;
  refreshFX: () => Promise<void>;
  /** Format a number already in `code` (default: reporting currency). */
  format: (n: number, code?: string, options?: { compact?: boolean; sign?: boolean; digits?: number }) => string;
  /**
   * Format a price per unit (a share, a coin) or a figure per share. Never rounded to whole units, whatever the
   * whole-numbers setting, and with enough decimals to read one below 1.
   */
  unitPrice: (n: number, code?: string, options?: { sign?: boolean }) => string;
  /** How many units (shares, coins) are held or moved: what is held, so hidden like an amount. */
  units: (n: number | string, digits?: number) => string;
  /**
   * A percentage of your own money: a share of a whole, a rate such as the savings rate, a total's change. Hidden like
   * an amount. Performance (a return, a price move, a fall from the high) uses formatPercent and stays shown.
   */
  share: (percent: number, digits?: number, options?: { sign?: boolean }) => string;
  /** The same, as the bare number a translated "{{percent}}%" takes. */
  shareNumber: (percent: number) => string | number;
  /** Convert a decimal string from `from` into the reporting currency; null when no rate is available. */
  value: (amount: string, from: string, dated?: Record<string, string>, only?: boolean) => number | null;
  /** Convert and format in one step. */
  amount: (amount: string, from: string) => string;
};

const Context = createContext<Preferences | null>(null);
export const THEMES: Theme[] = ['light', 'dark', 'system'];

/** The interface language chosen on this device, for the entry point to load before the first render. */
export function storedLanguage() {
  return saved('olvos-language', 'en');
}
function saved(key: string, fallback: string) {
  if (personal(key) && known() && !ours()) return fallback;
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}
const FX_KEPT = 'olvos-fx';
/** The rates kept from the last visit, unless they are over a week old or unreadable. */
function keptFX(): FX | null {
  try {
    const kept = JSON.parse(saved(FX_KEPT, 'null')) as (FX & { keptAt?: number }) | null;
    const usable = kept && typeof kept.rates === 'object' && kept.rates && Date.now() - Number(kept.keptAt) < 7 * DAY;
    return usable
      ? { date: String(kept.date), provider: String(kept.provider), stale: Boolean(kept.stale), rates: kept.rates }
      : null;
  } catch {
    return null;
  }
}
/** The planning profile as the server has it; `data` names the data it belongs to, another after an erase or restore. */
type PlanningProfile = { saved: boolean; values: Record<string, number>; data: string };
const PLANNING_DATA = 'olvos-planning-data';
/** The planning figures and synced choices in this browser are this page's person's (src/lib/keptfor.mjs). */
const ours = () => oursIn(localStorage);
export const keptHere = ours;
/** At sign out: the person's planning figures and synced choices leave this browser (the server keeps what was saved). */
export const forgetKept = () => forget(localStorage);
type Status = { enabled: boolean; signedIn: boolean; person?: { id: string } };
const signedInNow = (status: Status) => (status.enabled ? (status.signedIn ? (status.person?.id ?? '') : '') : null);
/**
 * Notes who is signed in, before the app reads its copies: anyone else's are removed unread (and the language goes
 * back to the default), once the server says again that this person is the one signed in.
 */
export async function keptFor(person: string | null, enabled: boolean) {
  if (enabled && !person) return;
  const now = whose(serverAddress(), enabled ? person : null);
  nameRecent(localStorage);
  const removed = await claim(localStorage, now, {
    adopt: !enabled,
    confirm: async () => {
      const id = signedInNow(await readNow<Status>('auth/status'));
      return id !== '' && whose(serverAddress(), id) === now;
    },
  });
  if (removed) await applyLanguage('en');
}
function store(key: string, value: string) {
  // A tab still open for someone signed in before writes nothing over the next person's copies.
  if (personal(key) && !ours()) return;
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable (private mode); preferences then last for the session.
  }
  preferenceChanged(key);
}
/** Keeps a choice in this browser and, when it is one of the synced ones, with the person's saved choices. */
export const keepSynced = store;
/** A choice kept in this browser, or null when it is a person's copy and not this page's person's. */
export const keptCopy = (key: string) => keptValue(localStorage, key);

// Synced choices (shared/app/preferences.mjs) are read from the server on opening and written shortly after a change;
// this browser's storage stays the copy the app reads from.
const synced = new Set<string>(SYNCED_PREFERENCES);
let pushTimer: number | undefined;
// Which data the server held when the choices were read: a change sent on leaving never lands after an erase or restore.
let choicesData: string | undefined;
function syncedHere(): Record<string, string> {
  const values: Record<string, string> = {};
  for (const key of SYNCED_PREFERENCES) {
    const value = saved(key, '');
    if (value) values[key] = value;
  }
  return values;
}
// The choices not yet on the server, by name: the next opening sends them instead of taking the older copy.
const UNSAVED = 'olvos-preferences-unsaved';
const ALL_UNSAVED = '1'; // as earlier versions marked any change
function unsaved(): string[] {
  const mark = saved(UNSAVED, '');
  if (mark === ALL_UNSAVED) return Object.keys(syncedHere());
  return mark.split('|').filter(key => synced.has(key));
}
function markUnsaved(keys: string[]) {
  try {
    if (keys.length) localStorage.setItem(UNSAVED, [...new Set(keys)].join('|'));
    else localStorage.removeItem(UNSAVED);
  } catch {
    // Without storage there is nothing to mark.
  }
}
/** Only what was changed here, never the whole set: this browser's copy of the rest may be older than the server's. */
const changesHere = () => Object.fromEntries(unsaved().map(key => [key, saved(key, '')]));
// The server holds choices it can't read: they stay as they are there, and this browser goes on with its own copy.
let unread = false;
const unreadListeners = new Set<() => void>();
function noteUnread(error: unknown) {
  if ((error as { data?: { reason?: string } }).data?.reason !== 'unreadable') return;
  unread = true;
  for (const listener of unreadListeners) listener();
}
/** The person's saved choices couldn't be read on the server, so none are taken or sent on this visit. */
export const useChoicesUnread = () =>
  useSyncExternalStore(
    listener => {
      unreadListeners.add(listener);
      return () => unreadListeners.delete(listener);
    },
    () => unread,
  );
async function send(changes: Record<string, string>) {
  if (unread || !ours() || !Object.keys(changes).length) return;
  try {
    await api('preferences', { changes });
    // Only this person's marks, and only where the choice is still the one sent.
    if (ours()) markUnsaved(unsaved().filter(key => changes[key] !== saved(key, '')));
  } catch (error) {
    // Kept as unsaved: sent at the next change or opening.
    noteUnread(error);
  }
}
// One save at a time, so an older one never lands after a newer.
let sending: Promise<void> = Promise.resolve();
function push() {
  pushTimer = undefined;
  return (sending = sending.then(() => send(changesHere())));
}
function preferenceChanged(key: string) {
  if (!synced.has(key)) return;
  markUnsaved([...unsaved(), key]);
  window.clearTimeout(pushTimer);
  pushTimer = window.setTimeout(() => void push(), 600);
}
// Closing or reloading within that moment still sends the change.
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    if (pushTimer === undefined) return;
    window.clearTimeout(pushTimer);
    pushTimer = undefined;
    if (!unread && ours()) sendOnLeave('preferences', { changes: changesHere(), data: choicesData });
  });
}
/** Puts the saved choices in this browser (the first time, this browser's become them); returns the language to
 * switch to, if any, and whether anything differed. */
async function loadPreferences(): Promise<{ language: string | null; changed: boolean }> {
  const nothing = { language: null, changed: false };
  if (!ours()) return nothing;
  const before = new Map(SYNCED_PREFERENCES.map(key => [key, saved(key, '')]));
  const { values, data } = await api<{ values: Record<string, string> | null; data: string }>('preferences').catch(
    (error: unknown) => {
      noteUnread(error);
      throw error;
    },
  );
  choicesData = data;
  if (!ours()) return nothing;
  if (!values) {
    await send(syncedHere());
    return nothing;
  }
  // A choice still to be sent, or made here (in another tab too) while the answer was on its way, stands.
  const waiting = new Set(unsaved());
  if (waiting.size) void push();
  const taken = Object.entries(values).filter(([key, value]) => {
    const here = saved(key, '');
    return (
      synced.has(key) && typeof value === 'string' && here !== value && here === before.get(key) && !waiting.has(key)
    );
  });
  try {
    for (const [key, value] of taken) localStorage.setItem(key, value);
  } catch {
    return nothing;
  }
  const language = taken.find(([key]) => key === 'olvos-language')?.[1];
  return { language: language || null, changed: taken.length > 0 };
}
// The provider's way to show choices taken after it was drawn; `busy`: the person has started something.
let showTaken: ((busy: boolean) => void) | null = null;

// Set once this browser has taken the person's saved choices: from then on its own copy is good enough to open with.
const SEEN = 'olvos-preferences-seen';

/**
 * Puts the saved preferences in place before the app reads them. A browser that synced before opens on its own copy
 * and takes another device's changes when they arrive, never redrawing the page; a first opening waits briefly.
 */
export function SyncedPreferences({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(() => saved(SEEN, '') === '1');
  useEffect(() => {
    let live = true;
    // Shown already: opened on this browser's own copy, or let through by the wait below before the answer came.
    let shown = ready;
    let busy = false;
    const began = () => (busy = true);
    // Text can also arrive with no key or press: autofill, dictation, paste.
    const starts = ['pointerdown', 'keydown', 'input'] as const;
    for (const name of starts) window.addEventListener(name, began, { once: true, capture: true });
    const done = () => live && setReady(true);
    const timer = window.setTimeout(() => {
      shown = true;
      done();
    }, 1500);
    loadPreferences()
      .then(async ({ language, changed }) => {
        if (language) await applyLanguage(language);
        try {
          if (ours()) localStorage.setItem(SEEN, '1');
        } catch {
          // Without storage the next opening waits again, as the first did.
        }
        if (live && shown && changed) showTaken?.(busy);
      })
      .catch(() => {})
      .finally(() => {
        window.clearTimeout(timer);
        done();
      });
    return () => {
      live = false;
      for (const name of starts) window.removeEventListener(name, began, { capture: true });
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return ready ? children : null;
}
/** Drawings an earlier version kept in this browser: removed at start, never sent (on a shared browser they could be anyone's). */
const OLD_DRAWINGS = 'olvos-drawings:';
if (typeof window !== 'undefined') {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(OLD_DRAWINGS)) localStorage.removeItem(key); // convention: allow storage
  } catch {
    // No storage: nothing kept there.
  }
}

/**
 * Unsaved drafts that outlive a closed dialog but not the tab: session storage, never in backups, and cleared with
 * everything else on erase or restore.
 */
const DRAFT = 'olvos-draft:';
export function readDraft<T>(key: string): T | null {
  try {
    const text = sessionStorage.getItem(DRAFT + key);
    return text ? (JSON.parse(text) as T) : null;
  } catch {
    return null;
  }
}
export function writeDraft(key: string, value: unknown) {
  try {
    if (value === null) sessionStorage.removeItem(DRAFT + key);
    else sessionStorage.setItem(DRAFT + key, JSON.stringify(value));
  } catch {
    // Storage can be blocked: the draft then lasts while the dialog is open.
  }
}
export function clearDrafts() {
  try {
    for (const key of Object.keys(sessionStorage).filter(k => k.startsWith(DRAFT))) sessionStorage.removeItem(key);
  } catch {
    // nothing stored
  }
  // Drafts kept in memory (the assistant's question box) are forgotten with them.
  window.dispatchEvent(new Event(DRAFTS_CLEARED));
}
const digits = (code: string) => currencies[code as keyof typeof currencies] ?? 2;

/** Each synced choice as this browser keeps it, checked; what isn't a choice offered falls back to the default. */
const kept = {
  currency: () => saved('olvos-currency', 'EUR'),
  theme() {
    const value = saved('olvos-theme', 'system') as Theme;
    return THEMES.includes(value) ? value : 'system';
  },
  accent() {
    const value = saved('olvos-accent', DEFAULT_ACCENT);
    return (ACCENTS as readonly string[]).includes(value) ? (value as Accent) : DEFAULT_ACCENT;
  },
  density: (): Density => (saved('olvos-density', 'comfortable') === 'compact' ? 'compact' : 'comfortable'),
  detail: () => readDetail() as Detail,
  textSize() {
    const value = saved('olvos-text-size', 'default') as TextSize;
    return TEXT_SIZES.includes(value) ? value : 'default';
  },
  font: (): Font => (saved('olvos-font', 'manrope') === 'system' ? 'system' : 'manrope'),
  preset() {
    const value = saved('olvos-preset', 'field');
    return (PRESETS as readonly string[]).includes(value) ? (value as Preset) : 'field';
  },
  estimateHistory: () => saved('olvos-estimate-history', 'off') === 'on',
  gains: (): Gains => (saved('olvos-gains', 'green-up') === 'red-up' ? 'red-up' : 'green-up'),
  heroRange: () => saved('olvos-hero-range', '3months'),
  locale() {
    const value = saved('olvos-locale', '');
    applyLocale(value); // before the first render, so nothing is written in the wrong format first
    return value;
  },
  whole: () => saved('olvos-whole', '0') === '1',
  // Page choices saved before pages were keyed by address name them in English; pageKey reads both.
  startPage: () => pageKey(saved('olvos-start', 'overview')) || 'overview',
  holdingsColumns: () =>
    saved('olvos-holdings-columns', 'quantity|invested')
      .split('|')
      .filter(column => column && column !== '-'),
  benchmark: () => saved('olvos-benchmark', 'URTH'),
  hiddenPages: (): string[] =>
    saved('olvos-hidden-pages', '')
      .split('|')
      .map(pageKey)
      .filter(p => (OPTIONAL_PAGES as readonly string[]).includes(p)),
  pageOrder: (): string[] => orderPages(saved('olvos-page-order', '').split('|'), OPTIONAL_PAGES),
};

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation('common');
  const [preferred, setPreferred] = useState(kept.currency);
  const [theme, setThemeState] = useState<Theme>(kept.theme);
  const [accent, setAccentState] = useState<Accent>(kept.accent);
  const [density, setDensityState] = useState(kept.density);
  const [detail, setDetailState] = useState(kept.detail);
  const [textSize, setTextSizeState] = useState<TextSize>(kept.textSize);
  const [font, setFontState] = useState(kept.font);
  const [preset, setPresetState] = useState<Preset>(kept.preset);
  const [estimateHistory, setEstimateHistoryState] = useState(kept.estimateHistory);
  const [gains, setGainsState] = useState(kept.gains);
  const [heroRange, setHeroRangeState] = useState(kept.heroRange);
  const [locale, setLocaleState] = useState(kept.locale);
  // Applied before the first render by the entry point (main.tsx); kept here to show and change it.
  const [language, setLanguageState] = useState(() => storedLanguage());
  const [hidden, setHiddenState] = useState(() => saved('olvos-hidden', '0') === '1');
  const [whole, setWholeState] = useState(kept.whole);
  const [sidebarCollapsed, setSidebarState] = useState(() => saved('olvos-sidebar', 'expanded') === 'collapsed');
  const [startPage, setStartPageState] = useState(kept.startPage);
  const [holdingsColumns, setHoldingsColumnsState] = useState<string[]>(kept.holdingsColumns);
  const [benchmark, setBenchmarkState] = useState(kept.benchmark);
  const [hiddenPages, setHiddenPagesState] = useState(kept.hiddenPages);
  const [pageOrder, setPageOrderState] = useState(kept.pageOrder);
  // Choices from another device are shown in place: no part of the page starts again, so nothing typed is lost.
  useLayoutEffect(() => {
    showTaken = busy => {
      setThemeState(kept.theme());
      setAccentState(kept.accent());
      setDensityState(kept.density());
      setTextSizeState(kept.textSize());
      setFontState(kept.font());
      setPresetState(kept.preset());
      setEstimateHistoryState(kept.estimateHistory());
      setGainsState(kept.gains());
      setHeroRangeState(kept.heroRange());
      setLanguageState(storedLanguage());
      setWholeState(kept.whole());
      setStartPageState(kept.startPage());
      setHoldingsColumnsState(kept.holdingsColumns());
      setBenchmarkState(kept.benchmark());
      setHiddenPagesState(kept.hiddenPages());
      setPageOrderState(kept.pageOrder());
      // These change what a half-typed amount means, or take a section away: with something begun, the next opening's.
      if (busy) return;
      setPreferred(kept.currency());
      setLocaleState(kept.locale());
      setDetailState(kept.detail());
    };
    return () => {
      showTaken = null;
    };
  }, []);
  const [planning, setPlanningState] = useState<Record<string, number>>(() => {
    try {
      return JSON.parse(saved('olvos-planning', '{}'));
    } catch {
      return {};
    }
  });
  // The planning profile lives on the server; this copy is for the first paint. Nothing is saved until the server's
  // copy loads, and earlier edits are merged field by field on top of it, so they never replace a saved profile. If
  // it can't load, this browser plans locally and never overwrites the server's.
  const planRef = useRef(planning);
  const planLoaded = useRef(false);
  const [planningReady, setPlanningReady] = useState(false);
  const planChanges = useRef(new Map<string, number | null>());
  const planReset = useRef(false);
  const pendingPlan = useRef<{ timer: number; values: Record<string, number> } | null>(null);
  const [planningSave, setPlanningSave] = useState<'saving' | 'saved' | 'failed'>('saved');
  const planningSaved = planningSave !== 'failed';
  const setPlanningSaved = (saved: boolean) => setPlanningSave(saved ? 'saved' : 'failed');
  // Each save is numbered: only the latest one's answer says saved or failed, so an older reply can't speak for it.
  const planSaves = useRef(0);
  const planData = useRef(saved(PLANNING_DATA, ''));
  // Never from a tab still open for someone signed in here before.
  const savePlan = (values: Record<string, number>) => {
    if (!ours()) return;
    const at = ++planSaves.current;
    setPlanningSave('saving');
    // A save that fails says so (Not saved, Try again) instead of passing silently.
    void api('planning/profile', { values, data: planData.current || undefined }).then(
      () => at === planSaves.current && setPlanningSave('saved'),
      (error: unknown) => {
        if ((error as { data?: { reason?: string } }).data?.reason === 'replaced') startOver();
        else if (at === planSaves.current) setPlanningSave('failed');
      },
    );
  };
  /** The data was erased or restored elsewhere: these numbers went with it, and the ones there now take their place. */
  const startOver = () => {
    if (pendingPlan.current) clearTimeout(pendingPlan.current.timer);
    pendingPlan.current = null;
    planLoaded.current = false;
    planReset.current = false;
    planChanges.current.clear();
    retryPlanningSave();
  };
  /** The server's plan with what was typed meanwhile on top, field by field; a plan started over keeps nothing of it. */
  const mergeProfile = (profile: PlanningProfile) => {
    const touched = planReset.current || planChanges.current.size > 0;
    // A copy kept here from before an erase or a restore is no longer anyone's plan: it is never sent back.
    const earlier = planData.current !== '' && planData.current !== profile.data;
    const here = earlier ? {} : planRef.current;
    planData.current = profile.data;
    store(PLANNING_DATA, profile.data);
    const merged = { ...(planReset.current ? {} : profile.saved ? profile.values : here) };
    for (const [key, value] of planChanges.current) {
      if (value === null) delete merged[key];
      else merged[key] = value;
    }
    planLoaded.current = true;
    planRef.current = merged;
    setPlanningState(merged);
    store('olvos-planning', JSON.stringify(merged));
    if (touched || (!profile.saved && Object.keys(merged).length)) savePlan(merged);
    else setPlanningSaved(true);
  };
  useEffect(() => {
    let live = true;
    api<PlanningProfile>('planning/profile')
      .then(profile => {
        if (!live) return;
        mergeProfile(profile);
        setPlanningReady(true);
      })
      .catch(() => {
        if (!live) return;
        // Planning here, without the saved profile: it isn't saved anywhere until the profile loads.
        setPlanningSaved(false);
        setPlanningReady(true);
      });
    return () => {
      live = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Try again: with the profile loaded, the current numbers are saved; without it, it is read first and merged as above.
  const retryPlanningSave = () => {
    if (planLoaded.current) {
      savePlan(planRef.current);
      return;
    }
    void api<PlanningProfile>('planning/profile').then(mergeProfile, () => setPlanningSaved(false));
  };
  // Typing saves after a short pause; leaving the page sends what's pending.
  useEffect(() => {
    const flush = () => {
      const pending = pendingPlan.current;
      if (!pending) return;
      clearTimeout(pending.timer);
      pendingPlan.current = null;
      if (ours()) sendOnLeave('planning/profile', { values: pending.values, data: planData.current });
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);
  const [namedViews, setNamedViewsState] = useState<Record<string, SavedView[]>>(() => {
    try {
      return normalizeViews(JSON.parse(saved('olvos-named-views-v1', '{}')));
    } catch {
      return {};
    }
  });
  function setNamedViews(scope: string, views: SavedView[]) {
    const next = { ...namedViews, [scope]: views };
    if (JSON.stringify(next).length > 90000) throw Error(t('preferences.viewsFull'));
    const clean = normalizeViews(next);
    if ((clean[scope]?.length ?? 0) !== views.length) throw Error(t('preferences.layoutInvalid'));
    setNamedViewsState(clean);
    store('olvos-named-views-v1', JSON.stringify(clean));
  }
  const [pageLayouts, setPageLayouts] = useState<Record<string, PageLayout>>(() => {
    try {
      return JSON.parse(saved('olvos-page-layouts', '{}'));
    } catch {
      return {};
    }
  });
  function setPageLayout(page: string, layout: PageLayout) {
    const next = { ...pageLayouts, [page]: layout };
    setPageLayouts(next);
    store('olvos-page-layouts', JSON.stringify(next));
  }
  // Rates kept from the last visit (public data, nothing personal), so amounts show in the chosen currency at once.
  const [fx, setFX] = useState<FX | null>(keptFX);
  const [fxError, setFXError] = useState('');
  // The chosen currency stays chosen, rates or not: an amount that needs a missing rate is unknown (and said so),
  // never shown in euros in its place.
  const currency = Object.hasOwn(currencies, preferred) ? preferred : 'EUR';

  const currencyRef = useRef(currency);
  currencyRef.current = currency;
  async function refreshFX() {
    try {
      const rates = await api<FX>('fx');
      setFX(rates);
      store(FX_KEPT, JSON.stringify({ ...rates, keptAt: Date.now() }));
      setFXError('');
    } catch {
      setFXError(
        i18n.t(
          currencyRef.current === 'EUR' ? 'common:preferences.fxUnavailable' : 'common:preferences.fxUnavailableIn',
          {
            currency: currencyRef.current,
          },
        ),
      );
    }
  }
  useEffect(() => {
    void refreshFX();
  }, []);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    // The bars are painted in the same step, so they never show the other theme's colours.
    const apply = (event?: Event) => {
      // The Android app says which the phone now is: its web view can still answer the old way at that moment.
      const told = (event as CustomEvent<{ dark?: boolean }> | undefined)?.detail?.dark;
      const dark = typeof told === 'boolean' ? told : media.matches;
      document.documentElement.dataset.theme = theme === 'system' ? (dark ? 'dark' : 'light') : theme;
      paintBars();
    };
    apply();
    const changed = () => apply();
    media.addEventListener('change', changed);
    // The Android app's web view doesn't announce the change while open; the app says it instead (MainActivity).
    window.addEventListener('olvos:scheme', apply);
    return () => {
      media.removeEventListener('change', changed);
      window.removeEventListener('olvos:scheme', apply);
    };
  }, [theme]);

  type ServerSettings = {
    logos: boolean;
    logosForcedOff: boolean;
    prices: boolean;
    pricesForcedOff: boolean;
    priceHistory?: PriceHistory | null;
  };
  const [serverSettings, setServerSettings] = useState<ServerSettings>({
    logos: false,
    logosForcedOff: false,
    prices: false,
    pricesForcedOff: false,
  });
  useEffect(() => {
    api<ServerSettings>('settings')
      .then(setServerSettings)
      .catch(() => {});
  }, []);
  async function setLogos(value: boolean) {
    setServerSettings(await api<ServerSettings>('settings', { logos: value }));
  }
  async function setPrices(value: boolean) {
    setServerSettings(await api<ServerSettings>('settings', { prices: value }));
  }

  useEffect(() => {
    document.documentElement.dataset.accent = accent;
    document.documentElement.dataset.density = density;
    document.documentElement.dataset.detail = detail;
    setChosenTextSize(textSize);
    document.documentElement.dataset.font = font;
    document.documentElement.dataset.gains = gains;
    document.documentElement.dataset.preset = preset;
  }, [accent, density, detail, textSize, font, gains, preset]);
  // The browser bar (and an installed app's status bar) takes the page background, so the app runs edge to edge.
  // Read after the palette is applied; a theme change paints them itself, above.
  useEffect(paintBars, [accent, preset]);

  function setCurrency(value: string) {
    if (!Object.hasOwn(currencies, value)) return;
    setPreferred(value);
    store('olvos-currency', value);
  }
  function setTheme(value: Theme) {
    setThemeState(value);
    store('olvos-theme', value);
  }
  const setters = {
    setAccent(value: Accent) {
      setAccentState(value);
      store('olvos-accent', value);
    },
    setDensity(value: Density) {
      setDensityState(value);
      store('olvos-density', value);
    },
    setDetail(value: Detail) {
      setDetailState(value);
      store(DETAIL_KEY, value);
    },
    setTextSize(value: TextSize) {
      setTextSizeState(value);
      store('olvos-text-size', value);
    },
    setFont(value: Font) {
      setFontState(value);
      store('olvos-font', value);
    },
    setGains(value: Gains) {
      setGainsState(value);
      store('olvos-gains', value);
    },
    setEstimateHistory(value: boolean) {
      setEstimateHistoryState(value);
      store('olvos-estimate-history', value ? 'on' : 'off');
    },
    setHeroRange(value: string) {
      setHeroRangeState(value);
      store('olvos-hero-range', value);
    },
    setPreset(value: Preset) {
      setPresetState(value);
      store('olvos-preset', value);
    },
    setLocale(value: string) {
      applyLocale(value);
      setLocaleState(value);
      store('olvos-locale', value);
    },
    setLanguage(value: string) {
      void applyLanguage(value).then(() => {
        setLanguageState(value);
        store('olvos-language', value);
      });
    },
    setHidden(value: boolean) {
      setHiddenState(value);
      store('olvos-hidden', value ? '1' : '0');
    },
    setWhole(value: boolean) {
      setWholeState(value);
      store('olvos-whole', value ? '1' : '0');
    },
    setSidebarCollapsed(value: boolean) {
      setSidebarState(value);
      store('olvos-sidebar', value ? 'collapsed' : 'open');
    },
    setStartPage(value: string) {
      setStartPageState(value);
      store('olvos-start', value);
    },
    setHoldingsColumns(value: string[]) {
      setHoldingsColumnsState(value);
      store('olvos-holdings-columns', value.join('|') || '-');
    },
    setHiddenPages(value: string[]) {
      setHiddenPagesState(value);
      store('olvos-hidden-pages', value.join('|'));
    },
    setPageOrder(value: string[]) {
      const next = orderPages(value, OPTIONAL_PAGES);
      setPageOrderState(next);
      store('olvos-page-order', next.join('|'));
    },
    setBenchmark(value: string) {
      setBenchmarkState(value);
      store('olvos-benchmark', value);
    },
    editPlanning(key: string, value: number) {
      setters.setPlanning({ ...planRef.current, [key]: value });
    },
    setPlanning(value: Record<string, number>, { replace = false } = {}) {
      // What changed here, field by field (null: back to its default), for the merge with the server's copy.
      const previous = planRef.current;
      if (replace) {
        // A whole set: nothing of the server's copy is merged back in under it.
        planReset.current = true;
        planChanges.current = new Map(Object.entries(value));
      } else if (!Object.keys(value).length) {
        planReset.current = true;
        planChanges.current.clear();
      } else {
        for (const key of new Set([...Object.keys(previous), ...Object.keys(value)])) {
          if (previous[key] !== value[key]) planChanges.current.set(key, value[key] ?? null);
        }
      }
      planRef.current = value;
      setPlanningState(value);
      store('olvos-planning', JSON.stringify(value));
      if (pendingPlan.current) clearTimeout(pendingPlan.current.timer);
      pendingPlan.current = null;
      if (!planLoaded.current) return;
      // Back to the defaults, or a whole set loaded, is one deliberate step: saved at once. Typing waits for a pause.
      if (replace || !Object.keys(value).length) return savePlan(value);
      // Waiting for the pause after typing is part of saving: said as such, never as saved, and a reply still on its
      // way for earlier numbers no longer speaks for these.
      planSaves.current += 1;
      setPlanningSave('saving');
      const timer = window.setTimeout(() => {
        pendingPlan.current = null;
        savePlan(value);
      }, 400);
      pendingPlan.current = { timer, values: value };
    },
  };
  /** `digits` fixes the decimals (at most that many in a short form), for labels that must stay apart. */
  function format(n: number, code = currency, options: { compact?: boolean; sign?: boolean; digits?: number } = {}) {
    // A figure that isn't a finite number is never written as money ("€∞", "€NaN"): it shows as unknown.
    if (!Number.isFinite(n)) return '—';
    const decimals = options.digits ?? (options.compact || whole ? 0 : digits(code));
    const short = Boolean(options.compact) && hasShortForm(n, appLocale());
    const formatter = new Intl.NumberFormat(appLocale(), {
      style: 'currency',
      currency: code,
      notation: short ? 'compact' : 'standard',
      // Keep one decimal at every compact scale, so different million-sized projections stay distinguishable.
      maximumFractionDigits: options.digits ?? (short ? 1 : decimals),
      minimumFractionDigits: options.compact && options.digits !== undefined ? 0 : decimals,
      signDisplay: options.sign ? 'exceptZero' : 'auto',
    });
    // Hidden amounts keep the currency symbol and sign so the layout stays readable.
    return figure(hidden ? maskedNumber(formatter, n) : formatter.format(n));
  }
  function units(n: number | string, most = 6) {
    const value = Number(n);
    if (!Number.isFinite(value)) return '—';
    return hidden ? '••••' : value.toLocaleString(appLocale(), { maximumFractionDigits: most });
  }
  function share(percent: number, digits = 1, options: { sign?: boolean } = {}) {
    return hidden ? '••%' : formatPercent(percent, digits, options);
  }
  function shareNumber(percent: number) {
    return hidden ? '••' : percent;
  }
  function unitPrice(n: number, code = currency, options: { sign?: boolean } = {}) {
    const least = digits(code);
    const most = priceDecimals(n, least);
    const formatter = new Intl.NumberFormat(appLocale(), {
      style: 'currency',
      currency: code,
      maximumFractionDigits: most,
      minimumFractionDigits: least,
      signDisplay: options.sign ? 'exceptZero' : 'auto',
    });
    return figure(hidden ? maskedNumber(formatter, n) : formatter.format(n));
  }
  /** `only`: convert with the day's rates alone, so a currency missing that day is unknown, not today's rate. */
  function value(amount: string, from: string, dated?: Record<string, string>, only = false) {
    try {
      const rates = dated ? (only ? dated : { ...fx?.rates, ...dated }) : fx?.rates;
      return Number(convertMinor(amount, from, currency, rates)) / 10 ** digits(currency);
    } catch {
      return null;
    }
  }
  function amount(n: string, from: string) {
    const converted = value(n, from);
    return converted === null ? i18n.t('common:preferences.fxMissing') : format(converted);
  }

  return (
    <Context
      value={{
        currency,
        theme,
        accent,
        density,
        detail,
        textSize,
        font,
        preset,
        gains,
        estimateHistory,
        heroRange,
        locale,
        language,
        hidden,
        whole,
        sidebarCollapsed,
        startPage,
        hiddenPages,
        pageOrder,
        holdingsColumns,
        namedViews,
        setNamedViews,
        pageLayouts,
        setPageLayout,
        planning,
        planningReady,
        planningSaved,
        planningSave,
        retryPlanningSave,
        benchmark,
        logos: serverSettings.logos,
        logosForcedOff: serverSettings.logosForcedOff,
        setLogos,
        prices: serverSettings.prices,
        pricesForcedOff: serverSettings.pricesForcedOff,
        priceHistory: serverSettings.priceHistory ?? null,
        setPrices,
        fx,
        fxError,
        setCurrency,
        setTheme,
        ...setters,
        refreshFX,
        format,
        unitPrice,
        units,
        share,
        shareNumber,
        value,
        amount,
      }}
    >
      {children}
    </Context>
  );
}

export function usePreferences() {
  const value = useContext(Context);
  if (!value) throw Error('Preferences provider is missing.'); // convention: allow text
  return value;
}
