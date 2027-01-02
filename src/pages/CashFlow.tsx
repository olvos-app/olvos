// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Cash flow: income, spending by category and transactions, combined or per account.
import '../i18n/text/cashflow';
import '../i18n/text/explain';

import * as Menu from '@radix-ui/react-dropdown-menu';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Download,
  FileBarChart,
  Inbox,
  Landmark,
  MoreHorizontal,
  PiggyBank,
  Plus,
  Search,
  Upload,
  Wand2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { CATEGORIES } from '../../shared/cashflow/categories.mjs';
import { tagsOf } from '../../shared/cashflow/tags.mjs';
import { againstUsual } from '../../shared/cashflow/usual.mjs';
import { localDate, shiftMonth } from '../../shared/core/period.mjs';
import { useData } from '../app/data';
import { usePreferences } from '../app/preferences';
import { useRoute } from '../app/router';
import { useCashflowState, useTransactionState } from '../app/useCashflow';
import { PAGE_SIZES, useKeptChoice, useKeptText } from '../app/useKeptChoice';
import { useKnownSub } from '../app/useKnownSub';
import { useModel } from '../app/useModel';
import { useRead } from '../app/useRead';
import { useUsualMonth } from '../app/useUsualMonth';
import { useWaitingSources } from '../app/useWaitingSources';
import { usePhone } from '../app/useWide';
import { AddPayment } from '../components/cashflow/AddPayment';
import { BillsReady } from '../components/cashflow/BillsReady';
import { BudgetsCard, useBudgets } from '../components/cashflow/Budgets';
import { CashForecast, RunwayCard } from '../components/cashflow/CashForecast';
import { CategoryEditor } from '../components/cashflow/CategoryEditor';
import { CategoryTrends } from '../components/cashflow/CategoryTrends';
import { ImportFile } from '../components/cashflow/ImportFile';
import { MonthPace } from '../components/cashflow/MonthPace';
import { MonthReview } from '../components/cashflow/MonthReview';
import { OwedBack } from '../components/cashflow/OwedBack';
import { ReviewInbox } from '../components/cashflow/ReviewInbox';
import { ReviewMatches } from '../components/cashflow/ReviewMatches';
import { ReviewOneOffs } from '../components/cashflow/ReviewOneOffs';
import { SavingsTrend } from '../components/cashflow/SavingsTrend';
import { SortUncategorized } from '../components/cashflow/SortUncategorized';
import { SpendingEvents } from '../components/cashflow/SpendingEvents';
import { SpendingInsights } from '../components/cashflow/SpendingInsights';
import { SpendingMap } from '../components/cashflow/SpendingMap';
import { TransactionDetails } from '../components/cashflow/TransactionDetails';
import { Donut } from '../components/charts/charts';
import { MiniBars, MiniRing } from '../components/charts/Mini';
import { MonthBars } from '../components/charts/MonthBars';
import { AccountAvatar } from '../components/identity/Avatar';
import { FlowExplain, type FlowFigure } from '../components/overview/Explain';
import { Reports } from '../components/reports/Reports';
import { SourceHealth } from '../components/sources/SourceHealth';
import { Held } from '../components/ui/Held';
import { LoadState } from '../components/ui/LoadState';
import { NotFound } from '../components/ui/NotFound';
import { PageSlot, usePageSections } from '../components/ui/PageSections';
import { PagePeriod } from '../components/ui/PeriodPicker';
import { Button, buttonVariants } from '../components/ui/primitives/button';
import { Steady, useLastRows } from '../components/ui/Steady';
import { TablePager, TableTools } from '../components/ui/TableTools';
import { TapMenu, TapTrigger } from '../components/ui/TapMenu';
import { Card, Empty, PendingNote, ReadFailed, Segmented, Stat } from '../components/ui/ui';
import type catalogue from '../i18n/en/cashflow.json';
import {
  type CashflowMonth,
  exportTransactions,
  getCashflowMonths,
  peek,
  saveFile,
  type Transaction,
} from '../lib/api';
import { categoryName } from '../lib/categoryName';
import { monthShort, monthYear } from '../lib/dates';
import { accountValue, colorFor, continued, handKept, shortDate } from '../lib/model';
import { toneOf } from '../lib/numbers.mjs';
import { currentOpener } from '../lib/opener';
import { useShareFilter } from '../lib/viewFilter';

/** How each kind of transaction is described under its name (cashflow.json → kinds). */
const KINDS = ['Income', 'Expense', 'Transfer', 'Contribution'] as const;

const CASH_FLOW_VIEWS = [
  // Each opens on one job: how this month goes, finding a payment, whether what comes next is covered.
  { id: 'spending', simple: true, show: ['pace', 'budgets', 'insights', 'activity'] },
  { id: 'transactions', simple: true, show: ['activity'] },
  { id: 'ahead', simple: true, show: ['forecast', 'ready', 'insights', 'runway', 'owed'] },
  { id: 'review', simple: true, show: ['review', 'months', 'categories', 'budgets', 'events', 'places'] },
  { id: 'trends', show: ['months', 'categories', 'places', 'events', 'insights'] },
  // Everything is one click away, never the opening view: it runs to several screens.
  {
    id: 'all',
    show: [
      'activity',
      'pace',
      'months',
      'categories',
      'places',
      'budgets',
      'events',
      'insights',
      'forecast',
      'runway',
      'owed',
      'ready',
      'review',
    ],
  },
];

/**
 * Whether long amounts gave each tile of the totals row its own row last time, kept in memory only, so the next read
 * waits in the same shape and nothing below moves when its figures arrive.
 */
const lastSummary = { size: undefined as 'long' | undefined };

export function CashFlow() {
  const { t } = useTranslation('common');
  const { sub, navigate } = useRoute();
  const known = useKnownSub(['reports', ...useModel().allAccounts.map(a => a.id)]);
  if (!known) return <NotFound to={t('pages.cash-flow')} onGo={() => navigate('cash-flow')} />;
  return sub === 'reports' ? <Reports /> : <CashFlowPage />;
}

function CashFlowPage() {
  const { t } = useTranslation('cashflow');
  const waiting = useWaitingSources();
  const phone = usePhone();
  const model = useModel();
  const { sub, navigate, params } = useRoute();
  const { currency, format, value, shareNumber } = usePreferences();
  const [dialog, setDialog] = useState<'' | 'import' | 'add' | 'sort' | 'matches' | 'oneoffs' | 'review'>('');
  const { t: te } = useTranslation('explain');
  // Which total's parts are open: pressing Money in, out or Kept shows what it is made of.
  const [explaining, setExplaining] = useState<FlowFigure | null>(null);
  const [open, setOpen] = useState<Transaction | null>(null);
  const { reload, period } = useData();
  // A direct link into the import, from the welcome screen and Sources.
  useEffect(() => {
    if (params.import) setDialog('import');
    if (['matches', 'sort', 'oneoffs', 'review'].includes(params.review)) setDialog(params.review as 'matches');
  }, [params]);
  // The search and category stay through a reload of this tab, like the list's page size.
  const [query, setQuery] = useKeptText('transactions-search');
  // A category chosen from a chart or a budget: an exact filter, never a text search that would also catch transfers
  // or descriptions that only mention its name.
  const [keptCategory, keepCategory] = useKeptChoice<string>('transactions-category', ['', ...CATEGORIES], '');
  const category = keptCategory || null;
  const setCategory = (name: string | null) => keepCategory(name ?? '');
  useShareFilter(query);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useKeptChoice('transactions-per-page', PAGE_SIZES, 25);
  const list = useRef<HTMLElement>(null);
  const search = useRef<HTMLInputElement>(null);
  // Where focus goes once the list is in view: its search, or its heading (which keeps a phone's keyboard closed).
  const [findPending, setFindPending] = useState<'' | 'search' | 'heading'>('');
  const heading = useRef<HTMLHeadingElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  // The results of a landing still to come: until they are here, the last ones aren't shown as theirs.
  const [landing, setLanding] = useState(false);
  // Set while the phone's menu hands over to the search field.
  const finding = useRef(false);
  /** Words to search for (typed in the palette, or a tag), brought into view on their first page. */
  function showMatches(text: string) {
    setQuery(text);
    setCategory(null);
    showList();
  }
  /** The transactions, brought into view on their first page, in whichever view is open. */
  function showList() {
    setPage(0);
    reveal('activity');
    setLanding(true);
    setFindPending('heading');
  }
  // A category from a chart or a budget: an exact filter. Anything else (a tag) is searched as words.
  function showCategory(name: string) {
    if (!(CATEGORIES as readonly string[]).includes(name)) return showMatches(name);
    showMatches('');
    setCategory(name);
  }
  const w = model.workspace;
  const accounts = model.cashAccounts;
  const selected = accounts.find(a => a.id === sub);
  // Totals count a shared account at your share; its payments are listed in full, so the totals say so.
  const atShare = (selected ? [selected] : accounts).some(a => a.share !== undefined && a.share < 100);
  const flow = useCashflowState(selected?.id);
  const summary = flow.data;
  const usual = useUsualMonth(period, selected?.id);
  const { recent, coming } = useRecentMonths(period, selected?.id);
  const columns = (values: (number | null)[] | undefined, tone: 'positive' | 'negative') =>
    values ? (
      <MiniBars values={values} tone={tone} />
    ) : (
      coming && (
        <span className="held-shape">
          <MiniBars values={[1, 1]} />
        </span>
      )
    );
  const activity = useTransactionState(selected?.id, query, page, pageSize, category ?? undefined);
  // A failed read keeps the last answer's key, so it is still waited on.
  const awaited = landing && activity.updating;
  const transactions = awaited ? null : activity.data;
  useEffect(() => {
    if (landing && !awaited) setLanding(false);
  }, [landing, awaited]);
  const pager = (label: string) => ({
    label,
    previousLabel: t('previousPage'),
    nextLabel: t('nextPage'),
    page: transactions?.page ?? page,
    // While the next page loads, it reads "Page n of n" with Next held, never "Page 3 of 1".
    pages: transactions?.pages ?? page + 1,
    pageSize,
    total: transactions?.total ?? null,
    onPage: setPage,
  });
  // As many rows as last time while they are read: at first a full page, or every payment when there are fewer.
  const lastPayments = useLastRows('cash-flow-payments', transactions ? transactions.rows.length : null, pageSize);
  const lastCategories = useLastRows('cash-flow-categories', summary ? summary.categories.length : null, 8);
  const [exportFailed, setExportFailed] = useState(false);
  async function exportList() {
    setExportFailed(false);
    try {
      const { csv } = await exportTransactions({
        from: period.start,
        to: period.end,
        accountId: selected?.id,
        query,
        category: category ?? undefined,
      });
      await saveFile(`olvos-transactions-${period.start}-to-${period.end}.csv`, csv, 'text/csv');
    } catch {
      setExportFailed(true);
    }
  }
  useEffect(() => setPage(0), [query, category, pageSize, selected?.id]);
  // Every account, so a closed account's earlier transactions still show where they came from.
  const byId = new Map(model.allAccounts.map(a => [a.id, a]));

  // One main action, adding a payment; finding, reports and import wait in More, on every screen. On a phone they
  // sit on the title's line, so the row under it keeps the account and the review in view.
  const mainActions = (
    <>
      {w.accounts.length > 0 && (
        <Button variant="primary" className="page-main" aria-label={t('add.more')} onClick={() => setDialog('add')}>
          <Plus size={15} />
          <span className="page-main-long">{t('add.more')}</span>
          <span className="page-main-short" aria-hidden="true">
            {t('add.short')}
          </span>
        </Button>
      )}
      {(accounts.length > 0 || w.accounts.length > 0) && (
        <TapMenu>
          <TapTrigger className="icon-btn" aria-label={t('moreActions')} title={t('moreActions')}>
            <MoreHorizontal size={18} />
          </TapTrigger>
          <Menu.Portal>
            <Menu.Content
              className="menu menu-sheet"
              align="end"
              sideOffset={6}
              // Finding hands focus to the search field once the menu lets go of it, not back to the menu's button
              // (which would take the page back up with it).
              onCloseAutoFocus={event => {
                if (!finding.current) return;
                finding.current = false;
                event.preventDefault();
                search.current?.focus({ preventScroll: true });
              }}
            >
              {accounts.length > 0 && (
                <Menu.Item
                  className="menu-item"
                  onSelect={() => {
                    finding.current = true;
                    reveal('activity');
                    setFindPending('search');
                  }}
                >
                  <Search size={15} />
                  {t('find')}
                </Menu.Item>
              )}
              {w.accounts.length > 0 && (
                <Menu.Item className="menu-item" onSelect={() => navigate('cash-flow', 'reports')}>
                  <FileBarChart size={15} />
                  {t('reports')}
                </Menu.Item>
              )}
              {w.accounts.length > 0 && (
                <Menu.Item className="menu-item" onSelect={() => setDialog('import')}>
                  <Upload size={15} />
                  {t('import')}
                </Menu.Item>
              )}
            </Menu.Content>
          </Menu.Portal>
        </TapMenu>
      )}
    </>
  );
  const head = (
    <div className="page-head">
      <div>
        <div className="page-title-line">
          <h1 ref={title} tabIndex={-1}>
            {selected ? selected.name : t('title')}
          </h1>
          {phone && <div className="page-title-actions">{mainActions}</div>}
        </div>
        <p>
          {selected
            ? `${selected.institution}, ${continued(selected.kind === 'Debt' ? t('cardOrLoan') : t('cashAccount'))}`
            : t('intro')}
        </p>
      </div>
      <div className="page-actions">
        {(summary?.toReview ?? 0) > 0 && (
          // Something to do, as a chip by the page actions rather than a banner above the cards.
          <button
            className="chip attention-chip"
            aria-label={t('reviewLabel', { count: summary!.toReview })}
            onClick={() => setDialog('review')}
          >
            <Inbox size={14} /> {t('review', { count: summary!.toReview })}
          </button>
        )}
        {accounts.length > 1 && (
          <Segmented
            label={t('source')}
            mobileSelect
            collapseAfter={accounts.reduce((n, a) => n + a.name.length, 0) > 50 ? 1 : 4}
            value={selected?.id ?? ''}
            onChange={id => navigate('cash-flow', id)}
            options={[{ value: '', label: t('allAccounts') }, ...accounts.map(a => ({ value: a.id, label: a.name }))]}
          />
        )}
        <PageSlot />
        {!phone && mainActions}
      </div>
    </div>
  );
  const dialogs = (
    <>
      {dialog === 'add' && <AddPayment defaultAccount={selected?.id} onClose={() => setDialog('')} />}
      {dialog === 'import' && <ImportFile workspace={w} defaultAccount={selected?.id} onClose={() => setDialog('')} />}
      {open && (
        <TransactionDetails
          transaction={open}
          currency={byId.get(open.accountId)?.currency ?? currency}
          account={byId.get(open.accountId)?.name}
          onClose={() => setOpen(null)}
        />
      )}
      {dialog === 'review' && (
        <ReviewInbox
          onOpen={setDialog}
          onClose={changed => {
            setDialog('');
            if (changed) void reload();
          }}
        />
      )}
      {dialog === 'oneoffs' && <ReviewOneOffs onClose={() => setDialog('')} onChanged={() => void reload()} />}
      {dialog === 'matches' && <ReviewMatches onClose={() => setDialog('')} onChanged={() => void reload()} />}
      {dialog === 'sort' && <SortUncategorized onClose={() => setDialog('')} onChanged={() => void reload()} />}
      {explaining && (
        <FlowExplain
          figure={explaining}
          accountId={selected?.id}
          usualMonths={usual?.months}
          onClose={() => setExplaining(null)}
        />
      )}
    </>
  );

  // The activity section's three cards. On a phone the summary leads, in the document as on the screen, so the keyboard
  // and a screen reader meet it first too; the payments keep their place in the page either way.
  const payments = (
    <Steady id="cash-flow-payments" key="payments">
      <section className="card scroll-target cash-transactions" ref={list}>
        <TableTools
          title={
            <h2 ref={heading} tabIndex={-1}>
              {t('transactions')}
            </h2>
          }
          actions={
            !!transactions?.total && (
              <button className="text-button" aria-label={t('exportLabel')} onClick={() => void exportList()}>
                <Download size={14} /> {t('export')}
              </button>
            )
          }
          search={{
            label: t('search'),
            placeholder: t('searchPlaceholder'),
            value: query,
            onChange: setQuery,
            inputRef: search,
          }}
          pageSize={{ label: t('perPage'), value: pageSize, options: [...PAGE_SIZES], onChange: setPageSize }}
          pager={pager(t('pages'))}
        />
        {exportFailed && (
          <p className="form-error" role="alert">
            {t('exportFailed')}
          </p>
        )}
        {category && (
          <div className="filter-chips">
            <button
              className="chip"
              onClick={() => setCategory(null)}
              aria-label={t('clearCategory', { category: categoryName(category) })}
            >
              {t('categoryFilter', { category: categoryName(category) })} ×
            </button>
          </div>
        )}
        <span className="sr-only" role="status">
          {(query.trim() || category) && transactions && !activity.updating
            ? t('found', { count: transactions.total })
            : ''}
        </span>
        {!transactions && activity.error && (
          <LoadState label={t('transactions')} error={activity.error} retry={activity.retry} />
        )}
        {!transactions && !activity.error && (
          <Held label={t('transactions')}>
            <div className="table-wrap full-length">
              <table className="transactions-table">
                <tbody>
                  {Array.from({ length: Math.min(lastPayments, pageSize, w.transactionCount ?? pageSize) }, (_, i) => (
                    <tr key={i}>
                      <td>
                        <span className="primary-text row-open">…</span>
                        <span className="secondary-text">…</span>
                      </td>
                      <td className="right amount">
                        <span>…</span>
                        <span className="show-sm-block row-category">
                          <span className="chip">…</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Held>
        )}
        {/* Kept rows are the last page's while the next loads, or after a failed refresh: said, not hidden. */}
        {transactions && activity.error && <ReadFailed what={t('transactionsWhat')} onRetry={activity.retry} />}
        <div
          className={`table-wrap full-length${activity.updating ? ' updating' : ''}`}
          aria-busy={activity.updating || undefined}
          // The last answer's rows, until the next arrives: seen, never opened or edited under another period's name.
          inert={activity.updating}
        >
          <table className="transactions-table">
            <thead>
              <tr>
                <th>{t('columns.transaction')}</th>
                <th className="hide-sm">{t('columns.category')}</th>
                {!selected && <th className="hide-sm">{t('columns.account')}</th>}
                <th className="right">{t('columns.amount')}</th>
              </tr>
            </thead>
            <tbody>
              {transactions?.rows.map(tx => {
                const account = byId.get(tx.accountId);
                const v = account ? value(tx.amount, account.currency) : null;
                const sign = tx.kind === 'Income' ? 1 : tx.kind === 'Expense' ? -1 : 0;
                return (
                  <tr key={tx.id}>
                    <td>
                      <button
                        className="primary-text link-quiet row-open"
                        onClick={() => setOpen(tx)}
                        title={tx.merchant ? tx.description : undefined}
                      >
                        {tx.merchant ?? tx.description}
                      </button>
                      <span className="secondary-text">
                        {/* One run of text, so its commas keep their side in a right-to-left language. */}
                        <bdi>
                          {shortDate(tx.date)}
                          {/* Spending is most rows and its sign says so: only the other kinds are named. */}
                          {tx.kind === 'Expense' ? (
                            <span className="sr-only">, {continued(t('kinds.Expense'))}</span>
                          ) : (
                            <>
                              {', '}
                              {(KINDS as readonly string[]).includes(tx.kind) ? (
                                <>
                                  <span className="kind-long">{t(`kinds.${tx.kind as (typeof KINDS)[number]}`)}</span>
                                  <span className="kind-short">
                                    {t(`kindsShort.${tx.kind as (typeof KINDS)[number]}`)}
                                  </span>
                                </>
                              ) : (
                                tx.kind
                              )}
                            </>
                          )}
                          {tx.pending && <span className="pending-tag">{t('pending')}</span>}
                          {/* Phones hide the account column; across all accounts its name joins the date line. */}
                          {!selected && account && <span className="show-sm-inline">, {account.name}</span>}
                        </bdi>
                      </span>
                      {tx.note && <span className="secondary-text row-note">{tx.note}</span>}
                      {tagsOf(tx).length > 0 && (
                        <span className="row-tags">
                          {tagsOf(tx).map(tag => (
                            <button key={tag} className="chip" onClick={() => showMatches(tag)}>
                              {tag}
                            </button>
                          ))}
                        </span>
                      )}
                    </td>
                    <td className="hide-sm">
                      <CategoryEditor transaction={tx} />
                    </td>
                    {!selected && (
                      <td className="hide-sm">
                        {account && (
                          <button className="link-quiet" onClick={() => navigate('cash-flow', account.id)}>
                            {account.name}
                          </button>
                        )}
                      </td>
                    )}
                    <td className={`right amount ${sign === 0 ? 'muted' : sign < 0 ? '' : 'positive'}`}>
                      <span>{v === null ? '—' : sign ? format(sign * v, undefined, { sign: true }) : format(v)}</span>
                      {/* Phones hide the category column; the chip sits under the amount, so a row is two lines. */}
                      <span className="show-sm-block row-category">
                        <CategoryEditor transaction={tx} />
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {/* An empty workspace has its own page, so no rows here means a filter hid them. */}
          {transactions && !transactions.total && (
            <Empty
              title={
                query.trim() || category
                  ? t('noMatch', { query: query.trim() || categoryName(category ?? '') })
                  : t('noTransactions')
              }
              actions={
                query.trim() || category ? (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setQuery('');
                      setCategory(null);
                    }}
                  >
                    {t('clearSearch')}
                  </Button>
                ) : selected ? (
                  <Button variant="secondary" onClick={() => navigate('cash-flow')}>
                    {t('showAllAccounts')}
                  </Button>
                ) : undefined
              }
            >
              {query.trim()
                ? t('noMatchHint')
                : selected
                  ? t('noTransactionsAccount', { name: selected.name })
                  : t('noTransactionsPeriod')}
            </Empty>
          )}
        </div>
        {transactions && transactions.pages > 1 && (
          <div className="table-foot">
            <TablePager {...pager(t('pagesBottom'))} />
          </div>
        )}
      </section>
    </Steady>
  );
  const byCategory = (
    <Card
      key="categories"
      className="cash-categories"
      title={t('byCategory')}
      notes={[t('byCategoryNote')]}
      action={
        summary?.uncategorized ? (
          <button
            className="chip attention-chip"
            aria-label={t('sortLabel', { count: summary.uncategorized })}
            title={t('sortTitle')}
            onClick={() => setDialog('sort')}
          >
            <Wand2 size={14} /> {t('sort', { count: summary.uncategorized })}
          </button>
        ) : undefined
      }
    >
      <div className="category-list">
        {!summary && !flow.error && (
          <Held label={t('byCategory')}>
            <Donut
              vertical
              centerLabel={t('spent')}
              format={() => '…'}
              slices={Array.from({ length: lastCategories }, (_, i) => ({ label: `${i}`, value: 1 }))}
              // Rows that can be pressed are taller on a touch screen.
              onSelect={() => {}}
            />
          </Held>
        )}
        {!!summary?.categories.length && (
          <Donut
            vertical
            centerLabel={t('spent')}
            format={n => format(n, undefined, { compact: true })}
            slices={summary.categories.map(c => ({
              id: c.name,
              label: categoryName(c.name),
              value: c.value,
              color: colorFor(c.name),
            }))}
            onSelect={({ id, label }) => {
              const name = id ?? label;
              if (category === name) setCategory(null);
              else showCategory(name);
            }}
          />
        )}
        {summary && !summary.categories.length && <p className="muted">{t('noSpending')}</p>}
        {!!summary?.oneOffsDecided && !summary.oneOffs && (
          <button className="text-button" onClick={() => setDialog('oneoffs')}>
            {t('largeReviewed', { count: summary.oneOffsDecided })}
          </button>
        )}
      </div>
    </Card>
  );
  const accountList = (
    <Card key="accounts" title={t('accounts')} bodyClass="list">
      {accounts.map(a => {
        const v = accountValue(a, value);
        return (
          <button key={a.id} className="list-row" onClick={() => navigate('cash-flow', a.id)}>
            <AccountAvatar account={a} />
            <span className="grow">
              <strong>{a.name}</strong>
              <small>{a.source && !handKept(a) ? t('synced', { institution: a.institution }) : a.institution}</small>
            </span>
            <span className="end">
              <strong className={a.kind === 'Debt' ? 'negative' : ''}>
                {v === null ? '—' : format(a.kind === 'Debt' ? -v : v)}
              </strong>
            </span>
          </button>
        );
      })}
    </Card>
  );
  const sections = [
    { id: 'months', title: t('sections.months'), node: <MoneyByMonth accountId={selected?.id} /> },
    { id: 'pace', title: t('sections.pace'), node: selected ? null : <MonthPace /> },
    {
      id: 'categories',
      title: t('sections.categories'),
      node: <CategoryTrends accountId={selected?.id} onCategory={showCategory} />,
    },
    { id: 'places', title: t('sections.places'), node: <SpendingMap accountId={selected?.id} /> },
    {
      id: 'activity',
      title: t('sections.activity'),
      node: (
        <div className="grid-3-1">
          {phone
            ? [byCategory, payments, accountList]
            : [
                payments,
                <div className="stack" key="side">
                  {byCategory}
                  {accountList}
                </div>,
              ]}
        </div>
      ),
    },
    { id: 'budgets', title: t('sections.budgets'), node: selected ? null : <BudgetsCard onCategory={showCategory} /> },
    { id: 'events', title: t('sections.events'), node: selected ? null : <SpendingEvents onPeriod={showList} /> },
    {
      id: 'insights',
      title: t('sections.insights'),
      node: <SpendingInsights accountId={selected?.id} onCategory={showCategory} bill={params.bill} />,
    },
    { id: 'forecast', title: t('sections.forecast'), node: selected ? null : <CashForecast /> },
    { id: 'runway', title: t('sections.runway'), node: selected ? null : <RunwayCard /> },
    { id: 'owed', title: t('sections.owed'), node: selected ? null : <OwedBack /> },
    { id: 'ready', title: t('sections.ready'), node: selected ? null : <BillsReady /> },
    { id: 'review', title: t('sections.review'), node: selected ? null : <MonthReview /> },
  ];
  const { data: budgets, failed: budgetsFailed } = useBudgets();
  // The opening view has budgets once some are set, or when they can't be read or shown in this currency. Until that is
  // known they are left out, so an offer never appears and goes again; Everything and Customize always have the card.
  const withBudgets = budgetsFailed || Boolean(budgets?.items.length || budgets?.unrated);
  const presets = CASH_FLOW_VIEWS.map(v => ({
    ...v,
    show: v.id === 'spending' && !withBudgets ? v.show.filter(id => id !== 'budgets') : v.show,
    label: t(`views.${v.id as keyof (typeof catalogue)['views']}`),
  }));
  const { visible, button, dialog: arrange, views, empty, reveal } = usePageSections('cash-flow', sections, presets);
  // A landing belongs to the address it was for: Back or another navigation ends it, scroll and focus alike.
  const settling = useRef(() => {});
  const landedFrom = useRef<{ opener: HTMLElement | null } | null>(null);
  useEffect(
    () => () => {
      settling.current();
      setFindPending('');
      // Focus it put on the list goes back to what was pressed, or to the page's title when that is gone.
      const from = landedFrom.current;
      landedFrom.current = null;
      const active = document.activeElement;
      if (!from || (active && active !== document.body && !list.current?.contains(active))) return;
      const back = from.opener?.getClientRects().length ? from.opener : title.current;
      back?.focus({ preventScroll: true });
    },
    [params],
  );
  const alertSection = ['budgets', 'insights', 'owed'].includes(params.section) ? params.section : '';
  const revealedAlertSection = useRef('');
  useEffect(() => {
    if (!alertSection) {
      revealedAlertSection.current = '';
      return;
    }
    if (revealedAlertSection.current === alertSection) return;
    reveal(alertSection);
    const target = document.getElementById(`cash-flow-${alertSection}`);
    if (!target) return;
    revealedAlertSection.current = alertSection;
    settling.current = bringIntoView(target);
  }, [alertSection, visible, reveal]);
  useEffect(() => {
    if (!findPending || !list.current) return;
    settling.current = bringIntoView(list.current);
    landedFrom.current = { opener: currentOpener() };
    (findPending === 'search' ? search : heading).current?.focus({ preventScroll: true });
    setFindPending('');
  }, [findPending, visible]);
  // A search typed into the palette lands in the transactions search, the same one asked again included.
  useEffect(() => {
    if (params.q) showMatches(params.q);
    else if (params.category) showCategory(params.category);
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps

  // Money in and out share a row on a phone; an amount too long for half the width gives each tile its own row instead
  // of losing digits.
  const summarySize =
    summary && Math.max(format(summary.income).length, format(summary.spending).length) > 11 ? 'long' : undefined;
  useEffect(() => {
    if (!summary) return;
    lastSummary.size = summarySize;
  }, [summary, summarySize]);

  if (!w.transactionCount) {
    return (
      <>
        {head}
        <PagePeriod />
        <div className="card">
          <Empty
            icon={<ArrowLeftRight size={28} />}
            title={waiting ? t('empty.waiting') : t('empty.title')}
            actions={
              <>
                <Button variant="primary" onClick={() => navigate('sources')}>
                  <Landmark size={15} />
                  {waiting ? t('empty.finish') : t('empty.connect')}
                </Button>
                {/* A statement brings its own account, so a file works before any account exists. */}
                <Button variant="secondary" onClick={() => setDialog('import')}>
                  <Upload size={15} />
                  {t('empty.importFile')}
                </Button>
                <a
                  className={buttonVariants({ variant: 'ghost' })}
                  data-variant="ghost"
                  href="/sample-transactions.csv"
                  download
                >
                  <Download size={15} />
                  {t('empty.sample')}
                </a>
              </>
            }
          >
            {t('empty.hint')}
          </Empty>
        </div>
        {dialogs}
      </>
    );
  }

  return (
    <>
      {head}
      <PagePeriod />
      {arrange}
      <div className="stack">
        {button}
        <Steady id="cash-flow-health" className="steady-part">
          <SourceHealth accounts={selected ? [selected] : accounts} />
        </Steady>
        {summary && flow.error && <ReadFailed what={t('totalsWhat')} onRetry={flow.retry} />}
        <Steady id="cash-flow-totals">
          {!summary && !flow.error ? (
            // The totals' own room while they are read, so what follows doesn't move when they arrive.
            <div
              data-size={lastSummary.size}
              className="stats cash-summary cash-summary-loading"
              role="status"
              aria-busy="true"
              aria-label={t('loadingTotals')}
            >
              <div className="stat" />
              <div className="stat" />
              <div className="stat" />
            </div>
          ) : !summary ? (
            <LoadState label={t('title')} error={flow.error} retry={flow.retry} />
          ) : (
            // The last period's figures while this one loads: dimmed and busy, so they're never read as this period's.
            <div
              className={`stats cash-summary${flow.updating ? ' updating' : ''}`}
              aria-busy={flow.updating || coming || undefined}
              data-size={summarySize}
            >
              {/* The month's answer first, on the filled panel; where it came from and went beside it as tiles. */}
              <Stat
                className="stat-answer"
                label={t('stats.kept')}
                icon={<PiggyBank size={14} />}
                info={t('stats.keptInfo')}
                explain={{ label: te('flow.kept'), onOpen: () => setExplaining('kept') }}
                value={format(summary.saved, undefined, { sign: true })}
                tone={toneOf(summary.saved)}
                visual={
                  summary.savingsRate !== null && (
                    <MiniRing percent={Math.abs(summary.savingsRate)} tone={toneOf(summary.savingsRate)} />
                  )
                }
                hint={
                  <>
                    {summary.savingsRate === null
                      ? t('stats.noIncome')
                      : summary.savingsRate < -100
                        ? t('stats.spentMore')
                        : t('stats.ofIncome', { percent: shareNumber(Math.round(summary.savingsRate)) })}
                    {/* Money moved to investments is neither spending nor kept cash: said on the panel's foot, so the row
                      keeps its three tiles whatever the month holds. */}
                    {(summary.contributions ?? 0) > 0 && (
                      <span className="stat-also">
                        {t('stats.movedNote', { amount: format(summary.contributions) })}
                      </span>
                    )}
                  </>
                }
                trend={
                  usual ? againstUsual(summary.saved, usual.income - usual.spending, { higherIsGood: true }) : null
                }
              />
              <Stat
                className="stat-in"
                label={atShare ? t('stats.inShare') : t('stats.in')}
                info={atShare ? t('stats.shareInfo') : undefined}
                explain={{ label: te('flow.in'), onOpen: () => setExplaining('in') }}
                value={format(summary.income)}
                icon={<ArrowDownLeft size={14} />}
                hint={
                  summary.pending && summary.pending.income !== 0 ? (
                    <PendingNote value={summary.pending.income} format={format} />
                  ) : undefined
                }
                trend={usual ? againstUsual(summary.income, usual.income, { higherIsGood: true }) : null}
                visual={columns(
                  recent?.map(m => m.income),
                  'positive',
                )}
              />
              <Stat
                className="stat-out"
                label={atShare ? t('stats.outShare') : t('stats.out')}
                info={atShare ? t('stats.shareInfo') : undefined}
                explain={{ label: te('flow.out'), onOpen: () => setExplaining('out') }}
                value={format(summary.spending)}
                icon={<ArrowUpRight size={14} />}
                hint={
                  summary.pending && summary.pending.spending !== 0 ? (
                    <PendingNote value={summary.pending.spending} format={format} />
                  ) : undefined
                }
                trend={usual ? againstUsual(summary.spending, usual.spending, { higherIsGood: false }) : null}
                visual={columns(
                  recent?.map(m => m.spending),
                  'negative',
                )}
              />
            </div>
          )}
        </Steady>
        {(summary?.unconverted ?? 0) > 0 && (
          <p className="muted" role="note">
            {t('unconverted', { count: summary!.unconverted })}
          </p>
        )}
        {views}
        {empty}
        {visible.map(section =>
          section.node ? (
            <Steady key={section.id} id={`cash-flow-${section.id}`} className="scroll-target">
              {section.node}
            </Steady>
          ) : null,
        )}
      </div>
      {dialogs}
    </>
  );
}

/** Brings a section to the top, and keeps it there while cards above still load: until the person moves or 1.5 s pass. */
function bringIntoView(target: HTMLElement) {
  const place = () => target.scrollIntoView({ block: 'start' });
  place();
  const settle = new ResizeObserver(place);
  settle.observe(document.body);
  const stop = () => {
    settle.disconnect();
    window.removeEventListener('scroll', place);
    window.removeEventListener('wheel', stop);
    window.removeEventListener('touchmove', stop);
    window.removeEventListener('pointerdown', stop);
    window.removeEventListener('keydown', stop);
  };
  window.addEventListener('wheel', stop, { passive: true });
  window.addEventListener('touchmove', stop, { passive: true });
  window.addEventListener('pointerdown', stop, { passive: true });
  window.addEventListener('keydown', stop);
  // The palette it was chosen from takes its history step back as it closes, and the browser then puts the page where it
  // was before. For that moment, a scroll that came from no one's hand is answered with the place again.
  window.addEventListener('scroll', place, { passive: true });
  window.setTimeout(() => window.removeEventListener('scroll', place), 700);
  window.setTimeout(stop, 1500);
  return stop;
}

/** The last 12 months in one card: income and spending, or what was kept, one switch apart. */
function MoneyByMonth({ accountId }: { accountId?: string }) {
  const { t } = useTranslation('cashflow');
  const { format, currency } = usePreferences();
  const { workspace, revision } = useData();
  const [show, setShow] = useState<'flow' | 'kept'>('flow');
  const query = { accountId, currency };
  const read = useRead(
    () => getCashflowMonths(query),
    [accountId, currency],
    () => peek<CashflowMonth[]>('cashflow/months', query) ?? null,
    [Boolean(workspace), revision],
  );
  const months = read.data;
  const again = read.failed && <ReadFailed what={t('monthsWhat')} onRetry={read.retry} />;
  if (again && !months) return <Card title={t('sections.months')}>{again}</Card>;
  // Until the figures come, the twelve months they will be for: the chart's frame holds its room with empty columns.
  const loading = !months;
  const thisMonth = localDate().slice(0, 7);
  // Skip leading months before the first transaction, so the chart starts where the data does; an unknown month (null)
  // had payments, so it starts there and is drawn as unknown.
  const first = months?.findIndex(m => m.income !== 0 || m.spending !== 0) ?? -1;
  const shown = loading
    ? Array.from({ length: 12 }, (_, i) => ({
        month: shiftMonth(thisMonth, i - 11),
        income: 0,
        spending: 0,
        usualIncome: 0,
        usualSpending: 0,
      }))
    : first >= 0
      ? months.slice(first)
      : [];
  if (shown.length < 2) return null;
  // A usual month: one-offs and months with unknown figures left out.
  const known = shown.flatMap(m =>
    m.usualIncome !== null && m.usualSpending !== null
      ? [{ month: m.month, kept: m.usualIncome - m.usualSpending }]
      : [],
  );
  // The month under way counts only when it is all there is, not when the earlier months are unknown.
  const over = known.filter(m => m.month < thisMonth);
  const averaged = over.length || shown.some(m => m.month < thisMonth) ? over : known;
  const averageKept = averaged.length ? averaged.reduce((sum, m) => sum + m.kept, 0) / averaged.length : null;
  return (
    <Card
      title={t('sections.months')}
      className="by-month"
      notes={show === 'kept' ? [t('savings.note')] : []}
      subtitle={
        loading ? (
          <span className="loading-line" aria-hidden="true" />
        ) : show === 'flow' && averageKept !== null ? (
          <Trans
            t={t}
            i18nKey={averageKept >= 0 ? 'monthly.keep' : 'monthly.overspend'}
            values={{ amount: format(Math.abs(averageKept)) }}
            components={[<span className="nowrap" key="amount" />]}
          />
        ) : undefined
      }
      action={
        <Segmented<'flow' | 'kept'>
          label={t('monthly.show')}
          value={show}
          onChange={setShow}
          options={[
            { value: 'flow', label: t('monthly.flow') },
            { value: 'kept', label: t('monthly.kept') },
          ]}
        />
      }
    >
      {again}
      {show === 'flow' || loading ? (
        <MonthBars
          loading={loading}
          legend={
            <p className="legend-inline">
              <span className="dot in" /> {t('stats.in')} <span className="dot out" /> {t('stats.out')}
            </p>
          }
          format={format}
          months={shown.map(m => ({
            id: m.month,
            short: monthShort(m.month),
            long: monthYear(m.month),
            bars: [
              { label: t('stats.in'), value: m.income, tone: 'up' },
              { label: t('stats.out'), value: m.spending, tone: 'down' },
            ],
          }))}
        />
      ) : (
        <SavingsTrend accountId={accountId} bare />
      )}
    </Card>
  );
}
/** The six months up to the period's, for the small columns in the figure tiles: null when too few, or still `coming`. */
function useRecentMonths(period: { start: string; end: string }, accountId?: string) {
  const { currency } = usePreferences();
  const { workspace, revision } = useData();
  const month = period.end.slice(0, 7);
  const query = { accountId, currency, months: 36 };
  const lastSix = (all: CashflowMonth[]) => {
    const upTo = all.filter(r => r.month <= month).slice(-6);
    return upTo.filter(r => r.income || r.spending).length > 1 ? upTo : null;
  };
  const read = useRead(
    () => getCashflowMonths(query).then(lastSix),
    [month, accountId, currency],
    () => {
      const kept = peek<CashflowMonth[]>('cashflow/months', query);
      return kept ? lastSix(kept) : null;
    },
    [Boolean(workspace), revision],
  );
  return { recent: read.data, coming: !read.data && read.reading };
}
