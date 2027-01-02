// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// App shell: sign-in gate, providers, sidebar navigation, top bar (search, period, currency, privacy,
// theme) and keyboard shortcuts.
import * as Popover from '@radix-ui/react-popover';
import {
  ArrowLeftRight,
  Bell,
  Calculator,
  ChartCandlestick,
  ChartNoAxesCombined,
  ChevronLeft,
  Coins,
  Eye,
  EyeOff,
  Inbox,
  LayoutDashboard,
  LogOut,
  Menu,
  Minimize2,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PlugZap,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Users,
  Wallet,
  WifiOff,
  Wrench,
  X,
} from 'lucide-react';
import { type ComponentType, lazy, type ReactNode, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { countedOn } from '../../shared/accounts/accountstatus.mjs';
import { groupPages, PAGES as MANIFEST, pageSpec } from '../../shared/app/pages.mjs';
import { routeFromHash } from '../../shared/app/routes.mjs';
import { Logo, LogoMark } from '../components/identity/Logo';
import { Alerts } from '../components/shell/Alerts';
import { SelectionAsk } from '../components/shell/AskAbout';
import { AssistantOpener, AssistantPanel } from '../components/shell/AssistantPanel';
import { CommandPalette } from '../components/shell/CommandPalette';
import { InboxSheet } from '../components/shell/InboxSheet';
import { CurrencySelect } from '../components/ui/CurrencySelect';
import { NotFound } from '../components/ui/NotFound';
import { BackToWebsite, GetOlvos } from '../components/ui/NotInDemo';
import { PageSkeleton } from '../components/ui/PageSkeleton';
import { PeriodPicker } from '../components/ui/PeriodPicker';
import { Button } from '../components/ui/primitives/button';
import { ThemeToggle } from '../components/ui/ThemeToggle';
import { Dialog, Segmented } from '../components/ui/ui';
import type { Resources } from '../i18n';
import { assistantSession, useAssistantSession } from '../lib/assistantSession';
import { openAttention, useAttention } from '../lib/attention';
import { PHONE, PHONE_BAR } from '../lib/breakpoints';
import { readsRtl } from '../lib/direction.mjs';
import { handOver } from '../lib/handoff.mjs';
import { reducedMotion } from '../lib/motion';
import { DEMO } from '../lib/server';
import { watchSheetSteps } from '../lib/sheetsteps';
import { onStartOwn } from '../lib/startOwn';
import { AppLock } from './AppLock';
import { AuthGate, useAuth } from './auth';
import { ClassificationsProvider } from './classifications';
import { DataProvider, useData } from './data';
import { useFieldErrors } from './fieldErrors';
import { useFocusOnArrival } from './focusOnArrival';
import { HouseholdViewNotice, HouseholdViewRow } from './household';
import { type Detail, PreferencesProvider, SyncedPreferences, type Theme, usePreferences } from './preferences';
import { ReleaseNotice } from './ReleaseNotice';
import { RouterProvider, setPagePreparer, useRoute } from './router';
import { UpdateNotice } from './UpdateNotice';
import { useBarTitle } from './useBarTitle';
import { ModelProvider } from './useModel';
import { useWide } from './useWide';

// A page's key and address in shared/app/pages.mjs; also its label's key in the language files (common.json, pages).
type PageName = keyof Resources['common']['pages'];
// The pages the shell draws itself (the assistant is a panel beside them).
type ShellPage = Exclude<PageName, 'assistant'>;

// Each page is its own file, so the first load only fetches the one being opened. Pages are declared in
// shared/app/pages.mjs; here each gets its code and its icon.
type PageCode = { load: () => Promise<{ default: ComponentType }>; icon: ComponentType<{ size?: number }> };
const SHELL: Record<ShellPage, PageCode> = {
  overview: { load: () => import('../pages/Overview').then(m => ({ default: m.Overview })), icon: LayoutDashboard },
  investments: {
    load: () => import('../pages/Investments').then(m => ({ default: m.Investments })),
    icon: ChartNoAxesCombined,
  },
  markets: { load: () => import('../pages/Markets').then(m => ({ default: m.Markets })), icon: ChartCandlestick },
  'cash-flow': { load: () => import('../pages/CashFlow').then(m => ({ default: m.CashFlow })), icon: ArrowLeftRight },
  assets: { load: () => import('../pages/Accounts').then(m => ({ default: m.Accounts })), icon: Wallet },
  planning: { load: () => import('../pages/Planning').then(m => ({ default: m.Planning })), icon: Calculator },
  tools: { load: () => import('../pages/Tools').then(m => ({ default: m.Tools })), icon: Wrench },
  sources: { load: () => import('../pages/Sources').then(m => ({ default: m.Sources })), icon: PlugZap },
  settings: { load: () => import('../pages/Settings').then(m => ({ default: m.Settings })), icon: Settings2 },
};
/**
 * A page whose code is fetched when first needed and drawn at once when present: React.lazy alone flashes the
 * placeholder on first open even when the code arrived long before.
 */
type LoadedPage = ComponentType & { fetch: () => Promise<unknown>; here: () => boolean };
function pageOf(load: () => Promise<{ default: ComponentType }>): LoadedPage {
  let Loaded: ComponentType | null = null;
  let pending: Promise<{ default: ComponentType }> | null = null;
  // A failed load (a background fetch on a bad connection, say) is forgotten, so the next attempt asks again
  // instead of handing the page the old failure. Offline, the page waits for the connection and asks again then: it
  // shows as loading, beside the app's offline notice, rather than as broken.
  const fetch = (): Promise<{ default: ComponentType }> =>
    (pending ??= load().then(
      module => {
        Loaded = module.default;
        return module;
      },
      async (error: unknown) => {
        pending = null;
        // A dropped connection fails the file a moment before the browser says it is offline.
        if (navigator.onLine) await new Promise(settled => setTimeout(settled, 300));
        if (navigator.onLine) throw error;
        return new Promise<void>(back => window.addEventListener('online', () => back(), { once: true })).then(fetch);
      },
    ));
  const Lazy = lazy(fetch);
  // Chosen once for each time the page is opened, so a page never restarts halfway because its code arrived.
  const Page = () => {
    const [Shown] = useState<ComponentType>(() => Loaded ?? Lazy);
    return <Shown />;
  };
  return Object.assign(Page, { fetch, here: () => Loaded !== null });
}
const StartOwnData = lazy(() => import('../components/shell/StartOwnData').then(m => ({ default: m.StartOwnData })));

/** The sidebar's groups (shared/app/pages.mjs), named in common.json, shell.groups. */
type NavGroup = 'money' | 'explore';
type Page = { name: ShellPage; icon: ComponentType<{ size?: number }>; component: LoadedPage; periodic: boolean };
const pageFor = (name: ShellPage): Page => ({
  name,
  icon: SHELL[name].icon,
  component: pageOf(SHELL[name].load),
  periodic: Boolean(pageSpec(name)?.periodic),
});
const PAGES: Page[] = MANIFEST.map(spec => spec.slug)
  .filter((name): name is ShellPage => name !== 'settings' && name in SHELL)
  .map(pageFor);
const SETTINGS: Page = pageFor('settings');
// Going to a page whose code isn't here yet waits for it on the page you are on (src/app/router.tsx).
setPagePreparer(name => {
  const target = [...PAGES, SETTINGS].find(p => p.name === name)?.component;
  return target && !target.here() ? target.fetch() : null;
});
// The addressed page's code is requested beside the sign-in check, not after it, so it is usually here at first draw.
void ([...PAGES, SETTINGS].find(p => p.name === routeFromHash(window.location.hash).page) ?? PAGES[0]).component
  .fetch()
  .catch(() => {});
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

// Pages whose second address part picks a tab of the page itself: nothing to go back to.
const TABBED = new Set<string>(MANIFEST.filter(spec => pageSpec(spec.slug)?.tabbed).map(spec => spec.slug));

/** Pages whose header carries a primary add button in the sample (Sources has one only once connected). */
const PAGES_WITH_ADD = new Set(['assets', 'investments', 'cash-flow']);

export function App() {
  return (
    <>
      <AppLock />
      <AuthGate>
        <SyncedPreferences>
          <PreferencesProvider>
            <RouterProvider>
              <DataProvider>
                <ModelProvider>
                  <ClassificationsProvider>
                    <Shell />
                    <UpdateNotice />
                    <ReleaseNotice />
                  </ClassificationsProvider>
                </ModelProvider>
              </DataProvider>
            </RouterProvider>
          </PreferencesProvider>
        </SyncedPreferences>
      </AuthGate>
    </>
  );
}

function Shell() {
  const { workspace, error, period, setPeriod, insightsError, retryInsights, reload } = useData();
  const { page, sub, navigate, back, missing } = useRoute();
  const prefs = usePreferences();
  const { fx, fxError, hidden, setHidden, sidebarCollapsed, setSidebarCollapsed } = prefs;
  const { status, signOut } = useAuth();
  const [navOpen, setNavOpen] = useState(false);
  const [palette, setPalette] = useState(false);
  const [startOwn, setStartOwn] = useState(false);
  // A sheet the sample can't save into offers it too.
  useEffect(() => onStartOwn(() => setStartOwn(true)), []);
  // Asked for from elsewhere too (a dialog that can't go on in the sample workspace): the same start as the banner's.
  useEffect(() => {
    const open = () => setStartOwn(true);
    window.addEventListener('olvos:start-own', open);
    return () => window.removeEventListener('olvos:start-own', open);
  }, []);
  // On a phone a pop-up is a sheet: Back closes it and the page stays, as for a dialog.
  useEffect(() => watchSheetSteps(() => window.matchMedia(PHONE).matches), []);
  useFocusOnArrival(`${page}/${sub}`);
  useFieldErrors();
  // Without a connection the figures on screen stay as they were; back online, they're read again.
  const [offline, setOffline] = useState(() => !navigator.onLine);
  useEffect(() => {
    const down = () => setOffline(true);
    const up = () => {
      setOffline(false);
      void reload();
    };
    window.addEventListener('offline', down);
    window.addEventListener('online', up);
    return () => {
      window.removeEventListener('offline', down);
      window.removeEventListener('online', up);
    };
  }, [reload]);
  // A notice belongs to the page it was raised for: it survives a move to that page and clears when you leave.
  const [notice, setNotice] = useState<{ text: string; page: string } | null>(null);
  const { t } = useTranslation();
  const wide = useWide();
  // Page names are route keys; what's shown is their label in the reader's language.
  const label = (name: string) => t(`pages.${name as PageName}`);
  const bar = useBarTitle(!wide, label(page));
  // The bar's height, for what is measured against it (the page's period, PeriodPicker.tsx), at any text size or safe
  // area; taken when the bar itself appears, which is after the first render.
  const barSize = useRef<ResizeObserver | null>(null);
  const topbar = useCallback((el: HTMLElement | null) => {
    const root = document.documentElement;
    barSize.current?.disconnect();
    barSize.current = null;
    if (!el) {
      root.style.removeProperty('--topbar-h');
      return;
    }
    barSize.current = new ResizeObserver(() => root.style.setProperty('--topbar-h', `${el.offsetHeight}px`));
    barSize.current.observe(el);
  }, []);
  // Fetch the other pages once idle, so moving between them stays instant.
  useEffect(() => {
    const timer = window.setTimeout(
      () => [...PAGES, SETTINGS].forEach(p => void p.component.fetch().catch(() => {})),
      1500,
    );
    return () => clearTimeout(timer);
  }, []);
  // Overview first, the shown optional pages by group in the person's order, Sources last.
  const shown = (name: string) => PAGES.find(p => p.name === name && !prefs.hiddenPages.includes(name));
  const groups = groupPages(prefs.pageOrder).flatMap(group => {
    const pages = group.pages.flatMap(name => shown(name) ?? []);
    return pages.length ? [{ id: group.id as NavGroup, pages }] : [];
  });
  const visible = [shown('overview'), ...groups.flatMap(group => group.pages), shown('sources')].flatMap(p => p ?? []);
  const quickPages = visible.filter(p => ['overview', 'investments', 'cash-flow'].includes(p.name));
  const current = [...PAGES, SETTINGS].find(p => p.name === page) ?? PAGES[0];
  const Body = current.component;
  // Only these pages use the sub-route for an account; on others it's a tab, even if an id happens to match.
  // The crumb names the account only when the page owns it; an id from the other page is redirected below.
  const subAccount =
    sub && (page === 'investments' || page === 'cash-flow') ? workspace?.accounts.find(a => a.id === sub) : undefined;
  const cashKinds = ['Cash', 'Debt'];
  const ownsSub = subAccount ? (page === 'cash-flow') === cashKinds.includes(subAccount.kind) : false;
  const subName = ownsSub ? subAccount?.name : undefined;
  useEffect(() => {
    if (subAccount && !ownsSub) navigate(page === 'investments' ? 'cash-flow' : 'investments', subAccount.id);
  }, [subAccount?.id, ownsSub]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const listener = (event: Event) =>
      setNotice({ text: (event as CustomEvent<string>).detail, page: routeFromHash(window.location.hash).page });
    window.addEventListener('olvos:notice', listener);
    return () => window.removeEventListener('olvos:notice', listener);
  }, []);
  useEffect(() => setNavOpen(false), [page, sub]);
  useEffect(() => setNotice(n => (n && n.page !== page ? null : n)), [page]);
  // Open the chosen start page when Olvos is opened without a specific address.
  useEffect(() => {
    if (!window.location.hash && prefs.startPage !== 'overview' && visible.some(p => p.name === prefs.startPage)) {
      navigate(prefs.startPage);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Focus mode: only the page, with nothing around it (no sidebar, bars or banner). For this visit only.
  const [focus, setFocus] = useState(false);
  // The assistant beside the page: on every page, out of the way in focus mode (its switch is in the panel's store).
  const assistantHere = !focus;
  // On a phone the top bar keeps hiding amounts and search; the inbox, alerts and assistant are in More, which is
  // marked while anything waits.
  const attention = useAttention();
  const waiting = attention.inbox + attention.alerts;
  const assistant = useAssistantSession();
  const moreTab = useRef<HTMLButtonElement>(null);
  const [attentionInMore, setAttentionInMore] = useState(false);
  // From More: its sheet closes first and is gone (sheets never stack: one leaving would give focus and the page back
  // as it goes), its step out of the history too; then the chosen one opens. Closing that gives focus back to More.
  // If More is still there after a moment, nothing opens and the focus goes back to More, to try again.
  const handing = useRef<(() => void) | null>(null);
  const fromMore = (open: () => void) => {
    handing.current?.();
    setNavOpen(false);
    handing.current = handOver({
      clear: () =>
        !((window.history.state as { dialogs?: number } | null)?.dialogs ?? 0) &&
        document.querySelector('.dialog-backdrop') === null,
      open,
      abort: () => moreTab.current?.focus(),
    });
  };
  // A handover still waiting is dropped when More opens again, the page changes or the shell goes.
  useEffect(() => {
    if (navOpen) handing.current?.();
  }, [navOpen]);
  useEffect(() => () => handing.current?.(), [page]);
  // A link to the assistant's former page opens the panel, over Overview.
  useEffect(() => {
    if (page !== 'assistant') return;
    navigate('overview');
    if (assistantSession.get().button) assistantSession.setOpen(true);
  }, [page]); // eslint-disable-line react-hooks/exhaustive-deps
  // ⌘K / Ctrl+K opens search; Shift+H hides amounts; Shift+F toggles focus mode, Escape leaves it (not while typing).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const typing =
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette(open => !open);
      } else if (!typing && e.shiftKey && !e.metaKey && !e.ctrlKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setHidden(!hidden);
      } else if (!typing && e.shiftKey && !e.metaKey && !e.ctrlKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFocus(on => !on);
      } else if (e.key === 'Escape' && focus && !document.querySelector('[role="dialog"]')) {
        setFocus(false);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hidden, setHidden, focus]);

  function go(name: string) {
    navigate(name);
    setNavOpen(false);
  }

  if (!workspace) {
    return (
      <div className="empty" style={{ minHeight: '100vh', justifyContent: 'center' }}>
        <LogoMark size={36} />
        <strong>{error ? t('shell.workspaceFailed') : t('shell.openingWorkspace')}</strong>
        {error && (
          <>
            <p>{error}</p>
            <Button variant="secondary" onClick={() => void reload()}>
              {t('shell.retryWorkspace')}
            </Button>
          </>
        )}
      </div>
    );
  }

  // The sidebar and phone menu: each group under its name, between Overview and Sources.
  // `skip`: pages another bar already offers (the phone's tab bar), so the list never repeats them.
  const navList = (end?: ReactNode, skip: string[] = []) => (
    <>
      {shown('overview') && !skip.includes('overview') && navButton(shown('overview')!)}
      {groups.map(group => {
        const pages = group.pages.filter(p => !skip.includes(p.name));
        return pages.length ? (
          <div key={group.id} className="nav-section" role="group" aria-labelledby={`nav-group-${group.id}`}>
            <span className="nav-label" id={`nav-group-${group.id}`}>
              {t(`shell.groups.${group.id}`)}
            </span>
            {pages.map(navButton)}
          </div>
        ) : null;
      })}
      {(shown('sources') || end) && (
        <div className="nav-section nav-section-end">
          {shown('sources') && navButton(shown('sources')!)}
          {end}
        </div>
      )}
    </>
  );

  const navButton = ({ name, icon: Icon }: Page) => (
    <button
      key={name}
      className="nav-link"
      aria-current={page === name ? 'page' : undefined}
      title={sidebarCollapsed ? label(name) : undefined}
      onClick={() => go(name)}
    >
      <Icon size={18} />
      <span className="nav-text">{label(name)}</span>
      {name === 'assets' && countedOn(workspace.accounts).length > 0 && (
        <span className="count">{countedOn(workspace.accounts).length}</span>
      )}
    </button>
  );

  return (
    <div className={`shell${sidebarCollapsed ? ' collapsed' : ''}${focus ? ' focus-mode' : ''}`}>
      {focus && (
        <button className="focus-exit" onClick={() => setFocus(false)}>
          <Minimize2 size={15} />
          {t('shell.focusExit')}
        </button>
      )}
      <a
        className="skip-link"
        href="#main-content"
        onClick={event => {
          event.preventDefault();
          document.getElementById('main-content')?.focus();
        }}
      >
        {t('shell.skipToContent')}
      </a>
      <div className="shell-row">
        <aside className="sidebar" aria-label={t('shell.sidebar')}>
          <div className="sidebar-top">
            <a
              className="brand"
              href="#/overview"
              aria-label={t('shell.home')}
              onClick={e => {
                e.preventDefault();
                go('overview');
              }}
            >
              <Logo size={28} wordmark={!sidebarCollapsed} />
            </a>
            <button
              className="icon-btn collapse-btn"
              aria-label={sidebarCollapsed ? t('shell.expandSidebar') : t('shell.collapseSidebar')}
              title={sidebarCollapsed ? t('shell.expandSidebar') : t('shell.collapseSidebar')}
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            >
              {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>
          </div>
          {/* Search and the assistant sit together at the top: the assistant never floats over a figure. */}
          <div className="sidebar-search">
            <button className="search-trigger" onClick={() => setPalette(true)} title={t('shell.searchAnywhere')}>
              <Search size={15} />
              <span className="nav-text grow">{t('shell.searchEllipsis')}</span>
              <kbd className="nav-text">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
            </button>
            <AssistantOpener available={assistantHere} place="side" />
          </div>
          <nav className="nav-group" aria-label={t('shell.mainNavigation')}>
            {navList()}
          </nav>
          <div className="sidebar-foot">
            {wide && (
              <div className="sidebar-tools">
                <InboxSheet />
                <Alerts />
                <button
                  className={`icon-btn${hidden ? ' active' : ''}`}
                  aria-pressed={hidden}
                  aria-label={hidden ? t('shell.showAmounts') : t('shell.hideAmounts')}
                  title={hidden ? t('shell.showAmountsShortcut') : t('shell.hideAmountsShortcut')}
                  onClick={() => setHidden(!hidden)}
                >
                  {hidden ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
                <ThemeToggle />
                <Popover.Root>
                  <Popover.Trigger className="icon-btn" aria-label={t('shell.display')} title={t('shell.display')}>
                    <SlidersHorizontal size={17} />
                  </Popover.Trigger>
                  <Popover.Portal>
                    <Popover.Content
                      aria-label={t('shell.display')}
                      className="category-pop display-pop"
                      side={readsRtl() ? 'left' : 'right'}
                      align="end"
                      sideOffset={10}
                      collisionPadding={12}
                    >
                      <strong>{t('shell.display')}</strong>
                      <label
                        className="option-row"
                        title={
                          fx
                            ? t(fx.stale ? 'shell.exchangeRatesStale' : 'shell.exchangeRates', {
                                provider: fx.provider,
                                date: fx.date,
                              })
                            : fxError
                        }
                      >
                        {t('shell.currency')}
                        <CurrencySelect />
                      </label>
                      <div className="option-row" title={t('shell.detailHint')}>
                        {t('shell.detail')}
                        <Segmented<Detail>
                          label={t('shell.detail')}
                          value={prefs.detail}
                          onChange={prefs.setDetail}
                          options={[
                            { value: 'simple', label: t('shell.simple') },
                            { value: 'advanced', label: t('shell.advanced') },
                          ]}
                        />
                      </div>
                      <HouseholdViewRow />
                    </Popover.Content>
                  </Popover.Portal>
                </Popover.Root>
              </div>
            )}
            {navButton(SETTINGS)}
            {status.enabled && (
              <button
                className="nav-link"
                title={sidebarCollapsed ? t('shell.signOut') : undefined}
                onClick={() => void signOut()}
              >
                <LogOut size={18} />
                <span className="nav-text">{t('shell.signOut')}</span>
              </button>
            )}
          </div>
        </aside>

        <div className="main">
          {!wide && (
            <header ref={topbar} className={`topbar${bar.shown ? ' titled' : ''}`}>
              {/* A page inside another has a way back where a phone app keeps it; the page's name joins it once
                  its own heading has scrolled away. */}
              {sub && !TABBED.has(page) && (
                <button
                  className="icon-btn bar-back"
                  aria-label={t('shell.backTo', { page: label(page) })}
                  title={t('shell.backTo', { page: label(page) })}
                  onClick={() => back(page)}
                >
                  <ChevronLeft size={22} />
                </button>
              )}
              {/* At the top of a main page the bar carries the app's mark, where the page's name will come. */}
              <span className="bar-lead">
                {!(sub && !TABBED.has(page)) && (
                  <span className="bar-brand" aria-hidden>
                    <Logo size={26} wordmark={false} />
                  </span>
                )}
                <span className="bar-title" aria-hidden>
                  {bar.title}
                </span>
              </span>
              <div className="topbar-actions">
                {/* On a phone, the page's period once its own row has scrolled away (PagePeriod). */}
                {current.periodic && workspace.accounts.length > 0 && (
                  <span className="bar-period page-period-copy">
                    <PeriodPicker compact value={period} onChange={setPeriod} />
                  </span>
                )}
                {current.periodic && workspace.accounts.length > 0 && (
                  <span className="hide-sm page-period-copy">
                    <PeriodPicker value={period} onChange={setPeriod} />
                  </span>
                )}
                <span
                  className="hide-sm"
                  title={
                    fx
                      ? t(fx.stale ? 'shell.exchangeRatesStale' : 'shell.exchangeRates', {
                          provider: fx.provider,
                          date: fx.date,
                        })
                      : fxError
                  }
                >
                  <CurrencySelect />
                </span>
                {/* Simple shows the essentials; Advanced adds page views, Customize and the technical sections. */}
                <span className="hide-sm detail-switch" title={t('shell.detailHint')}>
                  <Segmented<Detail>
                    label={t('shell.detail')}
                    value={prefs.detail}
                    onChange={prefs.setDetail}
                    options={[
                      { value: 'simple', label: t('shell.simple') },
                      { value: 'advanced', label: t('shell.advanced') },
                    ]}
                  />
                </span>
                <span className="hide-sm">
                  <InboxSheet />
                </span>
                <span className="hide-sm">
                  <Alerts fromMore />
                </span>
                {/* Hiding amounts and search are one tap wherever this bar shows (phones and tablets), which have no
                    sidebar: hiding is wanted the moment someone looks over a shoulder, and a touch screen has no keys. */}
                <button
                  className={`icon-btn${hidden ? ' active' : ''}`}
                  aria-pressed={hidden}
                  aria-label={hidden ? t('shell.showAmounts') : t('shell.hideAmounts')}
                  onClick={() => setHidden(!hidden)}
                >
                  {hidden ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
                <button className="icon-btn" aria-label={t('shell.search')} onClick={() => setPalette(true)}>
                  <Search size={18} />
                </button>
                <span className="hide-sm">
                  <AssistantOpener available={assistantHere} place="top" />
                </span>
                {/* The theme is also in Settings, so it gives way first where the bar is short of room. */}
                <span className="hide-sm topbar-theme">
                  <ThemeToggle />
                </span>
              </div>
            </header>
          )}

          <main className="content" id="main-content" tabIndex={-1}>
            {wide && (subName || (current.periodic && workspace.accounts.length > 0)) && (
              <div className="page-bar">
                <div className="crumbs">
                  {subName && (
                    <>
                      <button onClick={() => navigate(page)}>{label(page)}</button>
                      <span>/</span>
                      <strong>{subName}</strong>
                    </>
                  )}
                </div>
                {current.periodic && workspace.accounts.length > 0 && (
                  <span className="page-period-copy">
                    <PeriodPicker value={period} onChange={setPeriod} />
                  </span>
                )}
              </div>
            )}
            {/* A member with nothing of their own is not exploring anything: the sample is the admin's. The website's
                demo says what it is whatever it holds. */}
            {(DEMO || (workspace.demo && (status.person?.role !== 'member' || workspace.accounts.length > 0))) && (
              <div className="demo-banner" role="note">
                <Sparkles size={18} className="demo-icon" />
                <span className="grow">
                  <strong>{t(DEMO ? 'shell.demoTitle' : 'shell.sampleTitle')}</strong>
                </span>
                {/* Starting over is the household admin's. Beside a page whose header has its own add button it steps
                    back to secondary, so one action leads. */}
                {DEMO ? (
                  <span className="demo-ways">
                    <BackToWebsite />
                    <GetOlvos />
                  </span>
                ) : (
                  status.person?.role !== 'member' && (
                    <Button
                      variant={PAGES_WITH_ADD.has(page) ? 'secondary' : 'primary'}
                      onClick={() => setStartOwn(true)}
                    >
                      {t('shell.startOwn')}
                    </Button>
                  )
                )}
              </div>
            )}
            {offline && (
              <div className="alert note" role="status">
                <WifiOff size={16} aria-hidden /> {t('shell.offline')}
              </div>
            )}
            <HouseholdViewNotice />
            {notice?.page === page && (
              <div className="alert success" role="status">
                {notice.text}
                <button aria-label={t('shell.dismiss')} onClick={() => setNotice(null)}>
                  <X size={15} />
                </button>
              </div>
            )}
            {insightsError && (
              <div className="alert error" role="alert">
                <span>{insightsError}</span>
                <Button variant="secondary" onClick={retryInsights}>
                  {t('shell.retryHistory')}
                </Button>
              </div>
            )}
            {missing ? (
              <NotFound to={label('overview')} onGo={() => navigate('overview')} />
            ) : (
              <Suspense fallback={<PageSkeleton />}>
                <Body />
              </Suspense>
            )}
          </main>
        </div>
      </div>
      <nav className="mobile-nav" aria-label={t('shell.quickNavigation')}>
        {quickPages.map(({ name, icon: Icon }) => (
          <button
            key={name}
            aria-current={page === name ? 'page' : undefined}
            onClick={() => {
              // Pressing the tab you are on goes back to the top of its page, as tab bars do.
              if (page === name && !sub) window.scrollTo({ top: 0, behavior: reducedMotion() ? 'instant' : 'smooth' });
              else go(name);
            }}
          >
            <Icon size={20} />
            <span>{label(name)}</span>
          </button>
        ))}
        <button
          ref={moreTab}
          aria-label={waiting ? t('shell.morePagesWaiting', { count: waiting }) : t('shell.morePages')}
          aria-haspopup="dialog"
          aria-expanded={navOpen}
          aria-current={!quickPages.some(p => p.name === page) ? 'page' : undefined}
          onClick={() => {
            // Taken as the press is made: opening the sheet stops the page scrolling, which takes away a scrollbar
            // and can widen the page past a phone's. The group shows if the top bar's buttons were hidden then.
            setAttentionInMore(matchMedia(PHONE_BAR).matches);
            setNavOpen(true);
          }}
        >
          <span className="more-icon">
            <Menu size={20} />
            {waiting > 0 && <span className="more-dot" aria-hidden />}
          </span>
          <span>{t('shell.more')}</span>
        </button>
      </nav>
      {navOpen && (
        <Dialog title={t('shell.more')} onClose={() => setNavOpen(false)}>
          {/* What waits for a look, above the pages (the top bar doesn't carry them on a phone). */}
          {attentionInMore && (
            <div className="mobile-menu-attention" role="group" aria-labelledby="nav-group-waiting">
              <span className="nav-label" id="nav-group-waiting">
                {t('shell.waitingGroup')}
              </span>
              <button className="nav-link" onClick={() => fromMore(() => openAttention('inbox', moreTab.current))}>
                <Inbox size={18} />
                <span className="nav-text">{t('shell.inbox')}</span>
                {attention.inbox > 0 && <span className="count">{attention.inbox}</span>}
              </button>
              <button className="nav-link" onClick={() => fromMore(() => openAttention('alerts', moreTab.current))}>
                <Bell size={18} />
                <span className="nav-text">{t('shell.alerts')}</span>
                {attention.alerts > 0 && <span className="count">{attention.alerts}</span>}
              </button>
              {assistantHere && assistant.button && (
                <button className="nav-link" onClick={() => fromMore(() => assistantSession.setOpen(true))}>
                  <Sparkles size={18} />
                  <span className="nav-text">{t('shell.assistant')}</span>
                </button>
              )}
            </div>
          )}
          <nav className="mobile-menu" aria-label={t('shell.mainNavigation')}>
            {/* The pages the tab bar doesn't carry, in one list (groups of one would only label a page with its
                section); then what sets the app up, under its own name, apart from the pages. */}
            <div className="nav-section" role="group" aria-labelledby="nav-group-pages">
              <span className="nav-label" id="nav-group-pages">
                {t('shell.pages')}
              </span>
              {groups
                .flatMap(group => group.pages)
                .filter(p => !quickPages.some(q => q.name === p.name))
                .map(navButton)}
            </div>
            <div className="nav-section nav-section-end" role="group" aria-labelledby="nav-group-setup">
              <span className="nav-label" id="nav-group-setup">
                {t('shell.groups.setup')}
              </span>
              {shown('sources') && navButton(shown('sources')!)}
              {navButton(SETTINGS)}
            </div>
          </nav>
          {/* How the app looks and what it counts in: a phone's top bar has no room for these. */}
          <div className="mobile-menu-display" role="group" aria-labelledby="nav-group-display">
            <span className="nav-label" id="nav-group-display">
              {t('shell.displayGroup')}
            </span>
            <div className="option-row">
              <Moon size={18} aria-hidden />
              <span>{t('shell.theme')}</span>
              <Segmented<Theme>
                label={t('shell.theme')}
                value={prefs.theme}
                onChange={prefs.setTheme}
                options={[
                  { value: 'light', label: t('shell.light') },
                  { value: 'dark', label: t('shell.dark') },
                  { value: 'system', label: t('shell.system') },
                ]}
              />
            </div>
            <div className="option-row" title={t('shell.detailHint')}>
              <SlidersHorizontal size={18} aria-hidden />
              <span>{t('shell.detail')}</span>
              <Segmented<Detail>
                label={t('shell.detail')}
                value={prefs.detail}
                onChange={prefs.setDetail}
                options={[
                  { value: 'simple', label: t('shell.simple') },
                  { value: 'advanced', label: t('shell.advanced') },
                ]}
              />
            </div>
            <div className="option-row">
              <Coins size={18} aria-hidden />
              <span>{t('shell.currency')}</span>
              <CurrencySelect />
            </div>
            <HouseholdViewRow icon={<Users size={18} aria-hidden />} />
          </div>
          {/* Signing out is rare and not urgent: at the foot, away from the pages. */}
          {status.enabled && (
            <div className="mobile-menu-foot">
              <button type="button" className="nav-link" onClick={() => void signOut()}>
                <LogOut size={18} />
                <span className="nav-text">{t('shell.signOut')}</span>
              </button>
            </div>
          )}
        </Dialog>
      )}
      {/* Out of the way in focus mode. */}
      <AssistantPanel available={assistantHere} />
      {assistantHere && <SelectionAsk />}
      {palette && (
        <CommandPalette
          pages={[...visible, SETTINGS]}
          focus={focus}
          onFocus={() => setFocus(!focus)}
          onClose={() => setPalette(false)}
        />
      )}
      {startOwn && (
        <Suspense fallback={null}>
          <StartOwnData onClose={() => setStartOwn(false)} />
        </Suspense>
      )}
    </div>
  );
}
