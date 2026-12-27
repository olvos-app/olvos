// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Monthly time-weighted returns as a heatmap (years down, months across) and rolling twelve-month returns.
// Deposits never count as gains.
import '../../i18n/text/performance';
import '../../i18n/text/returns';

import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { rollingYear, yearlyFromMonths } from '../../../shared/investments/returns.mjs';
import { timePositions } from '../../../shared/markets/chart.mjs';
import { useChartStyle } from '../../app/chartStyles';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { usePhone } from '../../app/useWide';
import { getKnownReturns, peek, type ReturnsResult } from '../../lib/api';
import { monthYear } from '../../lib/dates';
import { formatNumber, formatPercent } from '../../lib/numbers.mjs';
import { useLeftOut } from '../../lib/returnsText';
import { ChartStyle } from '../charts/ChartStyle';
import { LinesChart } from '../charts/LinesChart';
import { Plot } from '../charts/Plot';
import { ScrollTable } from '../ui/ScrollTable';
import { Card, ReadFailed } from '../ui/ui';

// A change too small to show reads 0.0, not -0.0.
const signed = (n: number) => formatPercent(n, 1, { sign: true });
/** How strongly a cell is tinted: by size, capped so text stays readable on it. */
const tint = (percent: number) => {
  const strength = Math.round(10 + Math.min(Math.abs(percent) / 8, 1) * 35);
  return {
    background: `color-mix(in srgb, var(${percent >= 0 ? '--positive' : '--negative'}) ${strength}%, var(--surface))`,
  };
};

export function MonthlyReturns({ accountId }: { accountId?: string }) {
  const { t } = useTranslation('returns');
  const { t: tp } = useTranslation('performance');
  const sayLeftOut = useLeftOut();
  const [style, setStyle] = useChartStyle('returns:monthly', 'heatmap', ['heatmap', 'line', 'bars']);
  const { revision } = useData();
  const phone = usePhone();
  const { currency } = usePreferences();
  // Everything known, not the selected period: a heatmap of a few weeks shows nothing.
  const query = { from: '2000-01-01', to: localDate(), accountId, currency };
  const { data, failed, retry } = useRead(
    () => getKnownReturns(query),
    [accountId, currency],
    () => {
      // The last whole answer to the same question shows at once on return.
      const kept = peek<ReturnsResult>('returns', query);
      return kept?.status === 'ready' ? kept : null;
    },
    [revision],
  );
  const monthNames = Array.from({ length: 12 }, (_, i) =>
    new Date(2026, i, 15).toLocaleDateString(appLocale(), { month: 'short' }),
  );
  if (!data) {
    return failed ? (
      <Card title={t('title')}>
        <ReadFailed what={t('readWhat')} onRetry={retry} />
      </Card>
    ) : null;
  }
  const months = data.status === 'ready' ? (data.months ?? []) : [];
  const notes = [t('note')];
  const leftOut = sayLeftOut(data.excluded);
  if (!months.length) {
    return (
      <Card title={t('title')} notes={notes}>
        <p className="chart-empty">
          {leftOut.length ? tp('notEnough', { notes: leftOut.join('. ') }) : t('needsValues')}
        </p>
      </Card>
    );
  }
  const byMonth = new Map(months.map(m => [m.month, m.percent]));
  const chartMonths: string[] = [];
  const first = months.map(m => m.month).sort()[0];
  const last = months
    .map(m => m.month)
    .sort()
    .at(-1)!;
  const cursor = new Date(`${first}-15T12:00:00Z`);
  while (cursor.toISOString().slice(0, 7) <= last && chartMonths.length < 2400) {
    chartMonths.push(cursor.toISOString().slice(0, 7));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  const years = yearlyFromMonths(months).reverse();
  const rolling = rollingYear(months);
  const best = months.reduce((a, b) => (b.percent > a.percent ? b : a));
  const worst = months.reduce((a, b) => (b.percent < a.percent ? b : a));
  const up = months.filter(m => m.percent > 0).length;
  return (
    <>
      <Card title={t('title')} notes={notes}>
        <p className="heatmap-facts">
          <span className="chip">{t('monthsUp', { up, total: months.length })}</span>
          <span className="chip">{t('best', { month: monthYear(best.month), percent: signed(best.percent) })}</span>
          <span className="chip">{t('worst', { month: monthYear(worst.month), percent: signed(worst.percent) })}</span>
        </p>
        <ChartStyle label={t('style')} value={style} options={['heatmap', 'line', 'bars']} onChange={setStyle} />
        {style !== 'heatmap' ? (
          <Plot
            label={t('style')}
            interactiveStyle={false}
            representation={style === 'line' ? 'line' : 'bars'}
            series={[
              {
                key: 'returns',
                label: t('return'),
                color: 'var(--data)',
                values: chartMonths.map(m => byMonth.get(m) ?? null),
              },
            ]}
            positions={timePositions(chartMonths.map(m => `${m}-15`))}
            labels={chartMonths.map(m => monthYear(m))}
            format={signed}
            floor={0}
          />
        ) : phone ? (
          // A phone has no room for thirteen columns: each year is a block of twelve months, six to a row.
          <div className="heat-years" role="region" aria-label={t('style')}>
            {years.map(({ year, percent, months: count }) => (
              <div key={year} className="heat-year" role="group" aria-labelledby={`heat-year-${year}`}>
                <h3 id={`heat-year-${year}`}>
                  <span>{year}</span>
                  <span className="heat-year-total" style={tint(percent)}>
                    {signed(percent)}
                    {count < 12 && <small> {t('monthsShort', { count })}</small>}
                  </span>
                </h3>
                <ol className="heat-months">
                  {monthNames.map((label, i) => {
                    const value = byMonth.get(`${year}-${String(i + 1).padStart(2, '0')}`);
                    return (
                      <li
                        key={label}
                        className={value === undefined ? 'heat-empty' : undefined}
                        style={value === undefined ? undefined : tint(value)}
                        aria-label={
                          value === undefined
                            ? t('noData', { month: label, year })
                            : `${label} ${year}: ${signed(value)}`
                        }
                      >
                        <span aria-hidden>{label}</span>
                        <strong aria-hidden>{value === undefined ? '' : formatNumber(value)}</strong>
                      </li>
                    );
                  })}
                </ol>
              </div>
            ))}
          </div>
        ) : (
          <ScrollTable label={t('style')} className="heatmap-wrap">
            <table className="heatmap">
              <thead>
                <tr>
                  <th scope="col">{t('year')}</th>
                  {monthNames.map(m => (
                    <th scope="col" key={m}>
                      {m}
                    </th>
                  ))}
                  <th scope="col">{t('year')}</th>
                </tr>
              </thead>
              <tbody>
                {years.map(({ year, percent, months: count }) => (
                  <tr key={year}>
                    <th scope="row">{year}</th>
                    {monthNames.map((label, i) => {
                      const value = byMonth.get(`${year}-${String(i + 1).padStart(2, '0')}`);
                      return value === undefined ? (
                        <td key={label} className="heat-empty" aria-label={t('noData', { month: label, year })} />
                      ) : (
                        <td key={label} style={tint(value)} title={`${label} ${year}: ${signed(value)}`}>
                          {formatNumber(value)}
                        </td>
                      );
                    })}
                    <td
                      className="year-total"
                      style={tint(percent)}
                      title={count < 12 ? t('months', { count }) : undefined}
                    >
                      {signed(percent)}
                      {count < 12 && <small> {t('monthsShort', { count })}</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollTable>
        )}
        {/* Why each is left out is said once, under Performance; here only which. */}
        {leftOut.length > 0 && (
          <p className="form-hint">{tp('leftOutNames', { names: data.excluded.map(e => e.name).join(', ') })}</p>
        )}
      </Card>
      {rolling.length >= 6 && (
        <Card title={t('rollingTitle')} notes={[t('rollingNote')]}>
          <LinesChart
            series={[
              { key: 'rolling', label: t('rolling'), color: 'var(--data)', values: rolling.map(r => r.percent) },
            ]}
            labels={rolling.map(r => monthYear(r.month))}
            dates={rolling.map(r => `${r.month}-28`)}
            format={signed}
            floor={null}
          />
        </Card>
      )}
    </>
  );
}
