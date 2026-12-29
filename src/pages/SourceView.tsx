// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One investment source: summary, open positions, closed positions and cash activity (server-paged).
import '../i18n/text/source';

import type { TFunction } from 'i18next';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Coins,
  NotebookPen,
  Pencil,
  Receipt,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { owned } from '../../shared/core/domain.mjs';
import { appLocale } from '../../shared/core/locale.mjs';
import { DAY } from '../../shared/core/period.mjs';
import { quantityAtShare } from '../../shared/investments/exposure.mjs';
import { tradeNoteKey } from '../../shared/investments/holdingnotes.mjs';
import { useData } from '../app/data';
import { usePreferences } from '../app/preferences';
import { useRoute } from '../app/router';
import { PAGE_SIZES, useKeptChoice } from '../app/useKeptChoice';
import { useModel } from '../app/useModel';
import { AccountDialog } from '../components/accounts/AccountDialog';
import { AreaChart } from '../components/charts/charts';
import { MiniMeter } from '../components/charts/Mini';
import { AccountAvatar, CopiedAvatar, HoldingAvatar } from '../components/identity/Avatar';
import { ChangeExplainer } from '../components/investments/ChangeExplainer';
import { Contributions } from '../components/investments/Contributions';
import { Dividends } from '../components/investments/Dividends';
import { Fees } from '../components/investments/Fees';
import { TradeNoteDialog, useHoldingNotes } from '../components/investments/HoldingNotes';
import { InvestmentResearch } from '../components/investments/InvestmentResearch';
import { PaidIn } from '../components/investments/PaidIn';
import { Performance } from '../components/investments/Performance';
import { Risk } from '../components/investments/Risk';
import { DataStatus } from '../components/overview/DataStatus';
import { SourceHealth } from '../components/sources/SourceHealth';
import { StatementImport } from '../components/sources/StatementImport';
import { LoadState } from '../components/ui/LoadState';
import { Button } from '../components/ui/primitives/button';
import { SelectField } from '../components/ui/SelectField';
import { TablePager, TableTools } from '../components/ui/TableTools';
import { Card, ChangeChip, Delta, Dialog, Empty, Segmented, signedPercent, Stat } from '../components/ui/ui';
import { api, getHistory, type HistoryPage } from '../lib/api';
import { assetClassName } from '../lib/assetClasses';
import {
  closedHint,
  combinedHoldings,
  combinedPortfolios,
  combinedRealized,
  pnlPercent,
  portfolioName,
} from '../lib/investments';
import { factsText } from '../lib/listText';
import {
  accountValue,
  combineChanges,
  continued,
  earnedFromStart,
  ownedChange,
  ownedIn,
  shortDate,
} from '../lib/model';
import { formatPercent, toneOf } from '../lib/numbers.mjs';
import type { Account } from '../types';
import type { Connection, Provider } from './sources/shared';

type Position = {
  externalId?: string;
  assetClass?: string | null;
  isin?: string | null;
  exchange?: string | null;
  positionId?: string;
  name: string;
  symbol: string | null;
  copyName?: string | null;
  openedAt: string;
  closedAt?: string;
  direction: string;
  quantity: string;
  invested: string;
  pnl: string | null;
  leverage: number;
  currency: string;
};
type Activity = {
  externalId: string;
  date: string;
  kind: string;
  description: string;
  amount: string;
  currency: string;
};
type Tab = 'summary' | 'positions' | 'returns' | 'income' | 'trades' | 'activity' | 'research';
const TABS: Tab[] = ['summary', 'positions', 'returns', 'income', 'trades', 'activity', 'research'];
/** How many holdings the summary lists before its link to all of them. */
const TOP_HOLDINGS = 5;

type T = TFunction<'source'>;
const KINDS = ['CopyTransfer', 'TradeOpen', 'TradeClose', 'Tax', 'Fee'] as const;
const kindLabel = (t: T, kind: string) =>
  (KINDS as readonly string[]).includes(kind) ? t(`kinds.${kind as (typeof KINDS)[number]}`) : kind;
const when = (t: T, iso?: string) =>
  iso
    ? new Date(iso).toLocaleString(appLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : t('never');

export function SourceView({ account }: { account: Account }) {
  const { t } = useTranslation('source');
  const model = useModel();
  const { reload, revision, insightsLoading, insightsError, retryInsights, period } = useData();
  const { format, currency } = usePreferences();
  const insights = model.insightsFor(account);
  // The section lives in the address, so a link, a reload and back or forward all land on it.
  const { params, navigate: go } = useRoute();
  const tab: Tab = TABS.includes(params.section as Tab) ? (params.section as Tab) : 'summary';
  const setTab = (section: Tab) => go('investments', account.id, section === 'summary' ? {} : { section });
  const [connection, setConnection] = useState<Connection | null>(null);
  // The source it comes from, for the statements it can read.
  const [provider, setProvider] = useState<Provider | null>(null);
  const importer = provider?.importers[0];
  const [dialog, setDialog] = useState<'' | 'edit' | 'statement'>('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [refreshError, setRefreshError] = useState('');

  useEffect(() => {
    // What it was linked to before says nothing about now, and an answer that comes late belongs to an earlier read.
    if (!account.source) return setConnection(null);
    let live = true;
    api<{ connections: Connection[]; providers: Provider[] }>('sources')
      .then(data => {
        if (!live) return;
        const linked = data.connections.find(c => c.id === account.source!.connectionId) ?? null;
        setConnection(linked);
        setProvider(data.providers.find(p => p.id === linked?.providerId) ?? null);
      })
      .catch(() => live && setConnection(null));
    return () => {
      live = false;
    };
  }, [account.source?.connectionId, revision]); // eslint-disable-line react-hooks/exhaustive-deps

  async function refresh() {
    if (!account.source) return;
    setBusy(true);
    setMessage('');
    setRefreshError('');
    try {
      await api('sources/details', { connectionId: account.source.connectionId, refresh: true });
      await reload();
      setMessage(t('refreshed'));
    } catch (e) {
      setRefreshError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const value = accountValue(account, model.value);
  const change = insights ? combineChanges([ownedChange(account, insights.change)], model.value) : null;
  const percent = change?.change != null && change.start ? (change.change / change.start) * 100 : null;
  const portfolios = combinedPortfolios([account], model.insightsFor, model.value);
  const realized = combinedRealized([account], model.insightsFor, model.value);
  // Open P/L sums holdings with a known gain; the rest are counted, not treated as zero.
  const holdings = insights ? combinedHoldings([account], model.insightsFor, model.value) : [];
  const known = holdings.filter(h => h.pnl !== null);
  const unknown = holdings.length - known.length;
  const openPnl = known.reduce((s, h) => s + (h.pnl ?? 0), 0);
  const openInvested = known.reduce((s, h) => s + (h.invested ?? 0), 0);
  // Statement-based sources (no API) are valued from imports, with market prices when available.
  const pricedAt = account.source?.pricedAt;
  const statements = account.source?.atCost !== undefined;

  // Sample accounts have synthetic history and nothing to refresh.
  const sample = account.source?.connectionId.startsWith('demo:') ?? false;
  const actions = (
    <div className="page-actions">
      {account.source && !sample && !statements && (
        <Button variant="secondary" disabled={busy || connection?.status === 'disconnected'} onClick={refresh}>
          <RefreshCw size={15} />
          {busy ? t('refreshing') : t('refresh')}
        </Button>
      )}
      {connection?.archiveId && importer && (
        <Button variant="secondary" onClick={() => setDialog('statement')}>
          <Upload size={15} />
          {t('importStatement')}
        </Button>
      )}
      <Button variant="ghost" onClick={() => setDialog('edit')}>
        <Pencil size={15} />
        {t('edit')}
      </Button>
    </div>
  );

  return (
    <div className="stack">
      <div className="toolbar card" style={{ borderBottom: 0 }}>
        <span className="muted" style={{ fontSize: 'var(--text-sm)' }}>
          {sample
            ? t('sample')
            : statements
              ? `${t('lastUpdated', { when: when(t, account.source?.asOf) })}, ${continued(pricedAt ? t('pricesFrom', { date: shortDate(pricedAt) }) : t('atCost'))}`
              : account.source
                ? t('lastSynced', { when: when(t, insights?.fetchedAt ?? connection?.lastFetchedAt) })
                : t('byHand')}
          {account.currency !== currency && `, ${t('heldIn', { currency: account.currency })}`}
          {account.share !== undefined && `, ${t('share', { share: account.share })}`}
        </span>
        <span className="grow" />
        {actions}
      </div>
      <SourceHealth accounts={[account]} />
      <DataStatus accounts={[account]} />
      {message && (
        <div className="alert success" role="status">
          {message}
        </div>
      )}
      {refreshError && (
        <div className="alert error" role="alert">
          {refreshError}
        </div>
      )}
      {/* Several provider notes share one box rather than a stack of separate ones. */}
      {insights && insights.warnings.length > 1 ? (
        <div className="alert note" role="note">
          <ul className="note-list">
            {insights.warnings.map(warning => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      ) : (
        insights?.warnings.map(warning => (
          <div className="alert note" role="note" key={warning}>
            {warning}
          </div>
        ))
      )}

      {!insights ? (
        <div className="card">
          {account.source && (insightsLoading || insightsError) ? (
            <LoadState label={t('history')} error={insightsError} retry={retryInsights} />
          ) : (
            <Empty
              title={account.source ? t('noHistory') : t('noPositions')}
              actions={
                account.source ? (
                  <Button variant="secondary" disabled={busy} onClick={refresh}>
                    {t('refreshPositions')}
                  </Button>
                ) : (
                  <Button variant="secondary" onClick={() => go('sources')}>
                    {t('connect')}
                  </Button>
                )
              }
            >
              {account.source ? t('noHistoryHint') : t('noPositionsHint')}
            </Empty>
          )}
        </div>
      ) : (
        <>
          <div className="stats">
            <Stat
              className="stat-answer"
              label={t('stats.value')}
              value={value === null ? '—' : format(value)}
              hint={
                change?.change != null ? (
                  <Delta value={change.change} percent={percent} format={n => format(n, undefined, { sign: true })} />
                ) : undefined
              }
            />
            <Stat
              info={t('stats.openPnlInfo')}
              label={t('stats.openPnl')}
              value={holdings.length && !known.length ? '—' : format(openPnl, undefined, { sign: true })}
              tone={known.length ? toneOf(openPnl) : undefined}
              // What the holdings with a known gain are worth, against a tick at what was paid for them.
              visual={
                known.length > 0 &&
                openInvested > 0 && (
                  <MiniMeter
                    value={openInvested + openPnl}
                    max={Math.max(openInvested + openPnl, openInvested)}
                    guide={openInvested}
                    tone={toneOf(openPnl)}
                  />
                )
              }
              hint={
                holdings.length && !known.length
                  ? t(statements ? 'stats.unknownNoPrices' : 'stats.unknownNotReported', {
                      holdings: t('holdings', { count: holdings.length }),
                    })
                  : [
                      openInvested ? signedPercent((openPnl / openInvested) * 100) : null,
                      unknown
                        ? t(statements ? 'stats.withoutPrice' : 'stats.withoutGain', {
                            holdings: t('holdings', { count: unknown }),
                          })
                        : t('holdings', { count: holdings.length }),
                    ]
                      .filter(Boolean)
                      .join(', ')
              }
            />
            <Stat
              info={t('stats.realizedInfo')}
              label={t('stats.realized')}
              value={change?.realized != null ? format(change.realized, undefined, { sign: true }) : '—'}
              tone={toneOf(change?.realized)}
              hint={closedHint(realized)}
            />
            <Stat
              info={t('stats.incomeInfo')}
              label={t('stats.income')}
              value={change?.income != null ? format(change.income) : '—'}
              hint={t('stats.thisPeriod')}
            />
          </div>

          <div className="source-sections">
            <Segmented<Tab>
              label={t('sections')}
              value={tab}
              onChange={setTab}
              options={[
                { value: 'summary', label: t('tabs.summary') },
                { value: 'positions', label: t('tabs.positions') },
                { value: 'returns', label: t('tabs.returns') },
                { value: 'income', label: t('tabs.income') },
                { value: 'trades', label: t('tabs.trades') },
                { value: 'activity', label: t('tabs.activity') },
                { value: 'research', label: t('tabs.research') },
              ]}
            />
          </div>
          {tab === 'summary' && (
            <div className="grid-2">
              <Card title={t('valueOverTime')} subtitle={t('endOfDay')}>
                <AreaChart
                  points={insights.series.map(p => ({
                    date: p.date,
                    value: model.value(owned(account, p.total), insights.currency, model.fx?.[p.date]),
                  }))}
                  format={n => format(n)}
                  axisFormat={n => format(n, undefined, { compact: true })}
                  label={t('valueLabel', { name: account.name })}
                  height={200}
                />
              </Card>
              <Card title={t('whatChanged')} subtitle={t('thisPeriod')}>
                {change && <ChangeExplainer change={change} format={format} compact />}
              </Card>
            </div>
          )}
          {tab === 'summary' && holdings.length > 0 && (
            <Card
              title={t('topHoldings')}
              action={
                <button type="button" className="text-button" onClick={() => setTab('positions')}>
                  {t('allHoldings', { count: holdings.length })}
                </button>
              }
              bodyClass=""
            >
              <div className="list">
                {[...holdings]
                  .sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity))
                  .slice(0, TOP_HOLDINGS)
                  .map(h => {
                    const pct = pnlPercent(h.pnl, h.invested);
                    return (
                      <button
                        className="list-row"
                        key={h.key}
                        onClick={() => go('investments', 'holding', { key: h.key })}
                      >
                        <HoldingAvatar
                          symbol={h.symbol}
                          name={h.name}
                          crypto={h.assetClass === 'Crypto'}
                          isin={h.isin}
                          exchange={h.exchange}
                        />
                        <span className="grow">
                          <strong>{h.symbol || h.name}</strong>
                          {h.symbol && h.symbol !== h.name && <small>{h.name}</small>}
                        </span>
                        <span className="end">
                          <strong>{h.value === null ? '—' : format(h.value)}</strong>
                          {pct !== null && (
                            <small className={toneOf(pct, 0.05)}>{formatPercent(pct, 1, { sign: true })}</small>
                          )}
                        </span>
                      </button>
                    );
                  })}
              </div>
            </Card>
          )}
          {/* What you and an employer paid in is part of a pension pot's answer. */}
          {tab === 'summary' && <PaidIn account={account} insights={insights} />}
          {/* Deeper answers each have their own view, entered on purpose; the period and account stay. */}
          {tab === 'returns' && <Performance accountId={account.id} />}
          {tab === 'returns' && (
            <Contributions
              accountId={account.id}
              earned={earnedFromStart([account], () => insights?.change, model.value, period.start)}
            />
          )}
          {tab === 'returns' && <Risk accountId={account.id} />}
          {tab === 'income' && <Dividends accountId={account.id} holdings={holdings} />}
          {tab === 'income' && <Fees accountId={account.id} />}
          {tab === 'research' &&
            (value === null ? (
              <p className="form-hint">{t('needsRate')}</p>
            ) : (
              <InvestmentResearch holdings={holdings} total={value} />
            ))}
          {tab === 'positions' && <PositionsTable account={account} />}
          {tab === 'trades' && <TradesTable account={account} />}
          {tab === 'activity' && <ActivityTable account={account} />}
          {tab === 'summary' && (
            <Card title={t('portfolios')} subtitle={t('portfoliosHint')} bodyClass="">
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>{t('columns.portfolio')}</th>
                      <th className="right">{t('columns.value')}</th>
                      <th className="right">{t('columns.openPnl')}</th>
                      <th className="right">{t('columns.return')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {portfolios.map(p => {
                      const pct = pnlPercent(p.pnl, p.invested);
                      return (
                        <tr key={p.key}>
                          <td>
                            <div className="with-avatar">
                              {/* Beside copied investors' pictures every row has a mark; with none, the page says whose it is. */}
                              {p.copied ? (
                                <CopiedAvatar name={p.name} avatar={p.avatar} />
                              ) : (
                                portfolios.some(other => other.copied) && <AccountAvatar account={account} />
                              )}
                              <div>
                                <span className="primary-text">{portfolioName(p)}</span>
                                <span className="secondary-text">
                                  {p.positions
                                    ? t('positions', { count: p.positions })
                                    : p.rest === 'not-valued'
                                      ? t('notValued')
                                      : t('notInvested')}
                                </span>
                              </div>
                            </div>
                          </td>
                          <td className="right">{p.value === null ? '—' : format(p.value)}</td>
                          <td className={`right ${toneOf(p.pnl) ?? 'muted'}`}>
                            {p.positions && p.pnl !== null ? format(p.pnl, undefined, { sign: true }) : '—'}
                          </td>
                          <td className={`right ${(p.positions && toneOf(pct)) || 'muted'}`}>
                            {pct === null || !p.positions ? '—' : signedPercent(pct)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}

      {dialog === 'edit' && <AccountDialog account={account} onClose={() => setDialog('')} />}
      {dialog === 'statement' && connection?.archiveId && provider && importer && (
        <Dialog title={t('importTitle')} wide onClose={() => setDialog('')}>
          <StatementImport
            archiveId={connection.archiveId}
            label={connection.label}
            provider={provider.name}
            importer={importer}
            onDone={result => {
              setDialog('');
              setMessage(t('imported', { added: result.added, duplicates: result.duplicates }));
              void reload();
            }}
          />
        </Dialog>
      )}
    </div>
  );
}

const HISTORY_SORTS = ['source', 'date-desc', 'date-asc', 'name-asc', 'name-desc', 'amount-desc', 'amount-asc'];

/** The search and page size of the list a table sits in, in place of its own. */
type SharedList = { query: string; pageSize: number };

/** Server-paged table with search, used for positions, trades and activity. */
function usePaged<T>(
  account: Account,
  kind: 'positions' | 'trades' | 'activity',
  extra: { group?: string; shared?: SharedList } = {},
) {
  const { period, revision } = useData();
  const [ownQuery, setQuery] = useState('');
  const query = extra.shared?.query ?? ownQuery;
  const [sort, setSort] = useKeptChoice<string>(`${kind}-sort`, HISTORY_SORTS, 'source');
  const [page, setPage] = useState(0);
  const [ownPageSize, setPageSize] = useKeptChoice(`${kind}-per-page`, PAGE_SIZES, 25);
  const pageSize = extra.shared?.pageSize ?? ownPageSize;
  // What the rows were found by. An answer or a failure for other words, order or period says nothing about these; one
  // for another page still does, as the pager names the page the rows are from.
  const asked = JSON.stringify([account.id, kind, query, sort, pageSize, extra.group, period.start, period.end]);
  const [answer, setAnswer] = useState<{ asked: string; page: number; data: HistoryPage<T> } | null>(null);
  const [failure, setFailure] = useState<{ asked: string; message: string } | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => setPage(0), [account.id, query, sort, pageSize, extra.group, period.start, period.end]);
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(
      () => {
        getHistory<T>({
          accountId: account.id,
          kind,
          query,
          sort,
          page,
          pageSize,
          group: extra.group,
          ...(kind === 'positions' ? {} : { from: period.start, to: period.end }),
        })
          .then(data => live && (setAnswer({ asked, page, data }), setFailure(null)))
          .catch(e => live && setFailure({ asked, message: (e as Error).message }));
      },
      query ? 200 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [account.id, kind, query, sort, page, pageSize, extra.group, period.start, period.end, revision, again, asked]);
  return {
    query,
    setQuery,
    sort,
    setSort,
    page,
    setPage,
    pageSize,
    setPageSize,
    data: answer?.data ?? null,
    /** False while the rows held are still the last search's: they stay in place, but count for nothing. */
    current: answer?.asked === asked,
    /** Rows of another page or question, shown until the ones asked for arrive. */
    waiting: answer?.asked !== asked || answer.page !== page,
    error: failure?.asked === asked ? failure.message : '',
    retry: () => setAgain(n => n + 1),
  };
}

function TableShell<T>({
  title,
  paged,
  children,
  filters,
  placeholder,
  amounts,
  compact = false,
}: {
  /** What the amount sort compares, in the account's currency, when this list has one. */
  amounts?: string;
  title: string;
  paged: ReturnType<typeof usePaged<T>>;
  children: React.ReactNode;
  filters?: React.ReactNode;
  placeholder: string;
  /** In a combined list: nothing at all when empty, and its search and page size are the list's. */
  compact?: boolean;
}) {
  const { t } = useTranslation('source');
  const { t: common } = useTranslation('common');
  const { data, current, waiting, page, setPage, query, setQuery, pageSize, setPageSize, error, retry } = paged;
  const name = title.toLowerCase();
  // A source with nothing found stays out while the next search is asked, so typing doesn't flash it in and out; a
  // search that failed says so.
  if (compact && !error && data && !data.total) return null;
  // After a failure the last search's rows, count and pages say nothing about this one.
  const shown = current || !error ? data : null;
  const pager = (label: string) => ({
    label,
    previousLabel: t('table.previous', { name }),
    nextLabel: t('table.next', { name }),
    page: shown?.page ?? page,
    pages: shown?.pages ?? 1,
    pageSize,
    total: shown?.total ?? null,
    onPage: setPage,
  });
  const sortField = (
    <SelectField
      label={t('table.sort', { name })}
      value={paged.sort}
      onChange={paged.setSort}
      options={[
        { value: 'source', label: t('table.sourceOrder') },
        { value: 'date-desc', label: t('table.newest') },
        { value: 'date-asc', label: t('table.oldest') },
        { value: 'name-asc', label: t('table.nameAsc') },
        { value: 'name-desc', label: t('table.nameDesc') },
        ...(amounts
          ? [
              { value: 'amount-desc', label: t('table.highToLow', { amounts }) },
              { value: 'amount-asc', label: t('table.lowToHigh', { amounts }) },
            ]
          : []),
      ]}
    />
  );
  return (
    <section className="card">
      {compact ? (
        // The list around it brings the search and page size; the source keeps its name, order and pages.
        <div className="source-head">
          <h2>{title}</h2>
          {shown && shown.total > 1 && sortField}
          {shown && shown.pages > 1 && <TablePager {...pager(t('table.pages', { title }))} />}
        </div>
      ) : (
        <TableTools
          title={<h2>{title}</h2>}
          search={{ label: placeholder, placeholder, value: query, onChange: setQuery }}
          filters={
            <>
              {filters}
              {sortField}
            </>
          }
          pageSize={{
            label: t('table.perPage', { title }),
            value: pageSize,
            options: [...PAGE_SIZES],
            onChange: setPageSize,
          }}
          pager={pager(t('table.pages', { title }))}
        />
      )}
      {error && (
        <div className="alert error" style={{ margin: 12 }}>
          {error}{' '}
          <button type="button" className="text-button" onClick={retry}>
            {common('errors.tryAgain')}
          </button>
        </div>
      )}
      {(shown || !error) && (
        <div className="table-wrap" aria-busy={waiting || undefined}>
          {children}
        </div>
      )}
      {current && data && !data.total && <Empty title={t('table.empty')}>{t('table.emptyHint')}</Empty>}
      {shown && shown.pages > 1 && (
        <div className="table-foot">
          <TablePager {...pager(t('table.pagesBottom', { title }))} />
        </div>
      )}
    </section>
  );
}

const day = (iso?: string) => (iso ? shortDate(iso) : '—');

function PositionsTable({ account }: { account: Account }) {
  const { t } = useTranslation('source');
  // A cost, and the currency itself, are missing when the source didn't say. With `investedIsValue` the amount is what
  // the position is worth today.
  const paged = usePaged<Omit<Position, 'invested'> & { invested: string | null; investedIsValue?: boolean }>(
    account,
    'positions',
  );
  const { value, format, units } = usePreferences();
  const rows = paged.data?.rows ?? [];
  // Copy-trading rows of the same stock differ only by portfolio, so the column shows as soon as any row is a copy
  // (a page can hold one copier's positions only).
  const portfolios = rows.some(p => p.copyName && p.copyName !== '-' && p.copyName !== 'Direct');
  const signed = (amount: string, currency: string) => {
    const v = value(amount, currency);
    return v === null ? '—' : format(v, undefined, { sign: true });
  };
  return (
    <TableShell
      title={t('tabs.positions')}
      paged={paged}
      placeholder={t('searchPositions')}
      amounts={t('columns.value')}
    >
      <table className="positions-table">
        <thead>
          <tr>
            <th>{t('columns.holding')}</th>
            {portfolios && <th className="hide-sm">{t('columns.portfolio')}</th>}
            <th className="right hide-sm fold-md">{t('columns.quantity')}</th>
            <th className="right hide-sm fold-md">{t('columns.invested')}</th>
            <th className="right">{t('columns.value')}</th>
            <th className="right hide-sm">{t('columns.gain')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p, i) => {
            const pct = p.pnl === null ? null : pnlPercent(Number(p.pnl), Number(p.invested));
            // Your share of a jointly held account; the percentage is unchanged.
            const invested = p.invested === null ? null : value(ownedIn(account, p.invested, p.currency), p.currency);
            const gain = p.pnl === null ? null : value(ownedIn(account, p.pnl, p.currency), p.currency);
            // Current value = invested + gain, added after conversion (amounts stay decimal strings until then).
            const worth = p.investedIsValue ? invested : invested === null || gain === null ? null : invested + gain;
            const cost = p.investedIsValue ? null : invested;
            const tone = toneOf(p.pnl === null ? null : Number(p.pnl)) ?? 'muted';
            return (
              <tr key={p.externalId ?? i}>
                <td>
                  <div className="with-avatar">
                    <HoldingAvatar
                      symbol={p.symbol}
                      name={p.name}
                      crypto={account.kind === 'Crypto' || /crypto/i.test(p.assetClass ?? '')}
                      isin={p.isin}
                      exchange={p.exchange}
                    />
                    <div>
                      <span className="primary-text">{p.symbol || p.name}</span>
                      <span className="secondary-text">
                        {factsText([
                          p.symbol && p.name,
                          p.leverage > 1
                            ? `${p.leverage}× ${p.direction}`
                            : p.direction === 'Short' && continued(t('short')),
                          t('since', { date: shortDate(p.openedAt) }),
                        ])}
                      </span>
                    </div>
                  </div>
                </td>
                {portfolios && <td className="hide-sm">{p.copyName || t('direct')}</td>}
                <td className="right hide-sm fold-md">
                  {units(quantityAtShare(p.quantity, account.share) ?? p.quantity)}
                </td>
                <td className="right hide-sm fold-md muted">{cost === null ? '—' : format(cost)}</td>
                <td className="right">
                  <strong>{worth === null ? '—' : format(worth)}</strong>
                  <span className={`position-gain show-sm ${tone}`}>
                    {p.pnl === null ? t('gainUnavailable') : signed(ownedIn(account, p.pnl, p.currency), p.currency)}
                    {pct !== null && <span>{signedPercent(pct)}</span>}
                  </span>
                </td>
                <td className={`right hide-sm ${tone}`}>
                  {p.pnl === null ? '—' : signed(ownedIn(account, p.pnl, p.currency), p.currency)}
                  {pct !== null && (
                    <div className="secondary-text" style={{ textAlign: 'right' }}>
                      {signedPercent(pct)}
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableShell>
  );
}

export function TradesTable({
  account,
  title,
  compact = false,
  shared,
  onTotal,
}: {
  account: Account;
  title?: string;
  compact?: boolean;
  shared?: SharedList;
  /** How many closed positions the source has for this search and period; null while asked, or when it couldn't be. */
  onTotal?: (total: number | null) => void;
}) {
  const { t } = useTranslation('source');
  const paged = usePaged<Position>(account, 'trades', { shared });
  const { value, format } = usePreferences();
  const rows = paged.data?.rows ?? [];
  const total = paged.current && !paged.error ? (paged.data?.total ?? null) : null;
  useEffect(() => {
    onTotal?.(total);
  }, [total]); // eslint-disable-line react-hooks/exhaustive-deps
  const portfolios = rows.some(trade => trade.copyName && trade.copyName !== '-' && trade.copyName !== 'Direct');
  // The person's own note on a closed position: why they sold. Shown under its name once written.
  const { notes, setNotes } = useHoldingNotes();
  const [noting, setNoting] = useState<Position | null>(null);
  return (
    <TableShell
      title={title ?? t('tabs.trades')}
      paged={paged}
      placeholder={t('searchPositions')}
      amounts={t('columns.gain')}
      compact={compact}
    >
      {/* Beside the open holdings, the same rows: avatar, name line and result pill; only the columns differ. */}
      <table className={compact ? 'holdings-table closed-table' : undefined}>
        <thead>
          <tr>
            <th>{t('columns.holding')}</th>
            {portfolios && <th className="hide-sm">{t('columns.portfolio')}</th>}
            <th className="right hide-sm">{t('columns.heldFor')}</th>
            <th className="right hide-sm">{t('columns.invested')}</th>
            <th className="right">{t('columns.result')}</th>
            {compact && <th className="right hide-sm">{t('columns.return')}</th>}
            {notes && <th className="trade-note-column" aria-label={t('columns.note')} />}
          </tr>
        </thead>
        <tbody>
          {rows.map((trade, i) => {
            const written =
              trade.externalId && notes ? notes.trades[tradeNoteKey(account.id, trade.externalId)] : undefined;
            const invested = value(ownedIn(account, trade.invested, trade.currency), trade.currency);
            const result =
              trade.pnl === null ? null : value(ownedIn(account, trade.pnl, trade.currency), trade.currency);
            const pct = trade.pnl === null ? null : pnlPercent(Number(trade.pnl), Number(trade.invested));
            return (
              <tr key={trade.externalId ?? i}>
                <td>
                  <div className="with-avatar">
                    <HoldingAvatar
                      symbol={trade.symbol}
                      name={trade.name}
                      // A coin traded at a general broker is still a coin: its ticker may name a listed share too.
                      crypto={account.kind === 'Crypto' || trade.assetClass === 'Crypto'}
                      isin={trade.isin}
                      exchange={trade.exchange}
                      size={compact ? undefined : 30}
                    />
                    <div>
                      <span className="primary-text">{trade.symbol || trade.name}</span>
                      {compact ? (
                        // The open list's line: the name gives way first, the class and the date stay whole.
                        <span className="secondary-text holding-line">
                          {trade.symbol && trade.symbol !== trade.name && (
                            <span className="holding-line-name">{trade.name}</span>
                          )}
                          {trade.assetClass && <span className="class-tag">{assetClassName(trade.assetClass)}</span>}
                          <span className="closed-on">{t('closed', { date: day(trade.closedAt) })}</span>
                        </span>
                      ) : (
                        <span className="secondary-text">
                          {trade.symbol && trade.symbol !== trade.name ? `${trade.name}, ` : ''}
                          {t('closed', { date: day(trade.closedAt) })}
                        </span>
                      )}
                      {written && (
                        <span className="secondary-text trade-note">
                          {written.tags.map(tag => (
                            <span key={tag} className="chip">
                              {tag}
                            </span>
                          ))}
                          {written.note}
                        </span>
                      )}
                    </div>
                  </div>
                </td>
                {portfolios && (
                  <td className="hide-sm">{trade.copyName && trade.copyName !== '-' ? trade.copyName : t('direct')}</td>
                )}
                <td className="right hide-sm muted">{heldFor(t, trade.openedAt, trade.closedAt)}</td>
                <td className="right hide-sm muted">{invested === null ? '—' : format(invested)}</td>
                <td className={`right ${toneOf(result) ?? 'muted'}`}>
                  {result === null ? '—' : format(result, undefined, { sign: true })}
                  {pct !== null && (
                    <div className={`secondary-text${compact ? ' show-sm' : ''}`} style={{ textAlign: 'right' }}>
                      {signedPercent(pct)}
                    </div>
                  )}
                </td>
                {compact && (
                  <td className="right hide-sm closed-return">{pct === null ? '—' : <ChangeChip percent={pct} />}</td>
                )}
                {notes && (
                  <td className="trade-note-column">
                    {trade.externalId && (
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={t(written ? 'editNote' : 'addNote', { name: trade.symbol || trade.name })}
                        title={t(written ? 'editNote' : 'addNote', { name: trade.symbol || trade.name })}
                        onClick={() => setNoting(trade)}
                      >
                        <NotebookPen size={15} aria-hidden />
                      </button>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {noting?.externalId && notes && (
        <TradeNoteDialog
          accountId={account.id}
          trade={{ externalId: noting.externalId, symbol: noting.symbol, name: noting.name }}
          notes={notes}
          onSaved={setNotes}
          onClose={() => setNoting(null)}
        />
      )}
    </TableShell>
  );
}
/** "3 days", "5 months", "2.1 years" between two dates. */
function heldFor(t: T, from?: string, to?: string) {
  if (!from || !to) return '—';
  const days = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / DAY));
  if (days < 1) return t('sameDay');
  if (days < 60) return t('days', { count: days });
  if (days < 730) return t('months', { count: Math.round(days / 30.4) });
  return t('years', {
    years: (days / 365.25).toLocaleString(appLocale(), { maximumFractionDigits: 1, minimumFractionDigits: 1 }),
  });
}

/** Cash activity kinds: a colour and an icon so deposits, dividends and fees are told apart at a glance. */
const ACTIVITY_TONES: Record<string, { tone: string; icon: typeof ArrowDownLeft }> = {
  Deposit: { tone: 'in', icon: ArrowDownLeft },
  Withdrawal: { tone: 'out', icon: ArrowUpRight },
  Dividend: { tone: 'income', icon: Coins },
  Interest: { tone: 'income', icon: Coins },
  Staking: { tone: 'income', icon: Coins },
  Fee: { tone: 'cost', icon: Receipt },
  Tax: { tone: 'cost', icon: Receipt },
};

function ActivityTable({ account }: { account: Account }) {
  const { t } = useTranslation('source');
  const [group, setGroup] = useState('cash');
  const paged = usePaged<Activity>(account, 'activity', { group });
  const { value, format } = usePreferences();
  return (
    <TableShell
      title={t('tabs.activity')}
      paged={paged}
      placeholder={t('searchActivity')}
      filters={
        <Segmented
          label={t('activityType')}
          value={group}
          onChange={setGroup}
          options={[
            { value: 'cash', label: t('cashMovements') },
            { value: 'trading', label: t('trades') },
            { value: 'all', label: t('all') },
          ]}
        />
      }
    >
      <table>
        <thead>
          <tr>
            <th>{t('columns.activity')}</th>
            <th className="hide-sm">{t('columns.details')}</th>
            <th className="right">{t('columns.amount')}</th>
          </tr>
        </thead>
        <tbody>
          {paged.data?.rows.map(a => {
            const look = ACTIVITY_TONES[a.kind] ?? { tone: 'other', icon: ArrowLeftRight };
            const Icon = look.icon;
            const v = value(owned(a), a.currency);
            return (
              <tr key={a.externalId}>
                <td>
                  <div className="with-avatar">
                    <span className={`activity-icon ${look.tone}`}>
                      <Icon size={15} />
                    </span>
                    <div>
                      <span className="primary-text">{kindLabel(t, a.kind)}</span>
                      <span className="secondary-text">{day(a.date)}</span>
                      <span className="secondary-text show-sm">{a.description}</span>
                    </div>
                  </div>
                </td>
                <td className="hide-sm">
                  <span className="secondary-text">{a.description}</span>
                </td>
                <td className={`right ${v === null || v === 0 ? 'muted' : v < 0 ? '' : 'positive'}`}>
                  {v === null ? '—' : format(v, undefined, { sign: true })}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableShell>
  );
}
