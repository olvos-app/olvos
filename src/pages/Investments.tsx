// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Investments: all holdings across sources, then a single source (SourceView).
import '../i18n/text/explain';
import '../i18n/text/investments';

import * as Popover from '@radix-ui/react-popover';
import { ChevronRight, CircleCheck, Coins, Columns3, PlugZap, Plus, TrendingUp, Wallet } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { sortedBy } from '../../shared/accounts/combined.mjs';
import { currencies, minor, owned, toAmount } from '../../shared/core/domain.mjs';
import { holdingAt } from '../../shared/investments/instruments.mjs';
import { useClassifications } from '../app/classifications';
import { useData } from '../app/data';
import { readDraft, usePreferences, writeDraft } from '../app/preferences';
import { useRoute } from '../app/router';
import { PAGE_SIZES } from '../app/useKeptChoice';
import { useKnownSub } from '../app/useKnownSub';
import { useModel } from '../app/useModel';
import { usePhone, useWide } from '../app/useWide';
import { AreaChart, Donut } from '../components/charts/charts';
import { MiniRing } from '../components/charts/Mini';
import { Sparkline } from '../components/charts/Sparkline';
import { AccountAvatar, CopiedAvatar, HoldingAvatar } from '../components/identity/Avatar';
import { AddHolding } from '../components/investments/AddHolding';
import { AfterSale } from '../components/investments/AfterSale';
import { AllocationTargets } from '../components/investments/AllocationTargets';
import { AllocationView, SourcesShown } from '../components/investments/AllocationView';
import { ChangeExplainer } from '../components/investments/ChangeExplainer';
import { ClassificationAssignments } from '../components/investments/ClassificationAssignments';
import { ClassificationBreakdown } from '../components/investments/ClassificationBreakdown';
import { ClassificationEditor } from '../components/investments/ClassificationEditor';
import { Contributions } from '../components/investments/Contributions';
import { Dividends } from '../components/investments/Dividends';
import { Fees } from '../components/investments/Fees';
import { GainCalendar } from '../components/investments/GainCalendar';
import { InvestmentActivity } from '../components/investments/InvestmentActivity';
import { InvestmentResearch } from '../components/investments/InvestmentResearch';
import { MonthlyReturns } from '../components/investments/MonthlyReturns';
import { Performance } from '../components/investments/Performance';
import { Risk } from '../components/investments/Risk';
import { TradeJournal } from '../components/investments/TradeJournal';
import { DataStatus } from '../components/overview/DataStatus';
import { NetWorthExplain } from '../components/overview/Explain';
import { SourceHealth } from '../components/sources/SourceHealth';
import { HeldText } from '../components/ui/Held';
import { LoadState } from '../components/ui/LoadState';
import { NotFound } from '../components/ui/NotFound';
import { PageSlot, usePageSections } from '../components/ui/PageSections';
import { PagePeriod } from '../components/ui/PeriodPicker';
import { Button, buttonVariants } from '../components/ui/primitives/button';
import { SelectField } from '../components/ui/SelectField';
import { Steady } from '../components/ui/Steady';
import { TablePager, TableTools } from '../components/ui/TableTools';
import {
  Bar,
  Card,
  ChangeChip,
  Delta,
  Empty,
  Segmented,
  signedPercent,
  type Sort,
  SortHeader,
  Stat,
} from '../components/ui/ui';
import type catalogue from '../i18n/en/investments.json';
import { assetClassName } from '../lib/assetClasses';
import { PHONE } from '../lib/breakpoints';
import {
  closedHint,
  combinedHoldings,
  combinedPortfolios,
  combinedRealized,
  type Holding,
  isValued,
  missingFromTotal,
  pnlPercent,
  portfolioLabel,
  portfolioName,
  unvaluedParts,
} from '../lib/investments';
import { listText } from '../lib/listText';
import { earnedFromStart, netWorthSeries, shortDate, topWithOther } from '../lib/model';
import { drawnShare, formatNumber, formatPercent, toneOf } from '../lib/numbers.mjs';
import { inPortfolio, portfolioTotal } from '../lib/portfolio';
import { HoldingPage } from './HoldingPage';
import { SourceView, TradesTable } from './SourceView';

type HoldingSort = Sort<'name' | 'value' | 'pnl' | 'pct'>;
const PAGE = 25;
// The order and rows per page are kept for the tab, so a reload shows the list as it was; never what it lists.
const SORTS = ['name', 'value', 'pnl', 'pct'];
function keptList(): { sort: HoldingSort; pageSize: number } {
  const kept = readDraft<{ sort?: HoldingSort; pageSize?: number }>('holdings-list');
  const sort =
    kept?.sort && SORTS.includes(kept.sort.key) && (kept.sort.dir === 'asc' || kept.sort.dir === 'desc')
      ? kept.sort
      : ({ key: 'value', dir: 'desc' } as HoldingSort);
  const pageSize = PAGE_SIZES.includes(kept?.pageSize ?? 0) ? kept!.pageSize! : PAGE;
  return { sort, pageSize };
}

/**
 * The holdings list as it was left, for this visit only (memory, not storage): back from a holding, its search,
 * filters, sort and page are as they were, and the row it was opened from has the focus again.
 */
const listState: {
  positions: 'open' | 'closed';
  query: string;
  assetClass: string;
  sort: HoldingSort;
  page: number;
  pageSize: number;
  sourceId: string;
  opened: string | null;
} = {
  positions: 'open',
  query: '',
  assetClass: '',
  page: 0,
  ...keptList(),
  sourceId: '',
  opened: null,
};

export function Investments() {
  const { t } = useTranslation('common');
  const { sub, params, navigate } = useRoute();
  const known = useKnownSub(useModel().allAccounts.map(a => a.id));
  if (sub === 'holding') return <HoldingPage holdingKey={params.key ?? ''} />;
  if (!known) return <NotFound to={t('pages.investments')} onGo={() => navigate('investments')} />;
  return <Portfolio />;
}

function Portfolio() {
  const phone = usePhone();
  const { t } = useTranslation('investments');
  const model = useModel();
  const { insights, insightsError } = useData();
  const { sub, navigate, params } = useRoute();
  const { format } = usePreferences();
  const accounts = model.investments;
  const selected = accounts.find(a => a.id === sub);
  // How the add dialog was asked for: the market search, or a fund by name (Sources' pension pot). Taken from the address
  // once per navigation, so closing it and pressing Add afterwards opens the ordinary search.
  const [adding, setAdding] = useState<'search' | 'fund' | null>(null);
  useEffect(() => {
    if (params.add) setAdding(params.add === 'fund' ? 'fund' : 'search');
  }, [params]); // a new navigation, even to the same address, asks again
  // In the page header it keeps its words on phones too (page-add); elsewhere a narrow screen shows the icon.
  const addButton = (primary = false, header = false) => (
    <Button
      variant={primary ? 'primary' : 'secondary'}
      className={header ? 'page-add' : undefined}
      title={t('add')}
      onClick={() => setAdding('search')}
    >
      <Plus size={15} /> <span className={header ? undefined : 'narrow-hide'}>{t('add')}</span>
    </Button>
  );
  // On a phone the main action shares the title's line, as on Cash flow.
  const phoneAdd = (
    <Button variant="primary" className="page-main" aria-label={t('add')} onClick={() => setAdding('search')}>
      <Plus size={15} />
      <span aria-hidden="true">{t('addShort')}</span>
    </Button>
  );
  // A different way in is a new form; the same one keeps what was typed.
  const addDialog = adding && <AddHolding key={adding} byName={adding === 'fund'} onClose={() => setAdding(null)} />;

  if (!accounts.length) {
    return (
      <>
        <div className="page-head">
          <div>
            <h1>{t('title')}</h1>
          </div>
        </div>
        <div className="card">
          <Empty
            icon={<PlugZap size={28} />}
            title={t('none')}
            actions={
              <>
                <Button variant="primary" onClick={() => navigate('sources')}>
                  {t('connect')} <ChevronRight size={14} />
                </Button>
                {addButton()}
              </>
            }
          >
            {t('noneHint')}
          </Empty>
        </div>
        {addDialog}
      </>
    );
  }

  const picker = (
    <Segmented
      label={t('source')}
      mobileSelect
      // Long names (or many) turn the row into a dropdown, so the page actions keep to one line.
      collapseAfter={accounts.reduce((n, a) => n + a.name.length, 0) > 50 ? 1 : 4}
      value={selected?.id ?? ''}
      onChange={id => navigate('investments', id)}
      options={[{ value: '', label: t('allSources') }, ...accounts.map(a => ({ value: a.id, label: a.name }))]}
    />
  );

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title-line">
            <h1>{selected ? selected.name : t('title')}</h1>
            {phone && <div className="page-title-actions">{phoneAdd}</div>}
          </div>
          <p>
            {selected
              ? [
                  selected.institution,
                  selected.source
                    ? selected.source.pricedAt
                      ? t('fromStatementsPriced', { date: shortDate(selected.source.pricedAt) })
                      : selected.source.atCost
                        ? t('fromStatementsAtCost')
                        : t('connected')
                    : t('manual'),
                  t('valued', { date: shortDate(selected.asOf) }),
                ].join(', ')
              : t('combined')}
          </p>
        </div>
        <div className="page-actions">
          {!phone && addButton(true, true)}
          {picker}
          <PageSlot />
        </div>
      </div>
      <PagePeriod />
      {selected ? (
        <SourceView key={selected.id} account={selected} />
      ) : (
        <Combined loading={(!insights && !insightsError) || model.ratesPending} format={format} />
      )}
      {addDialog}
    </>
  );
}

function Combined({ format, loading }: { format: ReturnType<typeof usePreferences>['format']; loading: boolean }) {
  const { estimateHistory, refreshFX } = usePreferences();
  const { t } = useTranslation('investments');
  const model = useModel();
  const wide = useWide();
  const { navigate } = useRoute();
  const { insightsLoading, insightsError, period } = useData();
  const { t: te } = useTranslation('explain');
  // Pressing the value opens what it is made of.
  const [explaining, setExplaining] = useState(false);
  const accounts = model.investments;
  const holdings = useMemo(() => combinedHoldings(accounts, model.insightsFor, model.value), [model]); // eslint-disable-line react-hooks/exhaustive-deps
  const portfolios = useMemo(() => combinedPortfolios(accounts, model.insightsFor, model.value), [model]); // eslint-disable-line react-hooks/exhaustive-deps
  const realized = combinedRealized(model.periodInvestments, model.insightsFor, model.value);
  // History keeps closed (archived) investment accounts up to the day they were archived.
  const series = netWorthSeries(
    { ...model.workspace, accounts: model.allAccounts.filter(a => a.kind === 'Investments' || a.kind === 'Crypto') },
    model.allAccounts.reduce(
      (acc, a) => {
        const i = model.insightsFor(a);
        if (i) acc[a.id] = i;
        return acc;
      },
      {} as Record<string, NonNullable<ReturnType<typeof model.insightsFor>>>,
    ),
    model.value,
    model.fx,
    2,
    false,
    { estimate: estimateHistory },
  );

  // Investment accounts that can't be shown in the reporting currency yet (its rate is missing): the total is unknown
  // until they can, never a figure that leaves them out.
  const unconverted = model.totals.unconverted.filter(a => inPortfolio(a) && Number(owned(a)) !== 0).length;
  const total = portfolioTotal(model.totals);
  // What the holdings shown add up to: shares of them are of this.
  const listed = (model.totals.byKind.Investments || 0) + (model.totals.byKind.Crypto || 0);
  const showChart = loading || series.length >= 2;
  // Only portfolios with a known worth have a slice.
  const valued = portfolios.filter(p => p.value !== null);
  const unvaluedNames = missingFromTotal(portfolios).map(p => portfolioLabel(p, accounts.length > 1));
  const showSplit = valued.length > 1;
  // The Allocation view's dial of asset classes.
  const classes = topWithOther(
    [
      ...holdings
        .filter(isValued)
        .reduce(
          (m, h) => m.set(h.assetClass, [...(m.get(h.assetClass) ?? []), h]),
          new Map<string, (Holding & { value: number })[]>(),
        ),
    ],
    ([, rows]) => rows.reduce((s, h) => s + h.value, 0),
    ([c]) => assetClassName(c),
    7,
    // A class's open return: gains over what was invested, unknown when any of its holdings has no known gain.
    ([, rows]) => ({
      pnl: rows.some(h => h.pnl === null) ? null : rows.reduce((s, h) => s + (h.pnl ?? 0), 0),
      invested: rows.some(h => h.invested === null) ? null : rows.reduce((s, h) => s + (h.invested ?? 0), 0),
    }),
  );
  // Cash held inside the accounts is part of the mix: what each account names as cash, never a remainder that may be
  // a position it couldn't value.
  const heldCash = accounts.reduce((sum, a) => {
    const insights = model.insightsFor(a);
    if (!insights?.holdings.length) return sum; // a hand-kept account is its own row already
    const places = currencies[insights.currency as keyof typeof currencies] ?? 2;
    const cash = insights.portfolios.reduce((s, p) => s + minor(p.cash || '0', places), 0n);
    return sum + (model.value(owned(a, toAmount(cash, places)), insights.currency) ?? 0);
  }, 0);
  const classValues = Object.fromEntries(
    holdings
      .filter(isValued)
      .reduce(
        (m, h) => m.set(h.assetClass, (m.get(h.assetClass) ?? 0) + h.value),
        new Map<string, number>(heldCash > 0.005 ? [['Cash', heldCash]] : []),
      ),
  );
  const positioned = holdings.filter(h => h.positions > 0);
  // Holdings without a known gain (no price, not reported) are counted, not treated as zero.
  const known = positioned.filter(h => h.pnl !== null);
  const openPnl = known.reduce((s, h) => s + (h.pnl ?? 0), 0);
  const openInvested = known.reduce((s, h) => s + (h.invested ?? 0), 0);
  const unknown = positioned.length - known.length;
  const change = model.change;
  const percent = change?.change != null && change.start ? (change.change / change.start) * 100 : null;

  const sections = [
    {
      id: 'holdings',
      title: t('sections.holdings'),
      node: (
        <HoldingsTable
          rows={holdings}
          total={total ?? 0}
          unconverted={unconverted}
          onRetryRates={() => void refreshFX()}
          format={format}
          multiSource={accounts.length > 1}
          onSource={id => navigate('investments', id)}
        />
      ),
    },
    {
      id: 'chart',
      title: t('sections.chart'),
      node: showChart && (
        <Card
          title={t('sections.chart')}
          subtitle={series.some(p => p.estimated) ? t('chartEstimated') : undefined}
          notes={[t('chartHint')]}
        >
          {loading ? (
            <LoadState kind="chart" label={t('sections.chart')} />
          ) : (
            <AreaChart
              points={series}
              format={n => format(n)}
              axisFormat={n => format(n, undefined, { compact: true })}
              label={t('chartLabel')}
              height={wide ? 320 : 220}
            />
          )}
        </Card>
      ),
    },
    { id: 'performance', title: t('sections.performance'), node: <Performance /> },
    { id: 'monthly', title: t('sections.monthly'), node: <MonthlyReturns /> },
    { id: 'daily', title: t('sections.daily'), node: <GainCalendar /> },
    {
      id: 'contributions',
      title: t('sections.contributions'),
      node: (
        <Contributions
          earned={earnedFromStart(
            model.periodInvestments,
            a => model.insightsFor(a)?.change,
            model.value,
            period.start,
          )}
        />
      ),
    },
    {
      id: 'change',
      title: t('sections.change'),
      node: (change || showSplit) && (
        <div className={change && showSplit ? 'grid-2' : 'stack'}>
          {change && (
            <Card title={t('sections.change')} notes={[t('changeHint'), t('change.covers')]}>
              <ChangeExplainer change={change} format={format} />
            </Card>
          )}
          {showSplit && (
            <PortfolioTable
              rows={portfolios}
              format={format}
              multiSource={accounts.length > 1}
              onSource={id => navigate('investments', id)}
            />
          )}
        </div>
      ),
    },
    {
      id: 'breakdown',
      title: t('sections.breakdown'),
      // By portfolio only: the asset-class split is the Allocation view's dial.
      node: showSplit && (
        <div className="stack">
          <Card title={t('byPortfolio')} subtitle={t('portfolioCount', { count: portfolios.length })}>
            {/* A portfolio whose worth isn't known has no slice: the "Not valued" one holds it, or the note names it. */}
            <Donut
              label={t('portfolioDonut')}
              slices={topWithOther(
                valued,
                p => p.value ?? 0,
                p => portfolioLabel(p, accounts.length > 1),
                6,
                p => ({ pnl: p.pnl, invested: p.invested }),
              )}
              format={n => format(n, undefined, { compact: true })}
              centerLabel={t('total')}
              vertical
            />
            {unvaluedNames.length > 0 && (
              <p className="form-hint" role="note" style={{ marginTop: 'var(--space-3)' }}>
                {t('portfolios.leftOut', { names: listText(unvaluedNames) })}
              </p>
            )}
          </Card>
        </div>
      ),
    },
    {
      id: 'allocation',
      title: t('sections.allocation'),
      node: positioned.length > 0 && (
        <AllocationView
          holdings={holdings}
          total={listed}
          bySource={accounts.map(a => ({ name: a.name, value: model.value(owned(a), a.currency) ?? 0 }))}
          byClass={classes.map(c => ({ name: c.label, value: c.value }))}
        />
      ),
    },
    {
      id: 'activity',
      title: t('sections.activity'),
      node: accounts.length > 0 && <InvestmentActivity accounts={accounts} />,
    },
    {
      id: 'targets',
      title: t('sections.targets'),
      // Shown also when holdings have no known value, so the card says the mix is unknown rather than vanishing.
      node: (positioned.length > 0 || unvaluedParts(accounts, model.insightsFor, model.value) > 0) && (
        <AllocationTargets values={classValues} />
      ),
    },
    { id: 'dividends', title: t('sections.dividends'), node: <Dividends holdings={holdings} /> },
    { id: 'fees', title: t('sections.fees'), node: <Fees /> },
    {
      id: 'journal',
      title: t('sections.journal'),
      node: (
        <div className="stack">
          <TradeJournal holdings={holdings} />
          <AfterSale />
        </div>
      ),
    },
    { id: 'risk', title: t('sections.risk'), node: <Risk /> },
    {
      id: 'research',
      title: t('sections.research'),
      node: (
        <div className="stack">
          <ClassificationBreakdown />
          <InvestmentResearch holdings={holdings} total={listed} />
        </div>
      ),
    },
  ];
  const presets = INVESTMENT_VIEWS.map(v => ({ ...v, label: t(`views.${v.id as keyof (typeof catalogue)['views']}`) }));
  const { visible, button, dialog, views, empty, preset } = usePageSections('investments', sections, presets);

  return (
    <div className="stack">
      {button}
      {explaining && <NetWorthExplain part="investments" onClose={() => setExplaining(false)} />}
      {/* The Holdings view is a working list: on a phone it starts there, without the summary every view repeats. */}
      <Steady id="investments-totals" className="steady-part">
        <div
          className={`stats investment-summary${preset === 'holdings' ? ' summary-for-holdings' : ''}`}
          aria-busy={loading || undefined}
        >
          <Stat
            className="stat-answer"
            label={t('stats.value')}
            icon={<Wallet size={14} />}
            explain={{ label: te('investments.open'), onOpen: () => setExplaining(true) }}
            value={total !== null ? format(total) : loading ? '…' : t('stats.unavailable')}
            hint={
              loading ? (
                <HeldText later={<Delta value={1} percent={1} format={n => format(n, undefined, { sign: true })} />} />
              ) : total === null ? (
                unconverted ? (
                  t('stats.noRates', { count: unconverted })
                ) : (
                  t('stats.noBalance', { count: model.totals.unknown.filter(inPortfolio).length })
                )
              ) : change?.change != null ? (
                <Delta value={change.change} percent={percent} format={n => format(n, undefined, { sign: true })} />
              ) : undefined
            }
            visual={
              series.length > 2 && (
                <Sparkline
                  values={series.map(p => p.value)}
                  fit
                  // Gain or loss when the change is known; neutral when it isn't (docs/design-guidelines.md#chart-colours).
                  color={`var(--${toneOf(change?.change) ?? 'data'})`}
                  label={t('chartLabel')}
                />
              )
            }
          />
          <Stat
            info={t('stats.openPnlInfo')}
            label={t('stats.openPnl')}
            icon={<TrendingUp size={14} />}
            value={loading ? '…' : known.length ? format(openPnl, undefined, { sign: true }) : '—'}
            tone={known.length && !loading ? toneOf(openPnl) : undefined}
            visual={
              !loading &&
              openInvested > 0 &&
              known.length > 0 && (
                <MiniRing performance percent={Math.abs((openPnl / openInvested) * 100)} tone={toneOf(openPnl)} />
              )
            }
            hint={
              loading ? (
                <HeldText later={t('stats.thisPeriod')} />
              ) : (
                [
                  openInvested
                    ? t('stats.onInvested', {
                        percent: formatNumber((openPnl / openInvested) * 100),
                        amount: format(openInvested, undefined, { compact: true }),
                      })
                    : null,
                  unknown ? t('stats.unknownGain', { count: unknown }) : null,
                ]
                  .filter(Boolean)
                  .join(', ') || undefined
              )
            }
          />
          <Stat
            info={t('stats.realizedInfo')}
            label={t('stats.realized')}
            icon={<CircleCheck size={14} />}
            value={loading ? '…' : change?.realized != null ? format(change.realized, undefined, { sign: true }) : '—'}
            // Nothing realized is not a gain: only an amount takes a colour.
            tone={loading ? undefined : toneOf(change?.realized)}
            // A failed read is not a missing broker: never tell someone to connect one they have.
            hint={
              loading ? (
                <HeldText later={closedHint(realized)} />
              ) : change ? (
                closedHint(realized)
              ) : insightsError ? (
                t('stats.notLoaded')
              ) : (
                t('stats.needsBroker')
              )
            }
          />
          <Stat
            info={t('stats.incomeInfo')}
            label={t('stats.income')}
            icon={<Coins size={14} />}
            value={loading ? '…' : change?.income != null ? format(change.income) : '—'}
            hint={t('stats.thisPeriod')}
          />
        </div>
      </Steady>

      <DataStatus accounts={accounts} />
      <Steady id="investments-health" className="steady-part">
        <SourceHealth accounts={accounts} />
      </Steady>
      {/* Holdings without a rate yet are neither missing nor all there is: the parts wait for the rates, unseen, while
          their own reads run. */}
      {(insightsLoading || model.ratesPending) && <LoadState label={t('sections.holdings')} rows={5} />}
      {insightsLoading || insightsError ? null : (
        <div className="stack" hidden={model.ratesPending}>
          {views}
          {empty}
          {/* The Portfolios table already splits by source: Allocation doesn't draw the same split again. */}
          <SourcesShown value={showSplit && visible.some(section => section.id === 'change')}>
            {visible.map(section =>
              section.node ? (
                <Steady key={section.id} id={`investments-${section.id}`} className="steady-part">
                  {section.node}
                </Steady>
              ) : null,
            )}
          </SourcesShown>
          {dialog}
        </div>
      )}
    </div>
  );
}

const INVESTMENT_VIEWS = [
  { id: 'essentials', simple: true, show: ['chart', 'holdings', 'change'] },
  { id: 'allocation', simple: true, show: ['allocation', 'targets'] },
  { id: 'returns', show: ['chart', 'performance', 'monthly', 'daily', 'contributions', 'change'] },
  { id: 'holdings', show: ['holdings', 'breakdown', 'targets', 'risk'] },
  { id: 'research', show: ['research', 'holdings'] },
  { id: 'activity', show: ['activity', 'journal'] },
  { id: 'income', show: ['dividends', 'fees', 'change'] },
  {
    id: 'all',
    show: [
      'chart',
      'holdings',
      'performance',
      'monthly',
      'daily',
      'contributions',
      'change',
      'allocation',
      // No 'breakdown': its By portfolio ring splits the same accounts as the Portfolios table under 'change'.
      'targets',
      'dividends',
      'fees',
      'journal',
      'risk',
      'research',
    ],
  },
];

function PortfolioTable({
  rows,
  format,
  multiSource,
  onSource,
}: {
  rows: ReturnType<typeof combinedPortfolios>;
  format: ReturnType<typeof usePreferences>['format'];
  multiSource: boolean;
  onSource: (id: string) => void;
}) {
  const { t } = useTranslation('investments');
  const model = useModel();
  const max = Math.max(1, ...rows.map(r => r.value ?? 0));
  const [sort, setSort] = useState<Sort<'name' | 'value' | 'pnl'>>({ key: 'value', dir: 'desc' });
  const sorted = sortedBy(rows, sort.key, sort.dir) as typeof rows;
  return (
    <Card title={t('portfolios.title')} bodyClass="">
      <div className="table-wrap fits-card">
        <table className="portfolios-table">
          <thead>
            <tr>
              <SortHeader label={t('portfolios.portfolio')} column="name" sort={sort} onSort={setSort} />
              <SortHeader label={t('columns.value')} column="value" sort={sort} onSort={setSort} align="right" />
              <SortHeader label={t('columns.pnl')} column="pnl" sort={sort} onSort={setSort} align="right" />
              <th className="right hide-sm">{t('portfolios.realized')}</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map(r => {
              const pct = pnlPercent(r.pnl, r.invested);
              // "Direct" can exist at every broker. Never reuse another account's closed gains.
              const insights = model.insightsFor(r.source);
              const closed = insights?.realizedByPortfolio.find(group => `${r.source.id}:${group.name}` === r.key);
              // Your share, like the rest of the row. A portfolio with only unknown gains has no figure to show.
              const closedPnl =
                closed?.trades && insights ? model.value(owned(r.source, closed.pnl), insights.currency) : null;
              return (
                <tr key={r.key}>
                  <td>
                    <div className="with-avatar">
                      {/* Cash and what you hold directly go by where they are held, so every row has its mark. */}
                      {r.copied ? (
                        <CopiedAvatar name={r.name} avatar={r.avatar} />
                      ) : (
                        <AccountAvatar account={r.source} />
                      )}
                      <div>
                        <span className="primary-text">
                          {r.rest === 'cash' && multiSource
                            ? `${portfolioName(r)}, ${r.source.name}`
                            : portfolioName(r)}
                        </span>
                        <span className="secondary-text">
                          {r.positions
                            ? t('positions', { count: r.positions })
                            : r.rest === 'cash'
                              ? t('portfolios.notInvested')
                              : r.rest === 'not-valued'
                                ? t('portfolios.notValued')
                                : t('accountValue')}
                          {multiSource && (
                            <>
                              {', '}
                              <button
                                className="text-button"
                                style={{ padding: 0, fontSize: 'var(--text-sm)', textAlign: 'start' }}
                                onClick={() => onSource(r.source.id)}
                              >
                                {r.source.name}
                              </button>
                            </>
                          )}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td className="right">
                    <div>{r.value === null ? '—' : format(r.value)}</div>
                    <Bar value={r.value ?? 0} max={max} />
                  </td>
                  <td className={`right ${toneOf(r.pnl) ?? 'muted'}`}>
                    {r.positions && r.pnl !== null ? (
                      <>
                        {format(r.pnl, undefined, { sign: true })}
                        <div className="secondary-text" style={{ textAlign: 'right' }}>
                          {pct === null ? '' : signedPercent(pct)}
                        </div>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className={`right hide-sm ${toneOf(closedPnl) ?? 'muted'}`}>
                    {closedPnl !== null ? format(closedPnl, undefined, { sign: true }) : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function HoldingsTable({
  rows,
  total,
  unconverted = 0,
  onRetryRates,
  format,
  multiSource,
  onSource,
}: {
  rows: Holding[];
  total: number;
  /** Investment accounts left out until their exchange rate loads. */
  unconverted?: number;
  onRetryRates?: () => void;
  format: ReturnType<typeof usePreferences>['format'];
  multiSource: boolean;
  onSource: (id: string) => void;
}) {
  const { t } = useTranslation('investments');
  const { detail, hidden, holdingsColumns, setHoldingsColumns, units } = usePreferences();
  const { navigate } = useRoute();
  const { data: classifications } = useClassifications();
  // Columns: which optional columns show, saved per browser; Simple keeps the defaults with no menu.
  const COLUMNS: { id: string; label: string }[] = [
    { id: 'source', label: multiSource ? t('columns.source') : t('columns.portfolios') },
    { id: 'quantity', label: t('columns.quantity') },
    { id: 'invested', label: t('columns.invested') },
    { id: 'pnl', label: t('columns.pnl') },
    { id: 'return', label: t('columns.return') },
    { id: 'share', label: t('columns.share') },
  ];
  const shows = (id: string) => !holdingsColumns.includes(id);
  // Under the value in a folded row. Simple has no menu to bring one back, so it always shows both.
  const folds = (id: 'pnl' | 'return') => detail === 'simple' || shows(id);
  // The menu offers only what this width can show, and follows it while open: a folded table keeps P/L and Return
  // under the value, and a narrow window has no source column (pages/investments.css).
  const wrap = useRef<HTMLDivElement>(null);
  const [choosing, setChoosing] = useState(false);
  const [room, setRoom] = useState({ folded: false, narrow: false });
  useLayoutEffect(() => {
    if (!wrap.current) return;
    const table = wrap.current;
    const phone = window.matchMedia(PHONE);
    const measure = () => setRoom({ folded: table.clientWidth <= 960, narrow: phone.matches });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(table);
    phone.addEventListener('change', measure);
    return () => {
      watch.disconnect();
      phone.removeEventListener('change', measure);
    };
  }, [choosing]);
  // Folded, the choices add short lines under a row's value rather than columns: the menu says so.
  const menuName = room.folded ? t('columns.rowDetails') : t('columns.button');
  const offered = COLUMNS.filter(({ id }) =>
    id === 'source' ? !room.narrow : !room.folded || id === 'pnl' || id === 'return',
  );
  // A choice that goes while it has the focus hands it to the first that stays, so the keyboard stays in the menu.
  const menu = useRef<HTMLDivElement>(null);
  const focusedChoice = useRef<string | null>(null);
  const offeredIds = offered.map(column => column.id).join();
  useLayoutEffect(() => {
    const gone = focusedChoice.current !== null && !offeredIds.split(',').includes(focusedChoice.current);
    if (!choosing || !gone || menu.current?.contains(document.activeElement)) return;
    focusedChoice.current = null;
    menu.current?.querySelector<HTMLInputElement>('input')?.focus();
  }, [offeredIds, choosing]);
  const [positions, setPositions] = useState<'open' | 'closed'>(listState.positions);
  const [closedTotals, setClosedTotals] = useState<Record<string, number | null>>({});
  const [assigning, setAssigning] = useState(false);
  const [editingClassifications, setEditingClassifications] = useState(false);
  const [query, setQuery] = useState(listState.query);
  const [assetClass, setAssetClass] = useState(listState.assetClass);
  const [sort, setSort] = useState<HoldingSort>(listState.sort);
  const model = useModel();
  const [page, setPage] = useState(listState.page);
  const [pageSize, setPageSize] = useState(listState.pageSize);
  const [sourceId, setSourceId] = useState(listState.sourceId);
  useEffect(() => {
    Object.assign(listState, { positions, query, assetClass, sort, page, pageSize, sourceId });
    writeDraft('holdings-list', { sort, pageSize });
  }, [positions, query, assetClass, sort, page, pageSize, sourceId]);
  const sources = [...new Map(rows.flatMap(h => h.sources).map(a => [a.id, a])).values()];
  // How many closed positions the sources shown hold, once every one has answered.
  const closedShown = sources.filter(account => !sourceId || account.id === sourceId);
  const closedCount = closedShown.every(account => typeof closedTotals[account.id] === 'number')
    ? closedShown.reduce((sum, account) => sum + (closedTotals[account.id] ?? 0), 0)
    : null;
  const scoped = sourceId
    ? combinedHoldings(
        sources.filter(a => a.id === sourceId),
        model.insightsFor,
        model.value,
      )
    : rows;
  const present = [...new Set(scoped.map(h => h.assetClass))];
  const filtered = scoped.filter(
    h =>
      (!assetClass || h.assetClass === assetClass) &&
      `${h.symbol || ''} ${h.name} ${h.isin || ''} ${h.sources.map(a => a.name).join(' ')} ${h.portfolios.join(' ')} ${h.facts?.sector || ''} ${h.facts?.country || ''}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const metric = (h: Holding) =>
    sort.key === 'name'
      ? 0
      : sort.key === 'value'
        ? h.value
        : sort.key === 'pnl'
          ? h.pnl
          : pnlPercent(h.pnl, h.invested);
  // Unknown figures come last whichever way the column is sorted.
  const sorted = [...filtered].sort((a, b) => {
    if (sort.key === 'name') {
      const order = (a.symbol || a.name).localeCompare(b.symbol || b.name);
      return sort.dir === 'asc' ? order : -order;
    }
    const [x, y] = [metric(a), metric(b)];
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return sort.dir === 'asc' ? x - y : y - x;
  });
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const currentPage = Math.min(page, pages - 1);
  const shown = sorted.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  // Back from a holding: the row it was opened from has the focus again (the browser has put the scroll back).
  useEffect(() => {
    // Its facts may have been corrected there, which gives it another key.
    const key = listState.opened && (holdingAt(sorted, listState.opened)?.key ?? listState.opened);
    if (!key) return;
    const row = document.querySelector<HTMLElement>(`button.holding-name[data-holding="${CSS.escape(key)}"]`);
    if (!row) return;
    listState.opened = null;
    row.focus({ preventScroll: true });
  });
  const changeSort = (next: HoldingSort) => {
    setSort(next);
    setPage(0);
  };
  const pager = (label: string) => ({
    label,
    previousLabel: t('previousPage'),
    nextLabel: t('nextPage'),
    page: currentPage,
    pages,
    pageSize,
    total: filtered.length,
    onPage: setPage,
  });

  return (
    <section className="card surface-working">
      {assigning && <ClassificationAssignments holdings={filtered} onClose={() => setAssigning(false)} />}
      {editingClassifications && <ClassificationEditor onClose={() => setEditingClassifications(false)} />}
      <TableTools
        actions={
          // Holding groups and the Columns menu are Advanced tools; Simple keeps the table's own controls.
          detail === 'advanced' && (
            <>
              {positions === 'open' && (
                <Popover.Root open={choosing} onOpenChange={setChoosing}>
                  <Popover.Trigger
                    className={buttonVariants({ variant: 'secondary' })}
                    data-variant="secondary"
                    aria-label={menuName}
                    title={room.folded ? menuName : t('columns.choose')}
                  >
                    <Columns3 size={15} />
                    <span className="narrow-hide">{menuName}</span>
                  </Popover.Trigger>
                  <Popover.Portal>
                    <Popover.Content
                      ref={menu}
                      className="category-pop"
                      side="bottom"
                      align="end"
                      sideOffset={6}
                      collisionPadding={12}
                    >
                      <strong>{menuName}</strong>
                      {offered.map(column => (
                        <label key={column.id} className="check">
                          <input
                            type="checkbox"
                            checked={shows(column.id)}
                            onFocus={() => (focusedChoice.current = column.id)}
                            onChange={e =>
                              setHoldingsColumns(
                                e.target.checked
                                  ? holdingsColumns.filter(id => id !== column.id)
                                  : [...holdingsColumns, column.id],
                              )
                            }
                          />
                          <span>{column.label}</span>
                        </label>
                      ))}
                    </Popover.Content>
                  </Popover.Portal>
                </Popover.Root>
              )}
              {classifications && (
                <>
                  <Button variant="secondary" onClick={() => setEditingClassifications(true)}>
                    {t('manageClassifications')}
                  </Button>
                  {!!classifications.classifications.length && (
                    <Button variant="secondary" disabled={!filtered.length} onClick={() => setAssigning(true)}>
                      {t('assignGroups')}
                    </Button>
                  )}
                </>
              )}
            </>
          )
        }
        title={
          <div>
            <h2>{t('sections.holdings')}</h2>
            <small>
              {positions === 'closed'
                ? closedCount === null
                  ? t('closedPerSource')
                  : t('closedCount', { count: closedCount })
                : query || assetClass || sourceId
                  ? t('filtered', { shown: filtered.length, all: t('holdingsCount', { count: rows.length }) })
                  : t('acrossSources', { all: t('holdingsCount', { count: rows.length }) })}
              {unconverted > 0 && <> {t('notShown', { count: unconverted })}</>}
            </small>
          </div>
        }
        search={{
          label: t('search'),
          placeholder: t('searchPlaceholder'),
          value: query,
          onChange: value => {
            setQuery(value);
            setPage(0);
          },
        }}
        filters={
          <>
            <Segmented<'open' | 'closed'>
              label={t('positionsFilter')}
              value={positions}
              onChange={setPositions}
              options={[
                { value: 'open', label: t('open') },
                { value: 'closed', label: t('closed') },
              ]}
            />
            {present.length > 1 && positions === 'open' && (
              <Segmented
                label={t('assetClass')}
                value={assetClass}
                collapseAfter={5}
                onChange={v => {
                  setAssetClass(v);
                  setPage(0);
                }}
                options={[
                  // Said in full: folded into a chooser on a phone, a bare "All" wouldn't say what it filters.
                  { value: '', label: t('everyClass'), count: scoped.length },
                  ...present.map(c => ({
                    value: c,
                    label: assetClassName(c),
                    count: scoped.filter(h => h.assetClass === c).length,
                  })),
                ]}
              />
            )}
            {multiSource && (
              <SelectField
                label={t('holdingsSource')}
                value={sourceId || 'all'}
                onChange={id => {
                  setSourceId(id === 'all' ? '' : id);
                  setAssetClass('');
                  setPage(0);
                }}
                options={[
                  { value: 'all', label: t('everySource') },
                  ...sources.map(a => ({ value: a.id, label: a.name })),
                ]}
              />
            )}
          </>
        }
        filtersActive={positions !== 'open' || !!assetClass || !!sourceId}
        pageSize={{
          label: t('perPage'),
          value: pageSize,
          options: [...PAGE_SIZES],
          onChange: size => {
            setPageSize(size);
            setPage(0);
          },
        }}
        // Closed positions are paged by each source, beside its name.
        pager={positions === 'closed' ? null : pager(t('pages'))}
      />
      {positions === 'closed' ? (
        // Closed positions are server-paged per source: one card per source that has any.
        <div className="stack closed-positions">
          {sources
            .filter(account => !sourceId || account.id === sourceId)
            .map(account => (
              <TradesTable
                key={account.id}
                account={account}
                title={account.name}
                compact
                shared={{ query, pageSize }}
                onTotal={total =>
                  setClosedTotals(prev => (prev[account.id] === total ? prev : { ...prev, [account.id]: total }))
                }
              />
            ))}
          {sources
            .filter(account => !sourceId || account.id === sourceId)
            .every(account => closedTotals[account.id] === 0) && (
            <Empty title={t(query ? 'noMatch' : 'noClosed')}>{query ? undefined : t('noClosedHint')}</Empty>
          )}
        </div>
      ) : (
        <div className="table-wrap holdings-scroll" ref={wrap}>
          <table className="holdings-table">
            <thead>
              <tr>
                <SortHeader label={t('columns.holding')} column="name" sort={sort} onSort={changeSort} />
                {shows('source') && (
                  <th className="hide-sm keep-md">{multiSource ? t('columns.source') : t('columns.portfolios')}</th>
                )}
                {shows('quantity') && <th className="right hide-sm">{t('columns.quantity')}</th>}
                {shows('invested') && <th className="right hide-sm">{t('columns.invested')}</th>}
                <SortHeader label={t('columns.value')} column="value" sort={sort} onSort={changeSort} align="right" />
                {shows('pnl') && (
                  <SortHeader
                    label={t('columns.pnl')}
                    column="pnl"
                    sort={sort}
                    onSort={changeSort}
                    align="right"
                    className="folds-sm"
                  />
                )}
                {shows('return') && (
                  <SortHeader
                    label={t('columns.return')}
                    column="pct"
                    sort={sort}
                    onSort={changeSort}
                    align="right"
                    className="folds-sm"
                  />
                )}
                {shows('share') && (
                  <th className="right hide-sm" title={t('columns.shareHint')}>
                    {t('columns.share')}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {shown.map(h => {
                const pct = pnlPercent(h.pnl, h.invested);
                const share = h.value !== null && total > 0 ? (h.value / total) * 100 : null;
                // A share of the whole gives its size away, so hidden amounts hide it and its bar.
                const width = share === null || hidden ? null : drawnShare(share);
                return (
                  <tr key={h.key}>
                    <td>
                      <div className="with-avatar">
                        <HoldingAvatar
                          symbol={h.symbol}
                          name={h.name}
                          crypto={h.assetClass === 'Crypto'}
                          isin={h.isin}
                          exchange={h.exchange}
                        />
                        <div>
                          <button
                            className="holding-name"
                            data-holding={h.key}
                            onClick={() => {
                              listState.opened = h.key;
                              navigate('investments', 'holding', { key: h.key });
                            }}
                            // Starts with the visible symbol, so voice control can match what it sees.
                            aria-label={h.symbol && h.symbol !== h.name ? `${h.symbol}, ${h.name}` : h.name}
                          >
                            {h.symbol || h.name}
                          </button>
                          {/* The name gives way first; the class and how it's held stay whole on the same line. */}
                          <span className="secondary-text holding-line">
                            <span className="holding-line-name">
                              {h.symbol && h.symbol !== h.name
                                ? h.name
                                : h.positions
                                  ? t('positions', { count: h.positions })
                                  : t('accountValue')}
                            </span>
                            {present.length > 1 && <span className="class-tag">{assetClassName(h.assetClass)}</span>}
                            {h.strategies.includes('copied') && (
                              <span className="strategy-tag">
                                {h.strategies.includes('direct') ? t('directCopied') : t('copied')}
                              </span>
                            )}
                          </span>
                          {multiSource && (
                            <span className="show-sm-block holding-sources">
                              {h.sources.map(source => (
                                <button key={source.id} className="text-button" onClick={() => onSource(source.id)}>
                                  {source.name}
                                </button>
                              ))}
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                    {shows('source') && (
                      <td className="hide-sm keep-md">
                        {multiSource ? (
                          h.sources.map(s => (
                            <button
                              key={s.id}
                              className="chip"
                              style={{ border: 0, marginInlineEnd: 4 }}
                              onClick={() => onSource(s.id)}
                            >
                              {s.name}
                            </button>
                          ))
                        ) : (
                          <span className="secondary-text" title={h.portfolios.join(', ')}>
                            {h.portfolios.length === 1
                              ? h.portfolios[0]
                              : h.portfolios.length
                                ? t('portfolioCount', { count: h.portfolios.length })
                                : '—'}
                          </span>
                        )}
                      </td>
                    )}
                    {shows('quantity') && (
                      <td className="right hide-sm num">{h.quantity == null ? '—' : units(h.quantity, 12)}</td>
                    )}
                    {shows('invested') && <td className="right hide-sm">{h.invested ? format(h.invested) : '—'}</td>}
                    <td className="right">
                      <strong>{h.value === null ? '—' : format(h.value)}</strong>
                      {/* A value that is the buy's, with no price since: said under it, in place of an unknown gain. */}
                      {h.atCost && h.value !== null && (
                        <small className="muted holding-at-cost">
                          {h.costOnly ? t('atWhatWasPaid') : t('includesWhatWasPaid')}
                        </small>
                      )}
                      {(folds('pnl') || folds('return')) && !(h.atCost && h.value !== null) && (
                        <span className={`show-sm-block holding-gain ${(h.positions && toneOf(h.pnl)) || 'muted'}`}>
                          {h.pnl === null || !h.positions ? (
                            t('gainUnknown')
                          ) : (
                            <>
                              {folds('pnl') && (
                                <span>
                                  <span className="sr-only">{t('columns.pnl')} </span>
                                  {format(h.pnl, undefined, { sign: true })}
                                </span>
                              )}
                              {folds('return') && (
                                <span>
                                  <span className="sr-only">{t('columns.return')} </span>
                                  {pct === null ? '—' : signedPercent(pct)}
                                </span>
                              )}
                            </>
                          )}
                        </span>
                      )}
                    </td>
                    {shows('pnl') && (
                      <td className={`right folds-sm ${(h.positions && toneOf(h.pnl)) || 'muted'}`}>
                        {h.pnl === null || !h.positions ? '—' : format(h.pnl, undefined, { sign: true })}
                      </td>
                    )}
                    {shows('return') && (
                      <td className={`right folds-sm ${(h.positions && toneOf(pct)) || 'muted'}`}>
                        {pct === null || !h.positions ? '—' : <ChangeChip percent={pct} />}
                      </td>
                    )}
                    {shows('share') && (
                      <td className="right hide-sm">
                        <span className="share">
                          {/* Read against the whole track, so in proportion: no least width. */}
                          {width !== null && (
                            <span className="bar">
                              <i style={{ width: `${width}%` }} />
                            </span>
                          )}
                          <small>{share === null ? '—' : hidden ? '••••' : formatPercent(share)}</small>
                        </span>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {unconverted > 0 && !rows.some(isValued) ? (
            // Nothing has a value because no rate has loaded, not because a search hides it: the rows stay listed.
            <Empty
              title={t('noRatesTitle')}
              actions={
                <Button variant="secondary" onClick={onRetryRates}>
                  {t('tryAgain')}
                </Button>
              }
            >
              {t('noRatesHint', { count: unconverted })}
            </Empty>
          ) : (
            !filtered.length && (
              <Empty
                title={t('noMatch')}
                actions={
                  <Button
                    variant="secondary"

                    onClick={() => {
                      setQuery('');
                      setAssetClass('');
                      setSourceId('');
                      setPage(0);
                    }}
                  >
                    {t('clearFilters')}
                  </Button>
                }
              >
                {t('noMatchHint')}
              </Empty>
            )
          )}
        </div>
      )}
      {pages > 1 && positions === 'open' && (
        <div className="table-foot">
          <TablePager {...pager(t('pagesBottom'))} />
        </div>
      )}
    </section>
  );
}
