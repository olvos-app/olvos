// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Accounts & assets: everything owned and owed, grouped by type, with totals and how fresh each value is.
import '../i18n/text/accounts';

import * as Menu from '@radix-ui/react-dropdown-menu';
import { Clock3, CreditCard, MoreHorizontal, Pencil, Plus, RefreshCw, Scale, Search, Wallet } from 'lucide-react';
import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { locked } from '../../shared/accounts/accountstatus.mjs';
import { linkedEquity, loanProjection } from '../../shared/accounts/loans.mjs';
import { owned } from '../../shared/core/domain.mjs';
import { DAY, localDate } from '../../shared/core/period.mjs';
import { useData } from '../app/data';
import { ownersLabel, useHouseholdPeople } from '../app/household';
import { usePreferences } from '../app/preferences';
import { useRoute } from '../app/router';
import { useAccountLines, useModel } from '../app/useModel';
import { useNetWorthMonths } from '../app/useNetWorthMonths';
import { usePhone } from '../app/useWide';
import { AccountDialog } from '../components/accounts/AccountDialog';
import { AssetPage } from '../components/accounts/AssetPage';
import { ComingFree } from '../components/accounts/ComingFree';
import { LoanCard } from '../components/accounts/LoanCard';
import { UpdateValue } from '../components/accounts/UpdateValue';
import { colorAt } from '../components/charts/charts';
import { MiniRing } from '../components/charts/Mini';
import { Sparkline } from '../components/charts/Sparkline';
import { AccountAvatar } from '../components/identity/Avatar';
import { Held } from '../components/ui/Held';
import { NotFound } from '../components/ui/NotFound';
import { PageSlot, usePageSections } from '../components/ui/PageSections';
import { Button } from '../components/ui/primitives/button';
import { Steady } from '../components/ui/Steady';
import { TapMenu, TapTrigger } from '../components/ui/TapMenu';
import { Empty, InfoTip, Segmented, Stat, type StatTrend } from '../components/ui/ui';
import { accountPage } from '../lib/accountPage';
import { monthLong } from '../lib/dates';
import { factsText } from '../lib/listText';
import {
  accountValue,
  continued,
  handKept,
  isCard,
  KIND_ORDER,
  lineOf,
  readOn,
  shareText,
  shortDate,
} from '../lib/model';
import { useShareFilter } from '../lib/viewFilter';
import type { Account } from '../types';

const GROUPS = [...KIND_ORDER, 'Debt'] as const;
/** Values typed in by hand older than this get a gentle "update" nudge. */
const STALE_DAYS = 90;
const ageInDays = (iso: string) =>
  Math.floor((Date.now() - Date.parse(iso.length === 10 ? `${iso}T12:00:00` : iso)) / DAY);

type Status = 'active' | 'hidden' | 'archived';
const STATUSES: Status[] = ['active', 'hidden', 'archived'];
/** A search field once the list is longer than this. */
const SEARCH_FROM = 6;

const ACCOUNT_VIEWS = [
  { id: 'liquid', show: ['Cash', 'Investments', 'Crypto', 'free'] },
  { id: 'assets', show: [...GROUPS.filter(g => g !== 'Debt'), 'free'] },
  { id: 'debts', show: ['Debt', 'loans'] },
  { id: 'all', default: true, show: [...GROUPS, 'loans', 'free'] },
] as const;

/**
 * A phone's row actions in one menu, so the name and amount keep the row. The chosen action runs as the menu closes,
 * with the focus put back on its button first: the dialog it opens then takes the focus and returns it there.
 */
function RowActions({ name, onUpdate, onEdit }: { name: string; onUpdate?: () => void; onEdit: () => void }) {
  const { t } = useTranslation('accounts');
  const trigger = useRef<HTMLButtonElement>(null);
  const chosen = useRef<(() => void) | null>(null);
  return (
    <TapMenu>
      <TapTrigger
        ref={trigger}
        className="icon-btn phone-only"
        aria-label={t('page.actionsFor', { name })}
        title={t('page.actions')}
      >
        <MoreHorizontal size={18} />
      </TapTrigger>
      <Menu.Portal>
        <Menu.Content
          className="menu"
          align="end"
          sideOffset={6}
          onCloseAutoFocus={event => {
            const run = chosen.current;
            chosen.current = null;
            if (!run) return;
            event.preventDefault();
            trigger.current?.focus();
            run();
          }}
        >
          {onUpdate && (
            <Menu.Item className="menu-item" onSelect={() => (chosen.current = onUpdate)}>
              <RefreshCw size={15} />
              {t('page.updateValue')}
            </Menu.Item>
          )}
          <Menu.Item className="menu-item" onSelect={() => (chosen.current = onEdit)}>
            <Pencil size={15} />
            {t('page.editShort')}
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </TapMenu>
  );
}

export function Accounts() {
  const phone = usePhone();
  const model = useModel();
  const { navigate, params, sub } = useRoute();
  // The account whose page was last shown here.
  const seen = useRef<string | null>(null);
  const { format, currency, amount, hidden } = usePreferences();
  const [editing, setEditing] = useState<Account | null | undefined>(undefined);
  // Opened from a loan's terms: the form starts on them, not on the balance.
  const [terms, setTerms] = useState(false);
  const editTerms = (account: Account) => {
    setTerms(true);
    setEditing(account);
  };
  // The palette's "Add an account" opens the dialog through the address.
  useEffect(() => {
    if (params.add) setEditing(null);
  }, [params]);
  const [updating, setUpdating] = useState<Account | null>(null);
  const { t } = useTranslation('accounts');
  const { t: tc } = useTranslation('common');
  // In a household the admin sees whose each account is.
  const people = useHouseholdPeople();
  const whose = (a: Account) =>
    ownersLabel(a.owners, people, (key, options) => t(key as 'owners.joint', options ?? {}));
  const [show, setShow] = useState<Status>('active');
  const [query, setQuery] = useState('');
  useShareFilter(query);
  const data = useData();
  const all = model.allAccounts;
  // Removed while its page was open, the list takes its place, address included.
  const gone = Boolean(sub) && seen.current === sub && !all.some(a => a.id === sub);
  useEffect(() => {
    if (gone) navigate('assets', '', {}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the account goes
  }, [gone]);
  const counted = model.workspace.accounts;
  const byStatus: Record<Status, Account[]> = {
    active: counted,
    hidden: all.filter(a => a.status === 'hidden'),
    archived: all.filter(a => a.status === 'archived' && !counted.includes(a)),
  };
  // A list emptied by restoring, editing or undoing goes back to the main one: its own tab is gone.
  const listed = byStatus[show].length ? show : 'active';
  const needle = query.trim().toLocaleLowerCase();
  const matches = (a: Account) => !needle || `${a.name} ${a.institution}`.toLocaleLowerCase().includes(needle);
  const accounts = counted.filter(matches);
  const { assets, debts, netWorth } = model.totals;
  // No balance, or no rate to the shown currency: unknown, never counted as zero. Either side could be missing, so
  // the totals are what is known, said as such, and no change is worked out from them.
  const missing = [...model.totals.unknown, ...model.totals.unconverted];
  // A side whose every account has no figure has no total at all, not a total of zero.
  const noneKnown = (debt: boolean) => {
    const side = counted.filter(a => (a.kind === 'Debt') === debt);
    return side.length > 0 && side.every(a => missing.includes(a));
  };
  const outdated = counted.filter(a => !a.source && ageInDays(a.asOf) > STALE_DAYS).length;
  const { ratesPending } = model;
  const sinceLastMonth = useSinceLastMonth(ratesPending ? 'reading' : missing.length ? null : netWorth);
  const lines = useAccountLines();
  const lineLabel = (name: string, estimated: boolean) =>
    t(estimated ? 'page.lastSixMonthsEstimated' : 'page.lastSixMonths', { name });
  // Higher on the last known day than on the first.
  const rose = (values: (number | null)[]) => {
    const known = values.filter((v): v is number => v !== null);
    return known.at(-1)! > known[0]!;
  };
  // A total still waiting for a rate says so, rather than a smaller sum.
  const waits = (debt: boolean) =>
    ratesPending && model.totals.unconverted.some(a => (a.kind === 'Debt') === debt && !a.balanceUnknown);
  // What is owned, by kind: one bar cut into the groups below, each in its colour.
  const kinds = KIND_ORDER.map((kind, i) => ({
    kind,
    color: colorAt(i),
    total: counted
      .filter(a => a.kind === kind)
      // One whose rate is on its way has a part all the same: its size is only drawn once known.
      .reduce((sum, a) => sum + Math.max(0, accountValue(a, model.value) ?? (ratesPending ? 1 : 0)), 0),
  })).filter(k => k.total > 0);
  // Shares of what the bar shows (an overdrawn account adds nothing to it), so they add up to the whole bar.
  const owned100 = kinds.reduce((sum, k) => sum + k.total, 0);
  // Drawn only when every asset's value is known in the reporting currency: an unknown one isn't counted as nothing.
  const allKnown = counted.every(a => a.kind === 'Debt' || accountValue(a, model.value) !== null);

  // With rates on their way, its room is held: every asset will have its value then.
  const barWaits = ratesPending && counted.every(a => a.kind === 'Debt' || !a.balanceUnknown) && kinds.length > 0;
  const ownedKinds = (
    <div className="owned-kinds">
      <div
        className="share-bar"
        role="img"
        aria-label={t('page.ownedByKind', {
          parts: kinds
            .map(k => `${t(`groups.${k.kind}`)} ${hidden ? '••' : shareText((k.total / owned100) * 100, 0)}%`)
            .join(', '),
        })}
      >
        {kinds.map(k => (
          <i
            key={k.kind}
            style={{
              width: hidden ? `${100 / kinds.length}%` : `${(k.total / owned100) * 100}%`,
              background: k.color,
            }}
          />
        ))}
      </div>
      <ul className="owned-kinds-legend" aria-hidden="true">
        {kinds.map(k => (
          <li key={k.kind}>
            <i style={{ background: k.color }} />
            {t(`groups.${k.kind}`)}{' '}
            <span className="num muted">{hidden ? '••' : shareText((k.total / owned100) * 100, 0)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );

  const sections: { id: string; title: string; node: ReactNode }[] = GROUPS.map(kind => ({
    id: kind,
    title: t(`groups.${kind}`),
    node: (() => {
      const rows = accounts.filter(a => a.kind === kind);
      if (!rows.length) return null;
      const values = rows.map(a => accountValue(a, model.value));
      const total = values.includes(null) ? null : values.reduce<number>((s, v) => s + (v ?? 0), 0);
      return (
        <section className="card" key={kind} aria-label={t(`groups.${kind}`)}>
          <div className="group-head">
            <h2>{t(`groups.${kind}`)}</h2>
            <span className="grow" />
            {/* One account's total is its own row's amount, so the header names only a group of several. */}
            {rows.length > 1 && (
              <strong className={`num ${kind === 'Debt' ? 'negative' : ''}`}>
                {total === null ? '—' : format(kind === 'Debt' ? -total : total)}
              </strong>
            )}
          </div>
          <div className="list">
            {rows.map(a => {
              const v = accountValue(a, model.value);
              const age = ageInDays(a.asOf);
              const stale = !a.source && age > STALE_DAYS;
              const [page] = accountPage(a);
              const hasLoans = kind === 'Property' && counted.some(debt => debt.loan?.linkedAssetId === a.id);
              const equity = hasLoans ? linkedEquity(a, counted) : null;
              return (
                <div className="list-row account-row" key={a.id}>
                  {/* The row opens the account, where its figures are; Edit is its own button. Named by its own text so
                      voice control matches it; screen readers hear where it opens at the end. */}
                  <button className="account-main" onClick={() => navigate(...accountPage(a))}>
                    <AccountAvatar account={a} />
                    <span className="grow">
                      <strong>{a.name}</strong>
                      <small>
                        {/* Who and where first; what follows a comma continues the line in lower case. */}
                        {factsText([
                          lineOf(
                            [whose(a), a.institution !== 'Manual' && a.institution !== a.name ? a.institution : ''],
                            a.source && !handKept(a)
                              ? t('page.synced', { date: shortDate(readOn(a)) })
                              : t('page.valueFrom', { date: shortDate(a.asOf) }),
                          ),
                          locked(a) &&
                            t('page.lockedUntil', { year: a.availableOn ? shortDate(a.availableOn) : a.lockedUntil }),
                        ])}
                        {stale && (
                          <span className="stale">
                            , <Clock3 size={12} /> {continued(t('page.update'))}
                          </span>
                        )}
                      </small>
                      {hasLoans && (
                        <small>
                          {t('page.equity', {
                            value: equity === null ? t('page.equityUnknown') : amount(equity, a.currency),
                          })}
                        </small>
                      )}
                    </span>
                    {lines[a.id] && (
                      // The last six months' shape, rising or falling; a debt that falls is good news.
                      <span
                        className={`account-line ${rose(lines[a.id]!.values) === (kind !== 'Debt') ? 'up' : 'down'}${lines[a.id]!.estimated ? ' estimated' : ''}`}
                      >
                        <Sparkline
                          values={lines[a.id]!.values}
                          positions={lines[a.id]!.positions}
                          fit
                          color="currentColor"
                          label={lineLabel(a.name, lines[a.id]!.estimated)}
                        />
                      </span>
                    )}
                    <span className="end">
                      {a.balanceUnknown ? (
                        <small>{t('page.balanceUnknown')}</small>
                      ) : (
                        <strong className={kind === 'Debt' ? 'negative' : ''}>
                          {v === null ? '—' : format(kind === 'Debt' ? -v : v)}
                        </strong>
                      )}
                      {a.balanceUnknown ? null : a.share ? (
                        <small>
                          {t('page.shareOf', { share: a.share, amount: format(Number(a.amount), a.currency) })}
                        </small>
                      ) : (
                        a.currency !== currency && <small>{format(Number(a.amount), a.currency)}</small>
                      )}
                    </span>
                    <span className="sr-only">
                      ,{' '}
                      {continued(
                        page === 'assets' ? t('page.open') : t('page.openIn', { page: tc(`pages.${page}` as never) }),
                      )}
                    </span>
                  </button>
                  {/* Wide: Update value (hand-kept only) and Edit as buttons; a synced account's gap keeps its amount
                      in line with the others. */}
                  {a.source && <span className="account-gap wide-only" aria-hidden="true" />}
                  {!a.source && (
                    <button
                      className="icon-btn wide-only"
                      aria-label={t('page.updateValueOf', { name: a.name })}
                      title={t('page.updateValue')}
                      onClick={() => setUpdating(a)}
                    >
                      <RefreshCw size={16} />
                    </button>
                  )}
                  <button
                    className="icon-btn account-edit wide-only"
                    aria-label={t('page.editName', { name: a.name })}
                    title={t('page.editShort')}
                    onClick={() => setEditing(a)}
                  >
                    <Pencil size={16} />
                  </button>
                  <RowActions
                    name={a.name}
                    onUpdate={a.source ? undefined : () => setUpdating(a)}
                    onEdit={() => setEditing(a)}
                  />
                </div>
              );
            })}
          </div>
        </section>
      );
    })(),
  }));
  // Debts with loan terms each get a schedule; the rest share one short card. Cards, having no loan terms, aren't
  // listed.
  const today = localDate();
  const debtAccounts = accounts.filter(
    account =>
      account.kind === 'Debt' && ((!isCard(account) && account.type !== 'overdraft') || loanProjection(account, today)),
  );
  const scheduled = debtAccounts.filter(account => loanProjection(account, today));
  const unscheduled = debtAccounts.filter(account => !loanProjection(account, today));
  sections.push({
    id: 'loans',
    title: t('page.loanEstimates'),
    node: debtAccounts.length ? (
      <div className="stack">
        {scheduled.map(account => (
          <LoanCard key={account.id} account={account} accounts={counted} onEdit={() => editTerms(account)} />
        ))}
        {unscheduled.length > 0 && (
          <section className="card">
            <div className="card-head">
              <div>
                <div className="card-title">
                  <h2>{scheduled.length ? t('page.otherDebts') : t('page.loanEstimates')}</h2>
                  <InfoTip label={scheduled.length ? t('page.otherDebts') : t('page.loanEstimates')}>
                    {t('page.loanHint')}
                  </InfoTip>
                </div>
              </div>
            </div>
            <div className="list">
              {unscheduled.map(account => (
                <div className="list-row" key={account.id}>
                  <AccountAvatar account={account} />
                  <span className="grow">
                    <strong>{account.name}</strong>
                    <small>{t('page.noTerms')}</small>
                  </span>
                  <Button
                    variant="ghost"
                    onClick={() => editTerms(account)}
                    aria-label={t('page.editTermsFor', { name: account.name })}
                  >
                    {t('page.editTerms')}
                  </Button>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    ) : null,
  });
  sections.push({
    id: 'free',
    title: t('free.title'),
    // Locked accounts, or bonds that name the day they mature.
    node: accounts.some(
      a =>
        a.kind !== 'Debt' &&
        (locked(a) || (model.insightsFor(a)?.holdings ?? []).some(h => h.maturity && h.maturity > localDate())),
    ) ? (
      <ComingFree accounts={accounts} onEdit={setEditing} />
    ) : null,
  });
  const { visible, button, dialog, views, empty } = usePageSections(
    'accounts',
    sections,
    ACCOUNT_VIEWS.map(view => ({ ...view, show: [...view.show], label: t(`views.${view.id}`) })),
  );

  const asset = sub
    ? all.find(
        a =>
          a.id === sub &&
          a.kind !== 'Investments' &&
          a.kind !== 'Crypto' &&
          !((a.kind === 'Cash' || a.kind === 'Debt') && a.source),
      )
    : undefined;
  // An address naming no account (a mistyped or old link) says so. One removed while its page was open closes to the
  // list instead, as does one without a page of its own.
  if (sub && all.some(a => a.id === sub)) seen.current = sub;
  if (sub && !all.some(a => a.id === sub) && seen.current !== sub) {
    return <NotFound to={t('pages.assets', { ns: 'common' })} onGo={() => navigate('assets')} />;
  }
  const editor = editing !== undefined && (
    <AccountDialog
      account={editing}
      terms={terms}
      onClose={() => {
        setEditing(undefined);
        setTerms(false);
      }}
    />
  );
  if (asset) {
    return (
      <>
        <AssetPage account={asset} onEdit={setEditing} onUpdate={() => setUpdating(asset)} />
        {updating && <UpdateValue account={updating} onClose={() => setUpdating(null)} />}
        {editor}
      </>
    );
  }

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title-line">
            <h1>{t('page.title')}</h1>
            {/* On a phone the main action shares the title's line, as on Cash flow. */}
            {phone && all.length > 0 && (
              <div className="page-title-actions">
                <Button
                  variant="primary"
                  className="page-main"
                  aria-label={t('page.add')}
                  onClick={() => setEditing(null)}
                >
                  <Plus size={15} />
                  <span aria-hidden="true">{t('page.addShort')}</span>
                </Button>
              </div>
            )}
          </div>
          <p>{t('page.intro')}</p>
        </div>
        <div className="page-actions">
          <PageSlot />
          {/* With nothing added yet, the empty card's own buttons are the way in. */}
          {!phone && all.length > 0 && (
            <Button variant="primary" className="page-add" onClick={() => setEditing(null)}>
              <Plus size={15} />
              <span>{t('page.add')}</span>
            </Button>
          )}
        </div>
      </div>
      {!all.length ? (
        <div className="card">
          <Empty
            icon={<Wallet size={28} />}
            title={t('page.emptyTitle')}
            actions={
              <>
                <Button variant="primary" onClick={() => setEditing(null)}>
                  <Plus size={15} />
                  {t('page.addFirst')}
                </Button>
                <Button onClick={() => navigate('sources')}>{t('page.connect')}</Button>
              </>
            }
          >
            {t('page.emptyBody')}
          </Empty>
        </div>
      ) : (
        <div className="stack">
          {button}
          {dialog}
          <Steady id="accounts-totals" className="steady-part">
            <div className="stack">
              <div className="stats">
                {/* The page's answer first, on the filled panel; what is owned and owed beside it as tiles. */}
                <Stat
                  className="stat-answer"
                  label={t('page.netWorth')}
                  icon={<Scale size={14} />}
                  value={
                    ratesPending
                      ? '…'
                      : counted.length > 0 && counted.every(a => missing.includes(a))
                        ? '—'
                        : format(netWorth)
                  }
                  info={t('page.netWorthInfo')}
                  hint={
                    missing.length && !ratesPending
                      ? t('page.incomplete', { count: missing.length })
                      : outdated > 0
                        ? t('page.outdated', { count: outdated })
                        : undefined
                  }
                  trend={sinceLastMonth}
                />
                <Stat
                  label={t('page.youOwn')}
                  icon={<Wallet size={14} />}
                  value={waits(false) ? '…' : noneKnown(false) ? '—' : format(assets)}
                  hint={
                    !waits(false) && missing.some(a => a.kind !== 'Debt')
                      ? t('page.known', { count: missing.filter(a => a.kind !== 'Debt').length })
                      : t('page.owned', { count: counted.filter(a => a.kind !== 'Debt').length })
                  }
                />
                {/* With no debt added there is nothing owed to show, not a tile of zeros. */}
                {counted.some(a => a.kind === 'Debt') && (
                  <Stat
                    label={t('page.youOwe')}
                    icon={<CreditCard size={14} />}
                    value={waits(true) ? '…' : noneKnown(true) ? '—' : format(debts ? -debts : 0)}
                    tone={debts ? 'negative' : undefined}
                    hint={
                      !waits(true) && missing.some(a => a.kind === 'Debt')
                        ? t('page.known', { count: missing.filter(a => a.kind === 'Debt').length })
                        : t('page.debts', { count: counted.filter(a => a.kind === 'Debt').length })
                    }
                    // Against what is owned, only while every figure on both sides is known.
                    visual={
                      ratesPending && !hidden ? (
                        <span className="held-shape">
                          <MiniRing percent={0} />
                        </span>
                      ) : debts && assets > 0 && !missing.length && !hidden ? (
                        <MiniRing percent={(debts / assets) * 100} tone="negative" />
                      ) : undefined
                    }
                  />
                )}
              </div>
              {kinds.length > 0 && owned100 > 0 && allKnown && ownedKinds}
              {barWaits && <Held label={t('page.youOwn')}>{ownedKinds}</Held>}
            </div>
          </Steady>
          {(byStatus.hidden.length > 0 || byStatus.archived.length > 0 || all.length > SEARCH_FROM) && (
            <div className="account-filters table-tools-controls">
              {(byStatus.hidden.length > 0 || byStatus.archived.length > 0) && (
                <Segmented
                  label={t('status.label')}
                  value={listed}
                  onChange={setShow}
                  options={STATUSES.filter(s => s === 'active' || byStatus[s].length).map(s => ({
                    value: s,
                    label: t(`status.${s}`, { count: byStatus[s].length }),
                  }))}
                />
              )}
              {all.length > SEARCH_FROM && (
                <label className="search">
                  <Search size={15} aria-hidden="true" />
                  <input
                    type="search"
                    aria-label={t('status.search')}
                    placeholder={t('status.search')}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="search"
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                  />
                </label>
              )}
            </div>
          )}
          {listed === 'active' ? (
            <>
              {views}
              {needle && !accounts.length ? (
                <p className="muted">{t('status.noMatch', { query: query.trim() })}</p>
              ) : (
                empty
              )}
              {visible.map(section => (
                <Fragment key={section.id}>{section.node}</Fragment>
              ))}
            </>
          ) : (
            <SetAside
              status={listed}
              accounts={byStatus[listed].filter(matches)}
              query={query.trim()}
              onEdit={setEditing}
              onRestore={async account => {
                const { status: _status, archivedOn: _archivedOn, ...active } = account;
                try {
                  await data.change({ change: [{ was: account, now: active }] });
                } catch (e) {
                  window.dispatchEvent(new CustomEvent('olvos:notice', { detail: (e as Error).message }));
                  return;
                }
              }}
            />
          )}
        </div>
      )}
      {updating && <UpdateValue account={updating} onClose={() => setUpdating(null)} />}
      {editor}
    </>
  );
}

/** Net worth now against the end of last month, from the monthly record: up is good news. */
function useSinceLastMonth(netWorth: number | 'reading' | null): StatTrend | 'reading' | null {
  const { t } = useTranslation('accounts');
  const { format } = usePreferences();
  const thisMonth = localDate().slice(0, 7);
  const months = useNetWorthMonths();
  const before = months.data?.filter(row => row.month < thisMonth).at(-1);
  if (netWorth === 'reading' || (netWorth !== null && !months.data && !months.failed)) return 'reading';
  if (!before || netWorth === null) return null;
  const change = netWorth - before.netWorth;
  const month = monthLong(before.month);
  if (Math.abs(change) < Math.max(1, Math.abs(before.netWorth) * 0.001)) {
    return { text: t('page.sameAs', { month }), direction: 'flat' };
  }
  return {
    text: t('page.since', { change: format(change, undefined, { sign: true, compact: true }), month }),
    direction: change > 0 ? 'up' : 'down',
    good: change > 0,
  };
}

/** Hidden or archived accounts: kept with their history, out of today's figures, one click from coming back. */
function SetAside({
  status,
  accounts,
  query,
  onEdit,
  onRestore,
}: {
  status: 'hidden' | 'archived';
  accounts: Account[];
  query: string;
  onEdit: (account: Account) => void;
  onRestore: (account: Account) => Promise<void>;
}) {
  const { t } = useTranslation('accounts');
  const { format } = usePreferences();
  const [busy, setBusy] = useState('');
  return (
    <section className="card" aria-label={t(`status.${status}`, { count: accounts.length })}>
      <div className="card-head">
        <div>
          <h2>{t(status === 'hidden' ? 'status.hiddenTitle' : 'status.archivedTitle')}</h2>
          <p className="muted">{t(status === 'hidden' ? 'status.hiddenNote' : 'status.archivedNote')}</p>
        </div>
      </div>
      {query && !accounts.length && <p className="muted set-aside-empty">{t('status.noMatch', { query })}</p>}
      <div className="list">
        {accounts.map(a => (
          <div className="list-row account-row set-aside" key={a.id}>
            <button className="account-main" onClick={() => onEdit(a)} aria-label={t('status.edit', { name: a.name })}>
              <AccountAvatar account={a} />
              <span className="grow">
                <strong>{a.name}</strong>
                <small>
                  {lineOf(
                    [a.institution !== 'Manual' && a.institution !== a.name ? a.institution : ''],
                    status === 'hidden'
                      ? t('status.hiddenTag')
                      : t('status.closedOn', { date: shortDate(a.archivedOn!) }),
                  )}
                </small>
              </span>
              <span className="end">
                <span className="muted num">{a.balanceUnknown ? '—' : format(Number(owned(a)), a.currency)}</span>
              </span>
            </button>
            <Button
              variant="ghost"
              disabled={busy === a.id}
              aria-label={t(status === 'hidden' ? 'status.showLabel' : 'status.reopenLabel', { name: a.name })}
              onClick={async () => {
                setBusy(a.id);
                await onRestore(a);
                setBusy('');
              }}
            >
              {t(status === 'hidden' ? 'status.show' : 'status.reopen')}
            </Button>
          </div>
        ))}
      </div>
    </section>
  );
}
