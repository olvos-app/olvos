// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings: a searchable list of sections beside the open one.
import '../i18n/text/settings';

import {
  ArrowLeft,
  Bell,
  Blocks,
  ChartCandlestick,
  ChevronRight,
  DatabaseBackup,
  Handshake,
  HeartHandshake,
  Info,
  KeyRound,
  Landmark,
  Monitor,
  Palette,
  Search,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Tags,
  Users,
} from 'lucide-react';
import { type ComponentType, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useAuth } from '../app/auth';
import { usePreferences } from '../app/preferences';
import { useRoute } from '../app/router';
import { ActivityLog } from '../components/settings/ActivityLog';
import { AiProviders } from '../components/settings/AiProviders';
import { Beneficiaries } from '../components/settings/Beneficiaries';
import { DataHealth } from '../components/settings/DataHealth';
import { Household } from '../components/settings/Household';
import { HouseholdAgreement } from '../components/settings/HouseholdAgreement';
import { MarketData } from '../components/settings/MarketData';
import { McpTokens } from '../components/settings/McpTokens';
import { Securities } from '../components/settings/Securities';
import { ComponentCatalogue } from '../components/ui/ComponentCatalogue';
import { NotFound } from '../components/ui/NotFound';
import { NotInDemo } from '../components/ui/NotInDemo';
import { NamedByPage } from '../components/ui/SectionHeading';
import { DEMO } from '../lib/server';
import { GROUPS, type Section, sectionListed, SECTIONS } from '../lib/settingsCatalogue';
import { About } from './settings/About';
import { AlertPreferences } from './settings/Alerts';
import { Appearance } from './settings/Appearance';
import { CategoryRules } from './settings/CategoryRules';
import { Data } from './settings/Data';
import { Display, languageShown } from './settings/Display';
import { Security } from './settings/Security';

/** What the website's live demo leaves out: sections that take keys, passwords, addresses or backups. */
const LEFT_OUT: readonly Section[] = DEMO
  ? ['market', 'alerts', 'tokens', 'assistant', 'household', 'beneficiaries', 'data']
  : [];

const ICONS: Record<Section, ComponentType<{ size?: number }>> = {
  appearance: Palette,
  display: Monitor,
  market: ChartCandlestick,
  alerts: Bell,
  tokens: KeyRound,
  assistant: Sparkles,
  categories: Tags,
  securities: Landmark,
  security: ShieldCheck,
  household: Users,
  agreement: Handshake,
  beneficiaries: HeartHandshake,
  data: DatabaseBackup,
  health: Stethoscope,
  about: Info,
  components: Blocks,
};

/**
 * Two panes: search and grouped sections on the side, the open section beside them; on a narrow screen they take
 * turns. Arriving from a search marks the first matching setting.
 */
export function Settings() {
  const { sub, navigate } = useRoute();
  const { detail, language } = usePreferences();
  const { t } = useTranslation('settings');
  const advanced = detail === 'advanced';
  const section: Section | null = (SECTIONS as readonly string[]).includes(sub) ? (sub as Section) : null;
  // Exchange rates live in Tools; #/settings/rates links redirect there.
  useEffect(() => {
    if (sub === 'rates') navigate('tools', 'rates', {}, { replace: true });
  }, [sub]); // eslint-disable-line react-hooks/exhaustive-deps
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const { status } = useAuth();
  const admin = !status.person || status.person.role === 'admin';
  const listed = (s: Section) => sectionListed(s, { admin, advanced, current: section });
  const about = (s: Section) =>
    s === 'components'
      ? ''
      : s === 'display' && !languageShown(language)
        ? t('nav.about.displayOneLanguage')
        : t(`nav.about.${s}`);
  const matches = (s: Section) =>
    !needle ||
    `${t(`nav.sections.${s}`)} ${about(s)} ${t(`nav.keywords.${s as Exclude<Section, 'components'>}`)}`
      .toLowerCase()
      .includes(needle);
  const groups = GROUPS.map(g => ({ ...g, sections: g.sections.filter(s => listed(s) && matches(s)) })).filter(
    g => g.sections.length,
  );
  // What a search was followed to, new each time, so a hit in the section already open is found too.
  const [arrival, setArrival] = useState<{ needle: string; section: Section } | null>(null);
  const open = (s: Section) => {
    navigate('settings', s);
    setArrival(needle ? { needle, section: s } : null);
  };
  // With no section in the address, a wide screen shows the first; a phone shows the list alone.
  const shown: Section = section ?? 'appearance';

  // Opened from a search: the first setting in the section that matches is brought into view, focused and marked a
  // moment; a section that only matches by its keywords takes focus at its heading.
  const content = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const side = useRef<HTMLElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Elsewhere by now, by Back or another link: there is nothing left to bring into view.
    if (arrival && arrival.section !== section) {
      setArrival(null);
      // Its focus went with it, so the search it came from has it again.
      if (!side.current?.contains(document.activeElement)) search.current?.focus({ preventScroll: true });
    }
    if (!arrival || arrival.section !== section) return;
    let found: HTMLElement | null = null;
    const mark = () => {
      const rows = content.current?.querySelectorAll<HTMLElement>('.setting-row') ?? [];
      found = [...rows].find(row => row.textContent?.toLowerCase().includes(arrival.needle)) ?? null;
      if (!found) return false;
      found.classList.add('found');
      found.scrollIntoView({ block: 'center', behavior: 'instant' });
      // The choice that was searched for, else the choices as a group or the one control: never one of several that
      // wasn't asked for, nor a text field (focusing one would raise a phone's keyboard).
      const controls = [
        ...found.querySelectorAll<HTMLElement>(
          'button:not(:disabled), select, a[href], input:is([type="checkbox"], [type="radio"], [type="range"])',
        ),
      ];
      // A choice only when the search names it alone: several that match are the group's to offer.
      const matching = controls.filter(control => control.textContent?.toLowerCase().includes(arrival.needle));
      const named = matching.length === 1 ? matching[0] : undefined;
      const group = found.querySelector<HTMLElement>('[role="group"], [role="radiogroup"]');
      const target = named ?? group ?? (controls.length === 1 ? controls[0] : found);
      if (!controls.includes(target)) target.tabIndex = -1;
      target.focus({ preventScroll: true });
      return true;
    };
    // Some sections load what they show; give them a moment before looking again.
    const timer = mark()
      ? undefined
      : window.setTimeout(() => {
          if (mark()) return;
          heading.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
          heading.current?.focus({ preventScroll: true });
        }, 400);
    // Whatever the person does next takes over from a look still to come (the press that opened it is earlier).
    const started = performance.now();
    const cancel = (event: Event) => event.timeStamp > started && window.clearTimeout(timer);
    const INPUT = ['keydown', 'pointerdown', 'wheel', 'touchmove'] as const;
    for (const name of INPUT) window.addEventListener(name, cancel, { passive: true, capture: true });
    const clear = window.setTimeout(() => found?.classList.remove('found'), 2400);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(clear);
      for (const name of INPUT) window.removeEventListener(name, cancel, { capture: true });
      found?.classList.remove('found');
    };
  }, [arrival, section]);

  const offered = LEFT_OUT.includes(shown) ? null : shown;

  // The page names the section, so a card repeating that name keeps its heading for screen readers only (NamedByPage).
  const title = t(`nav.sections.${shown}`);

  const nav = (
    <nav className="settings-nav" aria-label={t('nav.label')}>
      {groups.map(group => (
        <section className="settings-nav-group" key={group.id} aria-labelledby={`settings-group-${group.id}`}>
          <h2 id={`settings-group-${group.id}`}>{t(`nav.groups.${group.id}`)}</h2>
          <ul>
            {group.sections.map(s => {
              const SectionIcon = ICONS[s];
              return (
                <li key={s} className="settings-nav-item" data-shown={s === shown || undefined}>
                  <span className="settings-icon" aria-hidden>
                    <SectionIcon size={16} />
                  </span>
                  <span className="settings-nav-text">
                    {/* The name is the button; it stretches over the whole row, so the row opens the section. */}
                    <button
                      className="settings-nav-open"
                      aria-current={s === section ? 'page' : undefined}
                      aria-describedby={`settings-about-${s}`}
                      onClick={() => open(s)}
                    >
                      {t(`nav.sections.${s}`)}
                    </button>
                    <small id={`settings-about-${s}`}>{about(s)}</small>
                  </span>
                  <ChevronRight className="settings-nav-chevron" size={16} aria-hidden />
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {!groups.length && <p className="muted">{t('nav.noMatch', { query })}</p>}
    </nav>
  );

  const Icon = ICONS[shown];
  // A section that doesn't exist says so (rates moved to Tools and is followed there).
  if (sub && !section && sub !== 'rates') {
    return <NotFound to={t('pages.settings', { ns: 'common' })} onGo={() => navigate('settings')} />;
  }
  return (
    <div className="settings-layout" data-open={section ? 'section' : 'list'}>
      <div className="settings-panes">
        <aside className="settings-side" ref={side}>
          <div className="page-head settings-list-head">
            <div>
              <h1>{t('page.title')}</h1>
              <p>{t('page.intro')}</p>
            </div>
          </div>
          <div className="settings-finder">
            <Search size={16} aria-hidden />
            <input
              ref={search}
              type="search"
              aria-label={t('nav.search')}
              placeholder={t('nav.find')}
              value={query}
              onChange={e => {
                setQuery(e.target.value);
                setArrival(null);
              }}
              onKeyDown={e => {
                const first = groups[0]?.sections[0];
                if (e.key === 'Enter' && needle && first) open(first);
              }}
            />
          </div>
          {nav}
        </aside>
        <div className="settings-main">
          <div className="settings-head">
            {/* When the panes take turns beside the sidebar (a narrow window, or the assistant docked), this is the way
                back to the list; on a phone the bar has it. */}
            <button className="text-button settings-back" onClick={() => navigate('settings')}>
              <ArrowLeft size={15} />
              {t('nav.all')}
            </button>
            <div className="settings-title">
              <span className="settings-icon" aria-hidden>
                <Icon size={20} />
              </span>
              <div>
                <h1 ref={heading} tabIndex={-1}>
                  {title}
                </h1>
                {about(shown) && <p>{about(shown)}</p>}
              </div>
            </div>
          </div>
          <div className="stack settings-content" ref={content}>
            <NamedByPage.Provider value={title}>
              {!offered && <NotInDemo />}
              {shown === 'appearance' && <Appearance />}
              {shown === 'display' && <Display />}
              {offered === 'market' && <MarketDataSection />}
              {offered === 'alerts' && <AlertPreferences />}
              {offered === 'tokens' && <McpTokens />}
              {offered === 'assistant' && <AiProviders />}
              {shown === 'categories' && <CategoryRules />}
              {shown === 'securities' && <Securities />}
              {shown === 'security' && (
                <>
                  <Security />
                  <ActivityLog />
                </>
              )}
              {offered === 'household' &&
                (admin ? <Household /> : <p className="card settings-card muted">{t('household.adminOnly')}</p>)}
              {shown === 'agreement' && <HouseholdAgreement />}
              {offered === 'beneficiaries' && <Beneficiaries />}
              {offered === 'data' && <Data />}
              {shown === 'health' && <DataHealth />}
              {shown === 'about' && <About />}
              {shown === 'components' && <ComponentCatalogue />}
            </NamedByPage.Provider>
          </div>
        </div>
      </div>
    </div>
  );
}

function MarketDataSection() {
  const { pricesForcedOff } = usePreferences();
  return <MarketData forcedOff={pricesForcedOff} />;
}
