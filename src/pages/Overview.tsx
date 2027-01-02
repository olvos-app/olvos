// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Overview: net worth, its history and the customisable widget dashboard.
import '../i18n/text/explain';
import '../i18n/text/overview';

import * as Menu from '@radix-ui/react-dropdown-menu';
import {
  ChartNoAxesColumn,
  ChevronRight,
  History,
  Home,
  Landmark,
  SlidersHorizontal,
  StickyNote,
  Wallet,
} from 'lucide-react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { BRIDGE_PARTS, bridgePart } from '../../shared/accounts/networthbridge.mjs';
import { DAY, formatPeriod } from '../../shared/core/period.mjs';
import { usePreferences } from '../app/preferences';
import { useRoute } from '../app/router';
import { useModel, useNetWorthHistory } from '../app/useModel';
import { useWide } from '../app/useWide';
import { AreaChart } from '../components/charts/charts';
import { EstimateSources } from '../components/investments/EstimateSources';
import { ChangesCard } from '../components/overview/ChangesCard';
import { DataStatus } from '../components/overview/DataStatus';
import { NetWorthExplain } from '../components/overview/Explain';
import { TimelineNotes, useTimelineNotes } from '../components/overview/TimelineNotes';
import { Held } from '../components/ui/Held';
import { LoadState } from '../components/ui/LoadState';
import { PagePeriod } from '../components/ui/PeriodPicker';
import { Button } from '../components/ui/primitives/button';
import { Delta, InfoTip, ReadFailed, Segmented } from '../components/ui/ui';
import { shortDate } from '../lib/model';
import { reducedMotion } from '../lib/motion';
import { chartedChange } from '../lib/netWorthWhy';
import { MASK, tickLabels } from '../lib/numbers.mjs';
import { Dashboard } from './overview/Dashboard';
import { FirstLook, useFirstLook } from './overview/FirstLook';
import { KeptLine } from './overview/FlowTiles';
import { GettingStarted, Welcome } from './overview/GettingStarted';
import { VIEW_SLOT } from './overview/layout.mjs';
import { NetWorthWhy } from './overview/NetWorthWhy';
import { useNextStep } from './overview/NextStep';

export function Overview() {
  const model = useModel();
  const { t } = useTranslation('overview');
  const wide = useWide();
  const { t: tc } = useTranslation('common');
  const { format, detail, heroRange, setHeroRange, hidden, currency, estimateHistory, setEstimateHistory } =
    usePreferences();
  // Until the day's rates arrive, an account in another currency has no value yet: the total waits for them rather
  // than showing a smaller sum and rolling up to the right one.
  const { ratesPending } = model;
  // The chart has its own range (3 months unless chosen otherwise), separate from the reporting period.
  const history = useNetWorthHistory(heroRange);
  // A line that waits for the rates is on its way too, not a line there is no history for.
  const reading = history.loading || (ratesPending && history.series.length < 2);
  const charted = reading || history.series.length >= 2;
  // Short enough on a phone that the first row of parts stays above the tab bar.
  const chartHeight = wide ? 240 : 160;
  const timeline = useTimelineNotes();
  // With a chart, Notes is in its View menu; without one, its own button stays beside the range.
  const [notesOpen, setNotesOpen] = useState(false);
  const [whyOpen, setWhyOpen] = useState(false);
  const [partsOpen, setPartsOpen] = useState(false);
  const { t: te } = useTranslation('explain');
  const simple = detail === 'simple';
  const { navigate } = useRoute();
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    const open = () => setEditing(true);
    if (simple) return;
    window.addEventListener('olvos:customize', open);
    return () => window.removeEventListener('olvos:customize', open);
  }, [simple]);
  const { totals } = model;
  const cash = totals.byKind.Cash || 0;
  const invested = (totals.byKind.Investments || 0) + (totals.byKind.Crypto || 0);
  // Rounded to cents: subtraction can leave fractions.
  const other = Math.round((totals.assets - cash - invested) * 100) / 100;
  // Match the change badge to the chart endpoints; today’s saved total may have a newer date.
  const first = history.series[0]?.value;
  const last = history.series.at(-1);
  // Rounded as Why net worth changed rounds it, so the badge and the bridge show the same figure.
  const netChange = history.series.length >= 2 && last ? chartedChange(first, last.value, currency) : null;
  const percent = netChange !== null && first ? (netChange / Math.abs(first)) * 100 : null;
  const { stage, go } = useFirstLook();
  const { step, notice } = useNextStep(
    model.workspace.accounts,
    stage !== 'done' && (
      <FirstLook
        stage={stage}
        go={go}
        change={netChange === null ? null : { amount: netChange, since: history.series[0].date }}
        onWhy={() => setWhyOpen(true)}
      />
    ),
  );
  // The days the chart dashes: estimated from statements and saved prices rather than recorded.
  const estimated = history.series.filter(p => p.estimated);
  const estimatedDays = estimated.length
    ? estimated.length === 1 || estimated[0].date === estimated.at(-1)!.date
      ? shortDate(estimated[0].date)
      : `${shortDate(estimated[0].date)} – ${shortDate(estimated.at(-1)!.date)}`
    : null;
  // Without estimates, days an account has no record for aren't drawn: when that cuts the start of the range, the
  // chart says from when it knows every account, and the ways to see more (an estimate, or an earlier value).
  const gapUntil =
    !estimateHistory &&
    !history.loading &&
    !history.behind &&
    history.from &&
    history.series[0] &&
    // More than a week in: a line drawn from its first weekly point isn't a gap.
    Date.parse(history.series[0].date) - Date.parse(history.from) > 7 * DAY
      ? history.series[0].date
      : null;
  // Each part's value now and how much it moved over the chart's range; parts with nothing in them are left out.
  const values = { cash, investments: invested, other, debts: -totals.debts };
  const pages = {
    cash: 'cash-flow',
    investments: 'investments',
    other: 'assets',
    debts: 'assets',
  }; // convention: allow text (page routes)
  const moves = BRIDGE_PARTS.map(key => ({
    key,
    value: values[key],
    change: Math.round((history.parts?.[key] ?? 0) * 100) / 100,
    page: pages[key],
  }))
    .filter(m => m.value !== 0 || m.change !== 0)
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
  // The parts there will be a row for, known from the accounts before the rates say what they are worth.
  const held = BRIDGE_PARTS.filter(key => model.workspace.accounts.some(a => bridgePart(a.kind) === key));
  const owned = moves.filter(m => m.key !== 'debts' && m.value > 0).sort((a, b) => b.value - a.value);
  if (!model.allAccounts.length) return <Welcome />;

  return (
    <>
      <div className="page-head overview-head">
        <div>
          <h1>{t('page.title')}</h1>
          <p>{t('page.intro')}</p>
        </div>
        <div className="page-actions">
          <span id={VIEW_SLOT} className="page-slot" />
          {!editing && !simple && (
            <Button variant="secondary" title={t('page.customizeTitle')} onClick={() => setEditing(true)}>
              <SlidersHorizontal size={15} />
              <span className="narrow-hide">{t('page.customize')}</span>
            </Button>
          )}
        </div>
      </div>
      <PagePeriod />

      {/* The figure and its line, then what needs attention (only when something does), then the parts: the reading
          order is the order shown. */}
      <section className="hero" aria-label={t('page.netWorth')}>
        {/* The answer on its filled panel, what was kept on its foot, then the one thing to do next; the chart has a card of
            its own. */}
        <div className="hero-top">
          <div className="hero-summary" style={chars(format(totals.netWorth))}>
            <div className="hero-label">
              {t('page.netWorth')}{' '}
              <InfoTip label={t('page.netWorth')}>
                {t('page.netWorthInfo', {
                  range:
                    netChange !== null && last
                      ? `${shortDate(history.series[0].date)} – ${shortDate(last.date)}`
                      : formatPeriod({ start: history.from, end: history.to }, tc('period.modes.all')),
                })}
                {estimatedDays ? ` ${t('page.estimatedDays', { days: estimatedDays })}` : ''}
              </InfoTip>
            </div>
            {/* Pressing the figure opens what it is made of: each account, how its value is known, what is left out. */}
            <button
              type="button"
              className="figure-explain hero-figure"
              aria-haspopup="dialog"
              onClick={() => setPartsOpen(true)}
            >
              {ratesPending ? (
                <div className="hero-value hero-value-pending" aria-busy="true">
                  <span className="sr-only">{tc('shell.loading')}</span>
                </div>
              ) : (
                <BigNumber value={totals.netWorth} format={n => format(n)} />
              )}
              <span className="sr-only">, {te('netWorth.open')}</span>
            </button>
            <p className="hero-meta">
              {netChange !== null && (
                // Opens why it changed: the same two days, by part and by cause.
                <button
                  type="button"
                  className="hero-why"
                  aria-label={t('why.open', { change: format(netChange, undefined, { sign: true }) })}
                  aria-haspopup="dialog"
                  onClick={() => setWhyOpen(true)}
                >
                  <Delta
                    value={netChange}
                    percent={percent}
                    amount
                    format={n => format(n, undefined, { sign: true })}
                  />
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
              )}
              {netChange !== null && (
                <span className="hero-since">{t('page.since', { date: shortDate(history.series[0].date) })}</span>
              )}
              {/* The start day and freshness wrap together, so no line starts or ends on a dot. */}
              {reading && netChange === null ? (
                // A placeholder the size of the coming line, not a sentence saying there is no history.
                <>
                  <span className="loading-line hero-change-loading" aria-hidden="true" />
                  {/* The start day where the real one goes, beside the change, so the lines wrap where they will. */}
                  <span className="hero-since">
                    <span className="loading-line hero-since-loading" aria-hidden="true" />
                  </span>
                  <span className="hero-meta-status">
                    <DataStatus
                      accounts={model.workspace.accounts}
                      chartLoading={charted}
                      onOpen={() => setPartsOpen(true)}
                    />
                  </span>
                </>
              ) : netChange !== null ? (
                <span className="hero-meta-status">
                  {/* Said beside the change, not only in its info: part of what it compares is an estimate. */}
                  {estimatedDays && (
                    <EstimateSources
                      sources={history.estimates}
                      accounts={model.workspace.accounts}
                      insights={history.insights?.accounts ?? {}}
                      allDays={history.series.every(p => p.estimated)}
                    />
                  )}
                  <DataStatus
                    accounts={model.workspace.accounts}
                    chartLoading={charted}
                    onOpen={() => setPartsOpen(true)}
                  />
                </span>
              ) : (
                <>
                  <span>{t('page.noChangeYet')}</span>
                  <DataStatus
                    accounts={model.workspace.accounts}
                    chartLoading={charted}
                    onOpen={() => setPartsOpen(true)}
                  />
                </>
              )}
            </p>
            <KeptLine />
          </div>
          {step}
        </div>
        {/* The line over time, and beside it where the money sits: each part, its share and how it moved. */}
        <div className="hero-mid">
          <div className="card hero-card">
            <h2 className="hero-chart-title">{t('page.overTime')}</h2>
            <div className="hero-graph">
              <div className="hero-range">
                <Segmented<string>
                  label={t('page.chartRange')}
                  quiet
                  shortcuts={['30days', '3months', '12months']}
                  value={RANGES.some(m => m === heroRange) ? heroRange : ''}
                  onChange={setHeroRange}
                  options={RANGES.map(value => ({ value, label: t(`page.ranges.${value}`) }))}
                />
                <TimelineNotes {...timeline} {...(charted ? { open: notesOpen, onOpenChange: setNotesOpen } : {})} />
              </div>
              {reading ? (
                // Reserves the chart's room so nothing below shifts when it arrives.
                <div
                  className="hero-chart hero-chart-loading"
                  style={{ '--chart-height': `${chartHeight}px` } as CSSProperties}
                >
                  <LoadState kind="chart" label={t('page.history')} />
                </div>
              ) : history.failed ? (
                <div
                  className="hero-chart hero-chart-loading"
                  style={{ '--chart-height': `${chartHeight}px` } as CSSProperties}
                >
                  <ReadFailed what={t('page.historyWhat')} onRetry={history.retry} />
                </div>
              ) : history.series.length >= 2 ? (
                <div className="hero-chart" aria-busy={history.behind}>
                  {history.behind && (
                    <span className="sr-only" role="status">
                      {tc('shell.loadingNamed', { label: t('page.history') })}
                    </span>
                  )}
                  <AreaChart
                    points={history.series}
                    format={n => format(n)}
                    // Hidden amounts show one fixed mark per tick, nothing of their size.
                    axisLabels={ticks =>
                      hidden ? ticks.map(() => MASK) : tickLabels(ticks, (n, options) => format(n, undefined, options))
                    }
                    label={t('page.chart')}
                    height={chartHeight}
                    notes={timeline.notes ?? undefined}
                    notesLabel={t('notes.legend')}
                    viewItems={
                      <>
                        <Menu.Item className="menu-item" onSelect={() => setEstimateHistory(!estimateHistory)}>
                          <History size={16} aria-hidden="true" />
                          {estimateHistory ? t('page.onlyRecorded') : t('page.estimateMissing')}
                        </Menu.Item>
                        <Menu.Item
                          className="menu-item"
                          // Opened once the menu has handed focus back to its button, so the dialog takes it and returns it there.
                          onSelect={() => requestAnimationFrame(() => setNotesOpen(true))}
                        >
                          <StickyNote size={16} aria-hidden="true" />
                          {timeline.notes?.length
                            ? t('notes.buttonCount', { count: timeline.notes.length })
                            : t('notes.button')}
                        </Menu.Item>
                      </>
                    }
                  />
                  {gapUntil && <HistoryGap from={gapUntil} onEstimate={() => setEstimateHistory(true)} />}
                </div>
              ) : (
                <>
                  <p className="hero-hint">{t('page.noHistory')}</p>
                  {!estimateHistory && !history.loading && (
                    <HistoryGap from={null} onEstimate={() => setEstimateHistory(true)} />
                  )}
                </>
              )}
            </div>
          </div>
          <div className="card hero-parts">
            <div className="card-head">
              <h2>{t('page.whereItSits')}</h2>
              <button type="button" className="text-button widget-link" onClick={() => navigate('assets')}>
                {t('page.accountsLink')} <ChevronRight size={14} />
              </button>
            </div>
            {/* The changes count from the chart's first day, as the net worth change does: said once here. Its line
                is held while the history loads, so the list doesn't move down when it arrives. */}
            {(reading || (history.series[0] && moves.some(m => m.change !== 0))) && (
              <p className="hero-parts-since">
                {history.series[0] ? t('page.changesSince', { date: shortDate(history.series[0].date) }) : '\u00a0'}
              </p>
            )}
            {ratesPending && (
              <Held label={t('page.whereItSits')}>
                {!hidden && <div className="hero-share" />}
                <ul className="hero-moves">
                  {held.map(key => (
                    <li key={key}>
                      <span className="hero-move">
                        <span className="hero-move-icon" />
                        <span className="hero-move-name">
                          {t(`page.parts.${key}`)}
                          <small className="hero-move-share">…</small>
                        </span>
                        <span className="hero-move-end">
                          <strong>…</strong>
                          <span className="hero-move-change">…</span>
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </Held>
            )}
            {/* What you own, drawn as its parts; hidden amounts hide the shares it would give away. */}
            {!ratesPending && !hidden && owned.length > 1 && (
              <div className="hero-share" aria-hidden="true">
                {owned.map(part => (
                  <i key={part.key} className={`part-${part.key}`} style={{ flexGrow: part.value }} />
                ))}
              </div>
            )}
            {!ratesPending && (
              // Largest change first.
              <ul className="hero-moves" aria-label={t('page.moves')}>
                {moves.map(({ key, value, change, page }) => {
                  const amount = format(value);
                  const moved = change === 0 ? '' : format(change, undefined, { sign: true });
                  return (
                    <li key={key}>
                      <button className="hero-move" onClick={() => navigate(page)}>
                        <span className={`hero-move-icon part-${key}`} aria-hidden="true">
                          <PartIcon part={key} />
                        </span>
                        <span className="hero-move-name">
                          {t(`page.parts.${key}`)}
                          {/* A share of the whole would give the size away when amounts are hidden: masked like them, so
                            the name keeps its second line and stays level with its amount. */}
                          {totals.assets > 0 && (
                            <small className="hero-move-share">
                              {hidden
                                ? t('page.shareOfAssetsHidden')
                                : t('page.shareOfAssets', {
                                    percent: Math.round((Math.abs(value) / totals.assets) * 100),
                                  })}
                            </small>
                          )}
                        </span>
                        <span className="hero-move-end">
                          <strong className={value < 0 ? 'negative' : ''}>{amount}</strong>
                          <span className={`hero-move-change${change > 0 ? ' up' : change < 0 ? ' down' : ''}`}>
                            {/* Without a history there is no change to speak of: nothing is said, not "no change". */}
                            {change !== 0
                              ? moved
                              : history.series[0] && <span className="sr-only">{t('page.unchanged')}</span>}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
        {notice}
      </section>

      {whyOpen && history.insights && <NetWorthWhy insights={history.insights} onClose={() => setWhyOpen(false)} />}
      {partsOpen && <NetWorthExplain onClose={() => setPartsOpen(false)} />}

      <ChangesCard />

      <div style={{ marginTop: 16 }}>
        <GettingStarted />
      </div>

      <div style={{ marginTop: 16 }}>
        <Dashboard editing={editing} onDone={() => setEditing(false)} />
      </div>
    </>
  );
}

const PART_ICONS = { cash: Wallet, investments: ChartNoAxesColumn, other: Home, debts: Landmark };
function PartIcon({ part }: { part: string }) {
  const Icon = PART_ICONS[part as keyof typeof PART_ICONS] ?? Wallet;
  return <Icon size={16} />;
}

/** A figure's length, for a phone's narrowest tiles to size it to fit on one line (pages/overview.css). */
const chars = (text: string) => ({ '--chars': Math.max(1, text.length) }) as CSSProperties;

const RANGES = ['30days', '3months', '6months', 'ytd', '12months', 'all'] as const;

/**
 * Rolls to a new figure over 400 ms so a change reads as a change, not a flash. The first figure, and every figure
 * under reduced motion, is shown at once.
 */
function useRolling(target: number) {
  const [shown, setShown] = useState(target);
  const current = useRef(target);
  current.current = shown;
  useEffect(() => {
    if (current.current === target) return;
    if (!Number.isFinite(target) || !Number.isFinite(current.current) || reducedMotion()) {
      setShown(target);
      return;
    }
    const from = current.current;
    const started = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - started) / 400);
      const eased = 1 - (1 - t) ** 3;
      setShown(t < 1 ? from + (target - from) * eased : target);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return shown;
}

/** A large amount with its decimals set lighter, so the whole units read first; it rolls to a new value. */
export function BigNumber({ value, format }: { value: number; format: (n: number) => string }) {
  const text = format(useRolling(value));
  const match = text.match(/^(.*\p{Nd})([.,٫]\p{Nd}{2})(\P{Nd}*)$/u);
  // Hidden amounts: a quiet row of small dots at the figure's height, not five large ones.
  const masked = text.indexOf('•••••');
  if (masked !== -1) {
    return (
      <div className="hero-value">
        {text.slice(0, masked)}
        <span className="hero-mask">••••••</span>
        {text.slice(masked + 5)}
      </div>
    );
  }
  return (
    <div className="hero-value">
      {match ? (
        <>
          {match[1]}
          <span className="decimals">{match[2]}</span>
          {match[3]}
        </>
      ) : (
        text
      )}
    </div>
  );
}

/**
 * Where the net worth line starts later than the range because an account has no record before then: said, with an
 * estimate to turn on (held values, dashed) and the useful next step, an earlier value.
 */
function HistoryGap({ from, onEstimate }: { from: string | null; onEstimate: () => void }) {
  const { t } = useTranslation('overview');
  const { navigate } = useRoute();
  return (
    <div className="history-gap" role="note">
      <span className="grow">{from ? t('page.gapFrom', { date: shortDate(from) }) : t('page.gapAll')}</span>
      <Button size="sm" variant="secondary" onClick={onEstimate}>
        {t('page.estimateMissing')}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => navigate('assets')}>
        {t('page.addEarlier')}
      </Button>
    </div>
  );
}
