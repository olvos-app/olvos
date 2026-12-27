// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Listing-specific public facts, kept distinct from portfolio amounts and user-entered classifications.
import '../../i18n/text/marketfacts';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { sectorLabel } from '../../../shared/investments/assets.mjs';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { getMarketFacts, type MarketFactsResult } from '../../lib/api';
import { factsText } from '../../lib/listText';
import { shortDate } from '../../lib/model';
import { RangeBar } from '../charts/RangeBar';
import { Identity } from '../identity/Identity';
import { Card, InfoTip, ReadFailed } from '../ui/ui';

const FIGURES: Record<string, 'money' | 'percent' | 'number' | 'years'> = {
  marketCap: 'money',
  trailingPE: 'number',
  forwardPE: 'number',
  priceToSales: 'number',
  priceToBook: 'number',
  eps: 'money',
  dividendYield: 'percent',
  payoutRatio: 'percent',
  beta: 'number',
  profitMargin: 'percent',
  revenueGrowth: 'percent',
  yearLow: 'money',
  yearHigh: 'money',
  averageVolume: 'number',
  expenseRatio: 'percent',
  totalAssets: 'money',
  yield: 'percent',
  circulatingSupply: 'number',
  maxSupply: 'number',
  volume24h: 'money',
  duration: 'years',
  averageMaturity: 'years',
};
/** The rest of the figures, read in groups: what it is valued at, what it pays, how the business does, how it trades. */
const GROUPS: ['valuation' | 'income' | 'business' | 'fund' | 'trading', string[]][] = [
  ['valuation', ['marketCap', 'trailingPE', 'forwardPE', 'priceToSales', 'priceToBook', 'eps']],
  ['income', ['dividendYield', 'payoutRatio', 'yield']],
  ['business', ['profitMargin', 'revenueGrowth']],
  ['fund', ['expenseRatio', 'totalAssets', 'duration', 'averageMaturity']],
  ['trading', ['beta', 'yearLow', 'yearHigh', 'averageVolume', 'volume24h', 'circulatingSupply', 'maxSupply']],
];
const PRIORITY: Record<string, string[]> = {
  Stock: ['marketCap', 'trailingPE', 'forwardPE', 'dividendYield', 'profitMargin', 'revenueGrowth'],
  ETF: ['expenseRatio', 'totalAssets', 'yield', 'duration', 'averageMaturity', 'averageVolume'],
  Fund: ['expenseRatio', 'totalAssets', 'yield', 'duration', 'averageMaturity', 'averageVolume'],
  Crypto: ['marketCap', 'circulatingSupply', 'maxSupply', 'volume24h'],
  Bond: ['yield', 'duration', 'averageMaturity', 'averageVolume'],
};

// A currency quoted in its hundredth (pence, cents of a rand, agorot): never the same basis as the main unit.
const MINOR_UNITS = new Set(['GBp', 'GBX', 'ZAc', 'ILA', 'ILa']);
/** Whether two quote currencies are one basis: the same code, and neither in a hundredth of the other. */
function sameBasis(a: string | null | undefined, b: string | null | undefined) {
  if (!a || !b) return false;
  if (MINOR_UNITS.has(a) || MINOR_UNITS.has(b)) return a === b;
  return a.toUpperCase() === b.toUpperCase();
}

/**
 * `price`: today's price in `priceCurrency`; it marks the year's range and the targets only when the facts are in that
 * same currency and unit, since a ticker can be listed in several.
 */
export function MarketFacts({
  symbol,
  price: given = null,
  priceCurrency = null,
  survey = true,
}: {
  symbol: string;
  price?: number | null;
  priceCurrency?: string | null;
  /** Whether to show the analysts' survey here; off where the page already draws it with the signals. */
  survey?: boolean;
}) {
  const { t } = useTranslation('marketfacts');
  const { format, unitPrice } = usePreferences();
  const [expanded, setExpanded] = useState(false);
  const [earningsTable, setEarningsTable] = useState(false);
  const read = useRead(() => getMarketFacts(symbol), [symbol]);
  const result = read.data;
  const facts = result?.data;
  // Today's price only on the facts' own basis; otherwise no marker, said once below the figures.
  const comparable = given !== null && sameBasis(priceCurrency, facts?.currency);
  const price = comparable ? given : null;
  const otherBasis = given !== null && Boolean(facts?.currency) && !comparable;
  // The year's range drawn as a bar where today's price is known, instead of two loose figures.
  const yearLow = Number(facts?.metrics.yearLow);
  const yearHigh = Number(facts?.metrics.yearHigh);
  const yearDrawn = price !== null && Number.isFinite(price) && yearLow > 0 && yearHigh > yearLow;
  const available = facts
    ? Object.keys(FIGURES).filter(
        key =>
          facts.metrics[key] !== null &&
          facts.metrics[key] !== undefined &&
          !(yearDrawn && (key === 'yearLow' || key === 'yearHigh')),
      )
    : [];
  const featured = (PRIORITY[facts?.kind ?? ''] ?? available).filter(key => available.includes(key)).slice(0, 6);
  const rest = available.filter(key => !featured.includes(key));
  const number = (value: number) => value.toLocaleString(appLocale(), { maximumFractionDigits: 2 });
  const percent = (value: number) => value.toLocaleString(appLocale(), { style: 'percent', maximumFractionDigits: 2 });
  const display = (key: string) => {
    const value = Number(facts!.metrics[key]);
    const type = FIGURES[key];
    return type === 'money'
      ? key === 'eps'
        ? unitPrice(value, facts!.epsCurrency ?? undefined)
        : format(value, facts!.currency ?? undefined, { compact: true })
      : type === 'percent'
        ? percent(value)
        : type === 'years'
          ? t('years', { value: number(value) })
          : number(value);
  };
  const profile = facts
    ? (
        [
          ['sector', facts.sector],
          ['industry', facts.industry],
          ['country', facts.country],
          ['employees', facts.employees === null ? null : number(facts.employees)],
          ['category', facts.category],
          ['inception', facts.inceptionDate ? shortDate(facts.inceptionDate) : null],
        ] as const
      ).filter(([, value]) => value !== null)
    : [];
  const events = facts?.events;
  const dated = events ? Boolean(events.earningsFrom || events.exDividendDate || events.dividendDate) : false;
  const hasFacts =
    yearDrawn ||
    available.length ||
    profile.length ||
    facts?.summary ||
    facts?.website ||
    facts?.holdings.length ||
    facts?.sectors.length ||
    dated ||
    facts?.earnings.length ||
    (survey && facts?.analysts);
  const eps = (value: number | null) => (value === null ? '—' : unitPrice(value, facts?.epsCurrency ?? undefined));
  const money = (value: string | null) =>
    value === null ? null : unitPrice(Number(value), facts?.currency ?? undefined);
  const target = (a: NonNullable<MarketFactsResult['data']>['analysts']) => {
    if (!a) return '';
    const low = money(a.targetLow);
    const mean = money(a.targetMean);
    const high = money(a.targetHigh);
    return low && high && mean
      ? t('analysts.target', { low, high, mean })
      : mean
        ? t('analysts.targetMean', { mean })
        : '';
  };
  const way = (value: number, low: number, high: number) =>
    Math.round(Math.max(0, Math.min(1, high > low ? (value - low) / (high - low) : 0.5)) * 100);
  const quote = (n: number) => unitPrice(n, facts?.currency ?? undefined);
  const bounds = (range: { low: number; high: number; mean: number }) => ({
    low: quote(range.low),
    high: quote(range.high),
    mean: quote(range.mean),
  });
  // Analysts' targets as a span with the average (and today's price) on it, when the provider gives all three.
  const targets = facts?.analysts
    ? {
        low: Number(facts.analysts.targetLow),
        mean: Number(facts.analysts.targetMean),
        high: Number(facts.analysts.targetHigh),
      }
    : null;
  const targetsDrawn = Boolean(targets && targets.low > 0 && targets.high > targets.low && targets.mean > 0);
  // Every quarter on one scale, so the rows compare: from the lowest to the highest figure among them.
  const figures = (facts?.earnings ?? []).flatMap(r => [r.estimate, r.actual]).filter((v): v is number => v !== null);
  const scaleLow = figures.length ? Math.min(...figures) : 0;
  const scaleHigh = figures.length ? Math.max(...figures) : 0;
  const pad = (scaleHigh - scaleLow) * 0.08 || Math.abs(scaleHigh) * 0.1 || 1;
  return (
    <section aria-label={t('section')} className="market-facts">
      <Card title={t('title')}>
        {read.failed && !read.data ? (
          <ReadFailed what={t('readWhat')} onRetry={read.retry} />
        ) : !result ? (
          <p className="form-hint" role="status">
            {t('loading')}
          </p>
        ) : !facts || !hasFacts ? (
          <p className="form-hint">{t('none')}</p>
        ) : (
          <div className="stack">
            {otherBasis && (
              <p className="form-hint">
                {t('otherBasis', { price: priceCurrency ?? '', facts: facts.currency ?? '' })}
              </p>
            )}
            {yearDrawn && (
              <div className="fact-range">
                <h3>{t('yearRange.title')}</h3>
                <RangeBar
                  low={yearLow}
                  high={yearHigh}
                  marks={[{ value: price!, kind: 'now' }]}
                  money={quote}
                  label={t('yearRange.label', {
                    low: quote(yearLow),
                    high: quote(yearHigh),
                    price: quote(price!),
                    percent: way(price!, yearLow, yearHigh),
                  })}
                />
              </div>
            )}
            {featured.length > 0 && (
              <div className="market-fact-tiles">
                {featured.map(key => (
                  <div className="stat" key={key}>
                    <InfoTip worded label={t(`figures.${key as 'beta'}.label`)}>
                      {t(`figures.${key as 'beta'}.info`)}
                    </InfoTip>
                    <strong>{display(key)}</strong>
                  </div>
                ))}
              </div>
            )}
            {/* The headline figures are the tiles above. One or two more are simply listed; a longer rest waits behind
                a disclosure named for what it holds, never "1 more figure" hiding one ordinary fact. */}
            {rest.length > 0 && rest.length <= 2 && (
              <dl className="market-fact-list">
                {rest.map(key => (
                  <div key={key}>
                    <dt>
                      <InfoTip worded label={t(`figures.${key as 'beta'}.label`)}>
                        {t(`figures.${key as 'beta'}.info`)}
                      </InfoTip>
                    </dt>
                    <dd>{display(key)}</dd>
                  </div>
                ))}
              </dl>
            )}
            {rest.length > 2 && (
              <details className="more-facts">
                <summary>{t('otherFigures', { count: rest.length })}</summary>
                {GROUPS.map(([group, keys]) => {
                  const inGroup = keys.filter(key => rest.includes(key));
                  return (
                    inGroup.length > 0 && (
                      <section key={group} className="fact-group" aria-label={t(`groups.${group}`)}>
                        <h4>{t(`groups.${group}`)}</h4>
                        <dl className="market-fact-list">
                          {inGroup.map(key => (
                            <div key={key}>
                              <dt>
                                <InfoTip worded label={t(`figures.${key as 'beta'}.label`)}>
                                  {t(`figures.${key as 'beta'}.info`)}
                                </InfoTip>
                              </dt>
                              <dd>{display(key)}</dd>
                            </div>
                          ))}
                        </dl>
                      </section>
                    )
                  );
                })}
              </details>
            )}
            {profile.length > 0 && (
              <dl className="market-fact-list">
                {profile.map(([key, value]) => (
                  <div key={key}>
                    <dt>
                      {key === 'employees' || key === 'inception' ? (
                        <InfoTip worded label={t(`profile.${key}`)}>
                          {t(key === 'employees' ? 'employeesInfo' : 'inceptionInfo')}
                        </InfoTip>
                      ) : (
                        t(`profile.${key}`)
                      )}
                    </dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {events && dated && (
              <dl className="market-fact-list">
                {events.earningsFrom && (
                  <div>
                    <dt>
                      <InfoTip worded label={t('dates.earnings')}>
                        {t('dates.earningsInfo')}
                      </InfoTip>
                    </dt>
                    <dd>
                      {events.earningsTo
                        ? t('dates.range', { from: shortDate(events.earningsFrom), to: shortDate(events.earningsTo) })
                        : shortDate(events.earningsFrom)}
                    </dd>
                  </div>
                )}
                {events.exDividendDate && (
                  <div>
                    <dt>
                      <InfoTip worded label={t('dates.exDividend')}>
                        {t('dates.exDividendInfo')}
                      </InfoTip>
                    </dt>
                    <dd>{shortDate(events.exDividendDate)}</dd>
                  </div>
                )}
                {events.dividendDate && (
                  <div>
                    <dt>
                      <InfoTip worded label={t('dates.dividendPay')}>
                        {t('dates.dividendPayInfo')}
                      </InfoTip>
                    </dt>
                    <dd>{shortDate(events.dividendDate)}</dd>
                  </div>
                )}
              </dl>
            )}
            {facts.earnings.length > 0 && (
              <div>
                <h3>
                  {t('earnings.title')} <InfoTip label={t('earnings.title')}>{t('earnings.info')}</InfoTip>
                </h3>
                {earningsTable ? (
                  <div className="table-wrap">
                    <table className="market-earnings">
                      <thead>
                        <tr>
                          <th>{t('earnings.quarter')}</th>
                          <th className="right">{t('earnings.estimate')}</th>
                          <th className="right">{t('earnings.actual')}</th>
                          <th className="right">{t('earnings.surprise')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {facts.earnings.map(row => (
                          <tr key={row.quarter}>
                            <td>{shortDate(row.quarter)}</td>
                            <td className="num right">{eps(row.estimate)}</td>
                            <td className="num right">{eps(row.actual)}</td>
                            <td
                              className={`num right${row.surprise === null ? '' : row.surprise > 0 ? ' positive' : row.surprise < 0 ? ' negative' : ''}`}
                            >
                              {row.surprise === null ? '—' : percent(row.surprise)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  // One scale for all quarters: estimate a tick, reported a dot.
                  <ul className="earnings-rows">
                    {facts.earnings.map(row => (
                      <li key={row.quarter}>
                        <span className="muted">{shortDate(row.quarter)}</span>
                        <RangeBar
                          low={scaleLow - pad}
                          high={scaleHigh + pad}
                          ends={false}
                          money={n => eps(n)}
                          marks={[
                            ...(row.estimate !== null ? [{ value: row.estimate, kind: 'estimate' as const }] : []),
                            ...(row.actual !== null
                              ? [
                                  {
                                    value: row.actual,
                                    kind: 'actual' as const,
                                    tone:
                                      row.estimate === null
                                        ? undefined
                                        : row.actual >= row.estimate
                                          ? ('up' as const)
                                          : ('down' as const),
                                  },
                                ]
                              : []),
                          ]}
                          label={t('earnings.row', {
                            quarter: shortDate(row.quarter),
                            estimate: eps(row.estimate),
                            actual: eps(row.actual),
                          })}
                        />
                        <span
                          className={`num${row.surprise === null ? '' : row.surprise > 0 ? ' positive' : row.surprise < 0 ? ' negative' : ''}`}
                        >
                          {row.surprise === null ? '—' : percent(row.surprise)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="form-hint fact-legend">
                  {!earningsTable && (
                    <>
                      <i className="range-mark estimate" aria-hidden="true" /> {t('earnings.estimate')}{' '}
                      <i className="range-mark actual" aria-hidden="true" /> {t('earnings.actual')}{' '}
                    </>
                  )}
                  <button type="button" className="text-button" onClick={() => setEarningsTable(!earningsTable)}>
                    {earningsTable ? t('earnings.showRows') : t('earnings.showTable')}
                  </button>
                </p>
              </div>
            )}
            {survey && facts.analysts && (
              <div>
                <h3>
                  {t('analysts.title')} <InfoTip label={t('analysts.title')}>{t('analysts.info')}</InfoTip>
                </h3>
                <p>
                  {factsText([
                    facts.analysts.view
                      ? t('analysts.countView', {
                          count: facts.analysts.count,
                          view: t(`analysts.views.${facts.analysts.view as 'buy'}`),
                        })
                      : t('analysts.count', { count: facts.analysts.count }),
                    !targetsDrawn && target(facts.analysts),
                  ])}
                </p>
                {targetsDrawn && targets && (
                  <div className="fact-range">
                    <RangeBar
                      low={targets.low}
                      high={targets.high}
                      marks={[
                        { value: targets.mean, kind: 'mean' },
                        ...(price !== null && Number.isFinite(price) ? [{ value: price, kind: 'now' as const }] : []),
                      ]}
                      money={quote}
                      label={
                        price !== null && Number.isFinite(price)
                          ? t('analysts.barNow', { ...bounds(targets), price: quote(price) })
                          : t('analysts.bar', bounds(targets))
                      }
                    />
                    <p className="form-hint fact-legend">
                      <i className="range-mark mean" aria-hidden="true" />{' '}
                      {t('analysts.meanLegend', { mean: quote(targets.mean) })}
                      {price !== null && Number.isFinite(price) && (
                        <>
                          {' '}
                          <i className="range-mark now" aria-hidden="true" />{' '}
                          {t('analysts.nowLegend', { price: quote(price) })}
                        </>
                      )}
                    </p>
                  </div>
                )}
              </div>
            )}
            {facts.summary && (
              <div>
                <h3>{t('about')}</h3>
                <p className={expanded ? undefined : 'market-summary'}>{facts.summary}</p>
                <button className="text-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                  {expanded ? t('less') : t('more')}
                </button>
              </div>
            )}
            {facts.website && (
              <a href={facts.website} target="_blank" rel="noopener noreferrer">
                {t('website')}
              </a>
            )}
            {facts.holdings.length > 0 && (
              <div>
                <h3>
                  {t('topHoldings')} <InfoTip label={t('topHoldings')}>{t('topHoldingsInfo')}</InfoTip>
                </h3>
                <ul className="market-weights">
                  {facts.holdings.map((holding, index) => (
                    <li key={`${holding.symbol}-${index}`}>
                      <Identity security={holding} />
                      <strong>{percent(holding.weight)}</strong>
                      <span className="market-weight-track" aria-hidden="true">
                        <i style={{ width: `${holding.weight * 100}%` }} />
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {facts.sectors.length > 0 && (
              <div>
                <h3>
                  {t('sectorWeights')} <InfoTip label={t('sectorWeights')}>{t('sectorWeightsInfo')}</InfoTip>
                </h3>
                <ul className="market-weights">
                  {/* Largest first, each named as the app names sectors. */}
                  {[...facts.sectors]
                    .sort((a, b) => b.weight - a.weight)
                    .map(sector => (
                      <li key={sector.name}>
                        <span>{sectorLabel(sector.name)}</span>
                        <strong>{percent(sector.weight)}</strong>
                        <span className="market-weight-track" aria-hidden="true">
                          <i style={{ width: `${sector.weight * 100}%` }} />
                        </span>
                      </li>
                    ))}
                </ul>
              </div>
            )}
            <p className="form-hint">
              {factsText([
                facts.source,
                facts.asOf && t('quoteAsOf', { date: shortDate(facts.asOf) }),
                result.fetchedAt && t('retrieved', { date: shortDate(result.fetchedAt) }),
                result.stale && t('stale'),
                !result.online && t('offline'),
              ])}
            </p>
          </div>
        )}
      </Card>
    </section>
  );
}
