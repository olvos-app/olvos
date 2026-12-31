// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Command palette (⌘K / Ctrl+K): jump to any page, account or setting, or run an action, by typing.
import '../../i18n/text/accounts';
import '../../i18n/text/settings';

import {
  ArrowLeftRight,
  ArrowRight,
  CalendarClock,
  Coins,
  CornerDownLeft,
  Eye,
  EyeOff,
  Layers,
  LayoutGrid,
  LogOut,
  Maximize2,
  Mic,
  Minimize2,
  Monitor,
  Moon,
  Palette,
  Plus,
  Search,
  Settings2,
  Sparkles,
  Sun,
  Tag,
  Upload,
  Wallet,
} from 'lucide-react';
import { type ComponentType, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { CATEGORIES } from '../../../shared/cashflow/categories.mjs';
import { appLocale } from '../../../shared/core/locale.mjs';
import { useAuth } from '../../app/auth';
import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { useModel } from '../../app/useModel';
import { usePhone } from '../../app/useWide';
import { accountPage } from '../../lib/accountPage';
import { getAiProviders } from '../../lib/api/assistant';
import { getRecurring } from '../../lib/api/cashflow';
import { assistantSession, useAssistantSession } from '../../lib/assistantSession';
import { categoryName } from '../../lib/categoryName';
import { currencyName, currencyOrder } from '../../lib/currencies';
import { dialogStep } from '../../lib/dialogsteps';
import { combinedHoldings } from '../../lib/investments';
import { currentOpener } from '../../lib/opener';
import { listedSections } from '../../lib/settingsCatalogue';
import { agreeToVoice, canListen, spokenSearch, useListening, voiceAgreed } from '../../lib/speech';
import { Button } from '../ui/primitives/button';

export type Command = {
  id: string;
  group: string;
  label: string;
  hint?: string;
  /** More words it is found by, never shown (what a setting does, another name for a page). */
  words?: string;
  /** A keyboard shortcut for it: shown where there is a keyboard to press it on, not on a touch screen. */
  keys?: string;
  icon: ComponentType<{ size?: number }>;
  run: () => void;
};

export function CommandPalette({
  pages,
  focus = false,
  onFocus,
  onClose,
}: {
  /** Focus mode is on: the action offers to leave it. */
  focus?: boolean;
  onFocus?: () => void;
  pages: { name: string; icon: ComponentType<{ size?: number }> }[];
  onClose: () => void;
}) {
  const model = useModel();
  const { t } = useTranslation('settings');
  const { t: tc } = useTranslation('common');
  const { t: ta } = useTranslation('accounts');
  const { navigate } = useRoute();
  const prefs = usePreferences();
  const { status, signOut } = useAuth();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  // Whether any AI provider can answer: with none, asking leads to its setup, and the entry says so. Unknown until read.
  const { button: assistant } = useAssistantSession();
  const [canAsk, setCanAsk] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    getAiProviders().then(
      setup => live && setCanAsk(setup.providers.some(p => p.ready)),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  // Recurring bills, read once as search opens: typing a payee's name finds its bill. Without them search still works.
  const [bills, setBills] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    let live = true;
    getRecurring(prefs.currency).then(
      data => live && setBills(data.items.filter(item => item.active).map(({ id, name }) => ({ id, name }))),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [prefs.currency]);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // Speaking searches like typing: what's heard becomes the search, without the words around a command. Nothing runs
  // on its own; the person picks a result. A notice says where speech becomes text before the first time.
  const [voiceNotice, setVoiceNotice] = useState(false);
  const listen = useListening(appLocale(), (words, final) => {
    setQuery(final ? spokenSearch(words) : words);
    if (final) input.current?.focus();
  });
  const startListening = () => {
    if (!voiceAgreed()) setVoiceNotice(true);
    else listen.start();
  };

  const commands = useMemo<Command[]>(() => {
    const go =
      (page: string, sub = '') =>
      () =>
        navigate(page, sub);
    const out: Command[] = pages.map(p => ({
      id: `page:${p.name}`,
      group: tc('palette.goTo'),
      label: tc(`pages.${p.name as 'overview'}`),
      words: tc(`palette.pageWords.${p.name as 'overview'}`, { defaultValue: '' }),
      icon: p.icon,
      run: go(p.name),
    }));
    // Parts of a page known by their own name: budgets, and each report.
    if (pages.some(p => p.name === 'cash-flow')) {
      out.push({
        id: 'part:budgets',
        group: tc('palette.goTo'),
        label: tc('palette.budgets'),
        hint: tc('pages.cash-flow'),
        icon: Wallet,
        run: () => navigate('cash-flow', '', { section: 'budgets' }),
      });
      for (const view of ['table', 'flow', 'months', 'year', 'tax'] as const) {
        out.push({
          id: `report:${view}`,
          group: tc('palette.reports'),
          label: tc(`palette.report.${view}`),
          hint: tc('palette.reportHint'),
          icon: Search,
          run: () => navigate('cash-flow', 'reports', view === 'table' ? {} : { view }),
        });
      }
    }
    for (const a of model.workspace.accounts) {
      out.push({
        id: `account:${a.id}`,
        group: tc('palette.accounts'),
        label: a.name,
        hint: [a.institution !== 'Manual' && a.institution, ta(`groups.${a.kind as 'Cash'}`, { defaultValue: a.kind })]
          .filter(Boolean)
          .join(', '),
        icon: Wallet,
        run: go(...accountPage(a)),
      });
    }
    // Categories: typing one opens Cash flow's payments in it, an exact filter rather than a word search.
    for (const name of CATEGORIES) {
      out.push({
        id: `category:${name}`,
        group: tc('palette.categories'),
        label: categoryName(name),
        hint: tc('palette.categoryHint'),
        icon: Tag,
        run: () => navigate('cash-flow', '', { category: name }),
      });
    }
    // Recurring bills: typing a payee opens its bill's details in Cash flow.
    for (const bill of bills) {
      out.push({
        id: `bill:${bill.id}`,
        group: tc('palette.bills'),
        label: bill.name,
        hint: tc('palette.billHint'),
        icon: CalendarClock,
        run: () => navigate('cash-flow', '', { section: 'insights', bill: bill.id }),
      });
    }
    // Holdings: typing a ticker or a name finds it and opens its own page.
    for (const h of combinedHoldings(model.investments, model.insightsFor, model.value).filter(h => h.positions > 0)) {
      out.push({
        id: `holding:${h.key}`,
        group: tc('palette.holdings'),
        label: h.symbol && h.symbol !== h.name ? `${h.symbol}, ${h.name}` : h.name,
        hint: h.isin ?? undefined,
        icon: Coins,
        run: () => navigate('investments', 'holding', { key: h.key }),
      });
    }
    out.push(
      {
        id: 'hide',
        group: tc('palette.actions'),
        label: prefs.hidden ? tc('palette.showAmounts') : tc('palette.hideAmounts'),
        keys: tc('palette.shortcutHide'),
        icon: prefs.hidden ? Eye : EyeOff,
        run: () => prefs.setHidden(!prefs.hidden),
      },
      ...(onFocus
        ? [
            {
              id: 'focus',
              group: tc('palette.actions'),
              label: focus ? tc('palette.focusOff') : tc('palette.focusOn'),
              hint: tc('palette.focusHint'),
              keys: tc('palette.shortcutFocus'),
              icon: focus ? Minimize2 : Maximize2,
              run: onFocus,
            },
          ]
        : []),
      {
        id: 'theme:light',
        group: tc('palette.actions'),
        label: tc('palette.lightTheme'),
        icon: Sun,
        run: () => prefs.setTheme('light'),
      },
      {
        id: 'theme:dark',
        group: tc('palette.actions'),
        label: tc('palette.darkTheme'),
        icon: Moon,
        run: () => prefs.setTheme('dark'),
      },
      {
        id: 'theme:system',
        group: tc('palette.actions'),
        label: tc('palette.systemTheme'),
        icon: Monitor,
        run: () => prefs.setTheme('system'),
      },
      {
        id: 'detail',
        group: tc('palette.actions'),
        label: prefs.detail === 'simple' ? tc('palette.advancedView') : tc('palette.simpleView'),
        hint: prefs.detail === 'simple' ? tc('palette.advancedHint') : tc('palette.simpleHint'),
        icon: Layers,
        run: () => prefs.setDetail(prefs.detail === 'simple' ? 'advanced' : 'simple'),
      },
    );
    out.push(
      {
        id: 'add-holding',
        group: tc('palette.actions'),
        label: tc('palette.addHolding'),
        hint: tc('palette.addHoldingHint'),
        icon: Plus,
        run: () => navigate('investments', '', { add: '1' }),
      },
      {
        id: 'add-account',
        group: tc('palette.actions'),
        label: tc('palette.addAccount'),
        hint: tc('palette.addAccountHint'),
        icon: Plus,
        run: () => navigate('assets', '', { add: '1' }),
      },
      {
        id: 'import',
        group: tc('palette.actions'),
        label: tc('palette.importStatement'),
        hint: tc('palette.importStatementHint'),
        icon: Upload,
        run: () => navigate('cash-flow', '', { import: '1' }),
      },
      {
        id: 'rates',
        group: tc('palette.actions'),
        label: tc('tools.items.rates.name'),
        hint: tc('tools.items.rates.body'),
        icon: Coins,
        run: () => navigate('tools', 'rates'),
      },
      {
        id: 'convert',
        group: tc('palette.actions'),
        label: tc('palette.convert'),
        hint: tc('palette.convertHint'),
        icon: ArrowLeftRight,
        run: () => navigate('tools'),
      },
    );
    if (prefs.detail === 'advanced') {
      out.push({
        id: 'customize',
        group: tc('palette.actions'),
        label: tc('palette.customize'),
        icon: LayoutGrid,
        run: () => {
          navigate('overview');
          // The overview opens its editor when it hears this (after it has rendered).
          setTimeout(() => window.dispatchEvent(new Event('olvos:customize')), 0);
        },
      });
    }
    // Every settings section this person sees, from the same list as Settings' own navigation, found by what it does
    // as well as by name (the same words the settings search uses).
    const admin = !status.person || status.person.role === 'admin';
    for (const section of listedSections({ admin, advanced: prefs.detail === 'advanced' })) {
      if (section === 'components') continue;
      out.push({
        id: `settings:${section}`,
        group: tc('palette.settings'),
        label: t(`nav.sections.${section}`),
        words: t(`nav.keywords.${section}`),
        icon: section === 'appearance' ? Palette : Settings2,
        run: go('settings', section),
      });
    }
    for (const code of currencyOrder()) {
      out.push({
        id: `currency:${code}`,
        group: tc('palette.currency'),
        label: tc('palette.showTotalsIn', { code }),
        hint: currencyName(code),
        icon: Coins,
        run: () => prefs.setCurrency(code),
      });
    }
    if (status.enabled) {
      out.push({
        id: 'signout',
        group: tc('palette.actions'),
        label: tc('palette.signOut'),
        icon: LogOut,
        run: () => void signOut(),
      });
    }
    return out;
  }, [model, pages, prefs, status.enabled, status.person, navigate, signOut, t, ta, tc, focus, onFocus, bills]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    // Only a few accounts show before anything is typed; the rest waits for a search.
    if (!q) {
      return commands
        .filter(
          c =>
            !['currency:', 'account:', 'holding:', 'category:', 'bill:', 'part:', 'report:'].some(kind =>
              c.id.startsWith(kind),
            ),
        )
        .concat(commands.filter(c => c.id.startsWith('account:')).slice(0, 5));
    }
    const words = q.split(/\s+/);
    // Whatever is typed can also be searched for among the transactions, after anything it names directly.
    const search: Command = {
      id: 'transactions',
      group: tc('palette.actions'),
      label: tc('palette.searchTransactions', { query: query.trim() }),
      hint: tc('palette.searchTransactionsHint'),
      icon: Search,
      run: () => navigate('cash-flow', '', { q: query.trim() }),
    };
    // Or asked of the assistant, which opens with the question asked; not when it is turned off on this device.
    const ask: Command = {
      id: 'assistant',
      group: tc('palette.actions'),
      label: tc(canAsk === false ? 'palette.setUpToAsk' : 'palette.askAssistant', { query: query.trim() }),
      hint: tc(canAsk === false ? 'palette.setUpToAskHint' : 'palette.askAssistantHint'),
      icon: Sparkles,
      // Asked in the panel beside this page, so what's on screen stays.
      run: () => {
        assistantSession.ask(query);
        assistantSession.setOpen(true);
      },
    };
    const found = commands
      .map(c => ({ c, text: `${c.label} ${c.hint ?? ''} ${c.words ?? ''} ${c.group}`.toLowerCase() }))
      .filter(({ text }) => words.every(w => text.includes(w)))
      .sort(
        (a, b) =>
          Number(!a.c.label.toLowerCase().startsWith(words[0])) - Number(!b.c.label.toLowerCase().startsWith(words[0])),
      )
      .map(({ c }) => c)
      .slice(0, 38)
      .concat(search, assistant ? ask : []);
    // Each group once, in the order its best match comes.
    const groups = [...new Set(found.map(c => c.group))];
    return groups.flatMap(group => found.filter(c => c.group === group));
  }, [commands, query, navigate, tc, canAsk, assistant]);

  // Closing gives the focus back to what opened search, as a dialog does, unless a chosen result moved it elsewhere.
  // Taken as it first draws, before its own field takes the focus.
  const [opener] = useState(currentOpener);
  const scrim = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The page behind is out of reach while search is open: everything beside it, up to the body.
    const behind: HTMLElement[] = [];
    for (let el: HTMLElement | null = scrim.current; el && el !== document.body; el = el.parentElement) {
      for (const other of el.parentElement?.children ?? []) {
        if (other !== el && other instanceof HTMLElement && !other.inert) behind.push(other);
      }
    }
    for (const el of behind) el.inert = true;
    return () => {
      for (const el of behind) el.inert = false;
      const lost = !document.activeElement || document.activeElement === document.body;
      if (lost && opener?.isConnected) opener.focus();
    };
  }, [opener]);
  // A phone's field is narrow: a short word, not a list that would be cut off.
  const phone = usePhone();
  // Back closes search as Cancel does, before it changes the page.
  const close = useRef(onClose);
  close.current = onClose;
  // Heard on the page, not the panel: Tab in Safari takes the focus out of the panel, and Escape still closes it.
  useEffect(() => {
    function leave(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      close.current();
    }
    document.addEventListener('keydown', leave);
    return () => document.removeEventListener('keydown', leave);
  }, []);
  useEffect(() => dialogStep(() => close.current()), []);
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  function run(command?: Command) {
    if (!command) return;
    onClose();
    command.run();
  }

  let lastGroup = '';
  return (
    <div ref={scrim} className="palette-scrim" onMouseDown={onClose}>
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label={tc('palette.dialog')}
        onMouseDown={e => e.stopPropagation()}
      >
        <label className="palette-input">
          <Search size={17} />
          <input
            ref={input}
            autoFocus
            aria-label={tc('palette.searchLabel')}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={shown[active] ? `cmd-${shown[active].id}` : undefined}
            placeholder={phone ? tc('palette.searchShort') : tc('palette.searchPlaceholder')}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive(i => Math.min(shown.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive(i => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                run(shown[active]);
              }
            }}
          />
          {canListen() && (
            <button
              type="button"
              className={`icon-btn palette-mic${listen.listening ? ' listening' : ''}`}
              aria-label={listen.listening ? tc('palette.stopListening') : tc('palette.speak')}
              title={listen.listening ? tc('palette.stopListening') : tc('palette.speak')}
              aria-pressed={listen.listening}
              onClick={() => (listen.listening ? listen.stop() : startListening())}
            >
              <Mic size={16} />
            </button>
          )}
          <kbd aria-hidden="true">Esc</kbd>
        </label>
        {/* On a phone search is a screen of its own: Cancel leaves it, beside the field, as phone apps keep it. */}
        <button type="button" className="text-button palette-cancel" onClick={onClose}>
          {tc('palette.cancel')}
        </button>
        {voiceNotice && (
          <div className="palette-voice-notice" role="group" aria-label={tc('palette.voiceTitle')}>
            <p>{tc('palette.voiceNotice')}</p>
            <div className="palette-voice-actions">
              <button type="button" className="text-button" onClick={() => setVoiceNotice(false)}>
                {tc('palette.voiceNotNow')}
              </button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  agreeToVoice();
                  setVoiceNotice(false);
                  listen.start();
                }}
              >
                {tc('palette.voiceAgree')}
              </Button>
            </div>
          </div>
        )}
        {listen.listening && (
          <p className="palette-listening" role="status">
            {tc('palette.listening')}
          </p>
        )}
        {listen.error && (
          <p className="palette-listening" role="alert">
            {tc(
              listen.error === 'insecure-context'
                ? 'palette.voiceInsecure'
                : listen.error === 'service-not-allowed' || listen.error === 'unavailable'
                  ? 'palette.voiceServiceUnavailable'
                  : listen.error === 'not-allowed'
                    ? 'palette.voiceBlocked'
                    : 'palette.voiceFailed',
            )}
          </p>
        )}
        <div className="palette-list" id="palette-list" role="listbox" ref={list}>
          {shown.map((c, i) => {
            const heading = c.group !== lastGroup ? c.group : null;
            lastGroup = c.group;
            const Icon = c.icon;
            return (
              <div key={c.id}>
                {heading && <div className="palette-group">{heading}</div>}
                <div
                  id={`cmd-${c.id}`}
                  role="option"
                  aria-selected={i === active}
                  className="palette-item"
                  onMouseMove={() => setActive(i)}
                  onClick={() => run(c)}
                >
                  <Icon size={16} />
                  <span className="grow">
                    {c.label}
                    {/* The space keeps the two apart when read out as one name. */}
                    {c.hint && <small> {c.hint}</small>}
                  </span>
                  {c.keys && (
                    <kbd className="palette-keys" aria-hidden="true">
                      {c.keys}
                    </kbd>
                  )}
                  {i === active ? <CornerDownLeft size={14} /> : <ArrowRight size={14} className="palette-arrow" />}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
