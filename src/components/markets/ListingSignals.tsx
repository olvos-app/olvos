// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Signals for one listing: the year's price with its averages, a tile per indicator with its record, and the analysts'
// view as they give it. Olvos describes where the price stands and adds no buy or sell verdict of its own.
import '../../i18n/text/markets';

import { type ReactNode, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { DAY } from '../../../shared/core/period.mjs';
import { timePositions } from '../../../shared/markets/chart.mjs';
import { usePreferences } from '../../app/preferences';
import {
  getListingSignals,
  getMarketFacts,
  type ListingSignalsResult,
  type MarketFactsResult,
  type SignalRecord,
} from '../../lib/api';
import { continued, shortDate } from '../../lib/model';
import { plainDecimal, toneOf } from '../../lib/numbers.mjs';
import { Plot } from '../charts/Plot';
import { RangeBar } from '../charts/RangeBar';
import { Card, InfoTip } from '../ui/ui';

type Signals = NonNullable<ListingSignalsResult['signals']>;
type Analysts = NonNullable<NonNullable<MarketFactsResult['data']>['analysts']>;
/** The dial's five steps, from the left. */
export const STEPS = ['strongSell', 'sell', 'neutral', 'buy', 'strongBuy'] as const;
export type Step = (typeof STEPS)[number];
/** The provider's consensus words, as a dial step and a score for when no counts are given. */
const VIEW_STEP: Record<string, { step: Step; score: number }> = {
  strongBuy: { step: 'strongBuy', score: 0.8 },
  buy: { step: 'buy', score: 0.4 },
  hold: { step: 'neutral', score: 0 },
  underperform: { step: 'sell', score: -0.4 },
  sell: { step: 'strongSell', score: -0.8 },
};
const stepOf = (score: number): Step =>
  score >= 0.5 ? 'strongBuy' : score >= 0.1 ? 'buy' : score <= -0.5 ? 'strongSell' : score <= -0.1 ? 'sell' : 'neutral';

/** Where the reading changes step, as scores from -1 to 1 (the same edges the server's reading uses). */
const EDGES = [-1, -0.5, -0.1, 0.1, 0.5, 1];
/**
 * Needle position from 0 (left) to 1 (right): the score is placed within its own step's fifth of the arc, so the
 * needle always agrees with the highlighted step, even for a named consensus.
 */
function needleAt(score: number, step: Step) {
  const index = STEPS.indexOf(step);
  const [from, to] = [EDGES[index], EDGES[index + 1]];
  const within = Math.max(0.08, Math.min(0.92, (Math.max(from, Math.min(to, score)) - from) / (to - from)));
  return (index + within) / STEPS.length;
}

/** A half-circle dial in five steps; the reading is also written out, so colour is never the only sign. */
function Dial({ score, step, label, ends }: { score: number; step: Step; label: string; ends: [string, string] }) {
  const at = (degrees: number, radius: number) => {
    const angle = (degrees * Math.PI) / 180;
    return [plainDecimal(60 + radius * Math.cos(angle), 2), plainDecimal(60 - radius * Math.sin(angle), 2)];
  };
  // From 180° (left) to 0° (right): five arcs of 33.5° with a 2.5° gap between them.
  const arc = (index: number) => {
    const from = 180 - index * 36 - 1.25;
    return `M ${at(from, 50).join(' ')} A 50 50 0 0 1 ${at(from - 33.5, 50).join(' ')}`;
  };
  const [x, y] = at(180 - needleAt(score, step) * 180, 38);
  return (
    <span className="signal-dial-wrap">
      <svg className="signal-dial" viewBox="0 0 120 68" role="img" aria-label={label}>
        {STEPS.map((name, index) => (
          <path key={name} d={arc(index)} className={`dial-step ${name}${name === step ? ' on' : ''}`} />
        ))}
        <line className="dial-needle" x1="60" y1="60" x2={x} y2={y} />
        <circle className="dial-hub" cx="60" cy="60" r="4" />
      </svg>
      <span className="dial-ends" aria-hidden="true">
        <small>{ends[0]}</small>
        <small>{ends[1]}</small>
      </span>
    </span>
  );
}

/** A track from 0 to 100 with a marker, and optional zones at its ends (a weak and a strong one). */
export function Meter({ value, zones, label }: { value: number; zones?: [number, number]; label: string }) {
  return (
    <span className="signal-meter" role="img" aria-label={label}>
      {zones && <i className="zone low" style={{ width: `${zones[0]}%` }} />}
      {zones && <i className="zone high" style={{ width: `${100 - zones[1]}%` }} />}
      <i className="marker" style={{ insetInlineStart: `${Math.max(0, Math.min(100, value))}%` }} />
    </span>
  );
}

type Tile = {
  key: string;
  title: string;
  figure: ReactNode;
  detail: ReactNode;
  drawing?: ReactNode;
  evidence?: ReactNode;
};

/** How long an analysts' survey is shown as current. */
const SURVEY_FRESH = 35 * DAY;
/** The analysts' survey on this card: loading, drawn here, or not drawn (so it can be shown elsewhere). */
export type SurveyPlace = 'pending' | 'shown' | 'absent';
/** Says where the survey stands from wherever the card's drawing ends up; draws nothing itself. */
function Tell({ on, place }: { on?: (place: SurveyPlace) => void; place: SurveyPlace }) {
  // An answer that takes too long stops holding the survey back: it is shown elsewhere until this card has it.
  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    if (place !== 'pending') return;
    const timer = setTimeout(() => setLate(true), 4000);
    return () => clearTimeout(timer);
  }, [place]);
  const told = place === 'pending' && late ? 'absent' : place;
  useEffect(() => on?.(told), [on, told]);
  return null;
}

export function ListingSignals({
  symbol,
  exchange,
  currency,
  name,
  onSurvey,
}: {
  symbol: string;
  exchange?: string | null;
  currency?: string | null;
  /** A holding's name, so another fund with the same ticker isn't read instead. */
  name?: string | null;
  /** Told whether this card draws the analysts' survey, so the page shows it once. */
  onSurvey?: (place: SurveyPlace) => void;
}) {
  const { t } = useTranslation('markets');
  const { unitPrice } = usePreferences();
  const [data, setData] = useState<ListingSignalsResult | null>(null);
  const [analysts, setAnalysts] = useState<Analysts | null>(null);
  // When the analysts' survey was read from the provider, and whether it is known to be out of date.
  const [surveyed, setSurveyed] = useState<{ at: string | null; old: boolean }>({ at: null, old: false });
  // Whether each of the two answers has come back, whatever it said.
  const [loaded, setLoaded] = useState(false);
  const [surveyRead, setSurveyRead] = useState(false);
  useEffect(() => {
    let live = true;
    setData(null);
    setLoaded(false);
    getListingSignals({ symbol, exchange: exchange ?? null, currency: currency ?? null, name: name ?? null })
      .then(result => live && setData(result))
      .catch(() => live && setData(null))
      .finally(() => live && setLoaded(true));
    return () => {
      live = false;
    };
  }, [symbol, exchange, currency, name]);
  // The analysts' survey belongs to the listing the signals were worked out for.
  const listing = data?.symbol ?? null;
  useEffect(() => {
    let live = true;
    setAnalysts(null);
    setSurveyRead(false);
    if (!listing) return;
    getMarketFacts(listing)
      .then(result => {
        if (!live) return;
        setAnalysts(result.data?.analysts ?? null);
        // Analysts are surveyed about monthly: a reading a day or a week old is current, whatever the cache says of it.
        const age = result.fetchedAt ? Date.now() - Date.parse(result.fetchedAt) : Infinity;
        setSurveyed({ at: result.fetchedAt ?? null, old: !(age < SURVEY_FRESH) });
      })
      .catch(() => {})
      .finally(() => live && setSurveyRead(true));
    return () => {
      live = false;
    };
  }, [listing]);
  // No daily prices for it, or none recent: nothing is claimed.
  const none = <Tell on={onSurvey} place={loaded ? 'absent' : 'pending'} />;
  if (!data?.signals || !data.asOf) return none;
  const signals: Signals = data.signals;
  const { trend200, trend50, cross, drawdown, swings, strength, pace, volume } = signals;
  const percent = (n: number, sign = true) =>
    (n / 100).toLocaleString(appLocale(), {
      style: 'percent',
      maximumFractionDigits: 1,
      signDisplay: sign ? 'exceptZero' : 'auto',
    });
  // Through the app's own formatter, in the listing's currency: hidden amounts and whole numbers apply here too.
  const money = (n: number) => unitPrice(n, data.currency ?? undefined);
  // How often the price was higher after earlier cases. `of` names those cases where the tile's figure doesn't
  // (a fall's record counts falls of a set depth).
  const record = (r: SignalRecord | undefined, of?: string) =>
    !r ? null : r.enough ? (
      <span className="signal-record">
        <span className="record-bar" aria-hidden="true">
          <i style={{ width: `${(r.higher / r.cases) * 100}%` }} />
        </span>
        <small className="muted">
          {of ? `${of} ` : ''}
          {t('signals.record', {
            higher: r.higher,
            cases: r.cases,
            span: t(`signals.span.${r.after}`),
            average: percent(r.average),
          })}
        </small>
      </span>
    ) : (
      <small className="muted signal-record">
        {of ? `${of} ` : ''}
        {t('signals.tooFew', { count: r.cases, span: t(`signals.span.${r.after}`) })}
      </small>
    );
  const tiles: Tile[] = [];
  for (const [key, trend] of [
    ['trend200', trend200],
    ['trend50', trend50],
    ['cross', cross],
  ] as const) {
    if (!trend?.available) continue;
    tiles.push({
      key,
      title: t(`signals.${key}.title`),
      figure: (
        <span className={trend.side === 'above' ? 'positive' : trend.side === 'below' ? 'negative' : undefined}>
          {percent(Math.abs(trend.distance), false)}
        </span>
      ),
      detail:
        t(`signals.${key}.${trend.side}`) +
        (trend.since ? `, ${continued(t('signals.since', { date: shortDate(trend.since) }))}` : ''),
      evidence: record(trend.record),
    });
  }
  if (strength?.available) {
    tiles.push({
      key: 'strength',
      title: t('signals.strength.title'),
      figure: strength.value,
      detail:
        t(`signals.strength.${strength.run}`) +
        (strength.run !== 'middle' && strength.since
          ? `, ${continued(t('signals.since', { date: shortDate(strength.since) }))}`
          : ''),
      drawing: (
        <Meter value={strength.value} zones={[30, 70]} label={t('signals.strength.meter', { value: strength.value })} />
      ),
      evidence: strength.run !== 'middle' ? record(strength.record) : null,
    });
  }
  if (pace?.available) {
    tiles.push({
      key: 'pace',
      title: t('signals.pace.title'),
      figure: <span className={toneOf(pace.move, 0.05)}>{percent(pace.move)}</span>,
      detail: t('signals.pace.rank', { rank: pace.rank }),
      drawing: <Meter value={pace.rank} label={t('signals.pace.meter', { rank: pace.rank })} />,
    });
  }
  if (drawdown.available) {
    const range = drawdown.range;
    tiles.push({
      key: 'drawdown',
      title: t('signals.drawdown.title'),
      figure: drawdown.below < 0 ? percent(drawdown.below) : t('signals.drawdown.atHigh'),
      detail:
        drawdown.below < 0
          ? t('signals.drawdown.below', { date: shortDate(drawdown.high) })
          : t('signals.drawdown.atHighDetail'),
      drawing: range ? (
        <>
          <Meter
            value={range.high > range.low ? ((range.close - range.low) / (range.high - range.low)) * 100 : 100}
            label={t('signals.drawdown.meter', {
              close: money(range.close),
              low: money(range.low),
              high: money(range.high),
            })}
          />
          <span className="meter-ends" aria-hidden="true">
            <small className="muted">{money(range.low)}</small>
            <small className="muted">{money(range.high)}</small>
          </span>
        </>
      ) : null,
      evidence: drawdown.depth ? record(drawdown.record, t('signals.drawdown.fell', { depth: drawdown.depth })) : null,
    });
  }
  if (swings.available) {
    tiles.push({
      key: 'swings',
      title: t('signals.swings.title'),
      figure: percent(swings.now, false),
      detail: t(`signals.swings.${swings.level}`, { usual: percent(swings.usual, false) }),
      drawing: (
        <Meter
          value={(swings.now / Math.max(swings.now, swings.usual * 2)) * 100}
          label={t('signals.swings.meter', { now: percent(swings.now, false), usual: percent(swings.usual, false) })}
        />
      ),
    });
  }
  if (volume?.available) {
    tiles.push({
      key: 'volume',
      title: t('signals.volume.title'),
      figure: t('signals.volume.times', {
        ratio: volume.ratio.toLocaleString(appLocale(), { maximumFractionDigits: 1 }),
      }),
      detail: t(
        volume.level === 'busy'
          ? (`signals.volume.busy_${volume.price ?? 'flat'}` as const)
          : (`signals.volume.${volume.level}` as const),
      ),
      drawing: (
        <Meter
          value={(volume.ratio / Math.max(volume.ratio, 2)) * 100}
          label={t('signals.volume.meter', {
            ratio: volume.ratio.toLocaleString(appLocale(), { maximumFractionDigits: 1 }),
          })}
        />
      ),
    });
  }
  if (!tiles.length) return none;

  // The analysts' dial: from how many say what when the provider gives it, else from its one-word consensus.
  const views = analysts?.views ?? null;
  const total = views ? views.strongBuy + views.buy + views.hold + views.sell + views.strongSell : 0;
  const consensus = analysts?.view ? VIEW_STEP[analysts.view] : undefined;
  const analystScore =
    views && total
      ? (2 * views.strongBuy + views.buy - views.sell - 2 * views.strongSell) / (2 * total)
      : (consensus?.score ?? null);
  const analystStep = consensus?.step ?? (analystScore === null ? null : stepOf(analystScore));
  // How many the reading is from: the ones counted in the breakdown when there is one (the provider's two figures
  // can differ), else its overall count.
  const rated = views && total ? total : (analysts?.count ?? 0);
  const chart = data.chart && data.chart.dates.length >= 30 ? data.chart : null;
  const surveyDrawn = Boolean(analysts && analystScore !== null && analystStep);
  // Their price targets as a span with the average and the last close on it, when the provider gives all three.
  const targets = analysts
    ? { low: Number(analysts.targetLow), mean: Number(analysts.targetMean), high: Number(analysts.targetHigh) }
    : null;
  const targetsDrawn = Boolean(targets && targets.low > 0 && targets.high > targets.low && targets.mean > 0);
  const last = drawdown.available && drawdown.range ? drawdown.range.close : (data.chart?.close.at(-1) ?? null);
  // A price outside every target keeps its true distance: the bar then reaches it, with the targets as a band on it.
  const outside = Boolean(targetsDrawn && targets && last !== null && (last < targets.low || last > targets.high));
  return (
    <Card
      title={t('signals.title')}
      subtitle={t('signals.subtitle', { date: shortDate(data.asOf), count: data.days })}
      notes={[t('signals.note')]}
    >
      <Tell on={onSurvey} place={surveyDrawn ? 'shown' : surveyRead ? 'absent' : 'pending'} />
      <div className="signal-readings">
        {/* The year's prices lead; the analysts' view is theirs, after it. */}
        {chart && (
          <section className="signal-chart" aria-label={t('signals.chart.title')}>
            <h3>{t('signals.chart.title')}</h3>
            <Plot
              label={t('signals.chart.title')}
              height={190}
              floor={null}
              format={money}
              positions={timePositions(chart.dates)}
              labels={chart.dates.map(date => shortDate(date))}
              interactiveStyle={false}
              representation="line"
              series={[
                { key: 'close', label: t('signals.chart.close'), color: 'var(--chart-1)', values: chart.close },
                {
                  key: 'average50',
                  label: t('signals.chart.average50'),
                  color: 'var(--chart-2)',
                  values: chart.average50,
                  dashed: true,
                },
                {
                  key: 'average200',
                  label: t('signals.chart.average200'),
                  color: 'var(--chart-3)',
                  values: chart.average200,
                  dashed: true,
                },
              ]}
            />
          </section>
        )}
        {analysts && analystScore !== null && analystStep && (
          <section className="signal-reading" aria-label={t('signals.analysts.title')}>
            <h3>
              {t('signals.analysts.title')}{' '}
              <InfoTip label={t('signals.analysts.title')}>
                {t('signals.analysts.info')}
                {surveyed.at && ` ${t('signals.analysts.asOf', { date: shortDate(surveyed.at.slice(0, 10)) })}`}
              </InfoTip>
            </h3>
            <Dial
              ends={[t('signals.vote.sell'), t('signals.vote.buy')]}
              score={analystScore}
              step={analystStep}
              label={t('signals.analysts.dial', { reading: t(`signals.steps.${analystStep}`), count: rated })}
            />
            <strong className={`reading-step ${analystStep}`}>{t(`signals.steps.${analystStep}`)}</strong>
            {/* The dial says which way, the counts say how many: nothing else repeats either. */}
            {views && total > 0 ? (
              <ul className="reading-counts" aria-label={t('signals.analysts.bar', views)}>
                <li>
                  <b>{views.buy + views.strongBuy}</b> {t('signals.vote.buy')}
                </li>
                <li>
                  <b>{views.hold}</b> {t('signals.analysts.hold')}
                </li>
                <li>
                  <b>{views.sell + views.strongSell}</b> {t('signals.vote.sell')}
                </li>
              </ul>
            ) : (
              <small className="muted">{t('signals.analysts.from', { count: rated })}</small>
            )}
            {!targetsDrawn && analysts.targetMean && Number.isFinite(Number(analysts.targetMean)) && (
              <small className="muted">
                {t('signals.analysts.meanLegend', { mean: money(Number(analysts.targetMean)) })}
              </small>
            )}
            {surveyed.old && surveyed.at && (
              <small className="negative">
                {t('signals.analysts.old', { date: shortDate(surveyed.at.slice(0, 10)) })}
              </small>
            )}
            {targetsDrawn && targets && (
              <div className="analyst-targets">
                <RangeBar
                  low={outside ? Math.min(targets.low, last!) : targets.low}
                  high={outside ? Math.max(targets.high, last!) : targets.high}
                  band={outside ? { from: targets.low, to: targets.high } : undefined}
                  ends={!outside}
                  marks={[
                    { value: targets.mean, kind: 'mean' },
                    ...(last !== null ? [{ value: last, kind: 'now' as const }] : []),
                  ]}
                  money={money}
                  label={
                    last !== null
                      ? t('signals.analysts.targetsClose', {
                          low: money(targets.low),
                          high: money(targets.high),
                          mean: money(targets.mean),
                          price: money(last),
                        })
                      : t('signals.analysts.targets', {
                          low: money(targets.low),
                          high: money(targets.high),
                          mean: money(targets.mean),
                        })
                  }
                />
                <p className="form-hint fact-legend">
                  {outside && (
                    <span>
                      <i className="range-band" aria-hidden="true" />{' '}
                      {t('signals.analysts.bandLegend', { low: money(targets.low), high: money(targets.high) })}
                    </span>
                  )}
                  <span>
                    <i className="range-mark mean" aria-hidden="true" />{' '}
                    {t('signals.analysts.meanLegend', { mean: money(targets.mean) })}
                  </span>
                  {last !== null && (
                    <span>
                      <i className="range-mark now" aria-hidden="true" />{' '}
                      {t('signals.analysts.nowLegend', { price: money(last) })}
                    </span>
                  )}
                </p>
              </div>
            )}
          </section>
        )}
      </div>
      <ul className="signal-tiles">
        {tiles.map(tile => (
          <li key={tile.key} className="signal-tile">
            <span className="tile-head">
              <span className="tile-title">{tile.title}</span>
            </span>
            <strong className="tile-figure">{tile.figure}</strong>
            <span className="tile-detail">{tile.detail}</span>
            {tile.drawing}
            {tile.evidence}
          </li>
        ))}
      </ul>
      <p className="form-hint">{t('notAdvice')}</p>
    </Card>
  );
}
