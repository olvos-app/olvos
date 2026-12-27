// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The growth calculator: what regular saving becomes at three returns, and a return worked out from your holdings.
import '../../i18n/text/planning';

import { type ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { compoundGrowth, weightedReturn } from '../../../shared/planning/planning.mjs';
import { usePreferences } from '../../app/preferences';
import { planField } from '../../app/usePlanning';
import { LinesChart } from '../../components/charts/LinesChart';
import { MiniRing } from '../../components/charts/Mini';
import { SavedPlan } from '../../components/planning/SavedPlan';
import { Held, HeldText } from '../../components/ui/Held';
import { Button } from '../../components/ui/primitives/button';
import { ScrollTable } from '../../components/ui/ScrollTable';
import { Steady } from '../../components/ui/Steady';
import { Card, Stat, useBarWidth } from '../../components/ui/ui';
import { type Holding, isValued } from '../../lib/investments';
import { toneOf } from '../../lib/numbers.mjs';
import { Assumptions, caseLabel, CASES, Field, heldFrom, Layout, needs, RESULT_MAX, type ToolProps } from './shared';

export function Growth({
  v: known,
  field,
  actions,
  hint,
  saveHint,
  format: shown,
  onRate,
  holdings,
  holdingsRead,
  unknown = [],
  blocked = false,
  waiting,
}: ToolProps & { onRate: (n: number) => void; holdings: Holding[]; holdingsRead: boolean }) {
  const { hidden, shareNumber } = usePreferences();
  const { t } = useTranslation('planning');
  const { reading, v, format } = heldFrom({ v: known, unknown, waiting, format: shown }, ['start', 'monthly']);
  const hold = (label: string, node: ReactNode) => (reading ? <Held label={label}>{node}</Held> : node);
  const cases = useMemo(
    () =>
      CASES.map(c => ({
        ...c,
        label: t(`cases.${c.key}`),
        rate: v[c.key],
        rows: compoundGrowth({
          start: v.start,
          monthly: v.monthly,
          ratePercent: v[c.key],
          years: Math.round(v.years),
          inflationPercent: v.inflation,
          raisePercent: v.raise,
        }),
      })),
    [v.start, v.monthly, v.rate, v.rateLow, v.rateHigh, v.years, v.inflation, v.raise, t], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Assumptions each within their limits can still compound past any real amount (999% for a century, or prices
  // falling 99% a year): no figure is shown then, never an infinite or unreadable one.
  const beyond = cases.some(c =>
    c.rows.some(r => !(Math.abs(r.balance) <= RESULT_MAX && Math.abs(r.real) <= RESULT_MAX)),
  );
  const withheld = reading || unknown.includes('monthly') || beyond;
  const base = cases[1].rows;
  const end = base.at(-1)!;
  // Nothing to start with and nothing added: every case stays at zero, so the chart asks for the numbers instead.
  const nothing = (withheld && !reading) || cases.every(c => c.rows.every(r => r.balance === 0));
  const years = [...new Set([5, 10, end.year])].filter(y => y <= end.year).sort((a, b) => a - b);
  const endHint = [
    t('growth.endAt', { rate: v.rate, amount: format(end.real) }),
    // The worse case beside the answer, unless the cautious return was typed above the base one.
    v.rateLow < v.rate && t('growth.endLow', { rate: v.rateLow, amount: format(cases[0].rows.at(-1)!.balance) }),
  ]
    .filter(Boolean)
    .join(' ');
  const shareHint = (part: number) => {
    if (end.balance <= 0 || (withheld && !reading)) return undefined;
    const words = t('growth.shareOfEnd', { percent: shareNumber(Math.round((part / end.balance) * 100)) });
    return reading ? <HeldText later={words} /> : words;
  };
  const ringOf = (part: number, tone?: 'positive') => {
    if (hidden || end.balance <= 0 || (withheld && !reading)) return undefined;
    const ring = <MiniRing percent={(part / end.balance) * 100} tone={tone} />;
    return reading ? <HeldText later={ring} /> : ring;
  };
  return (
    <Layout
      summary={[
        ...(reading || !unknown.includes('monthly')
          ? [t('summary.monthly', { amount: reading ? '…' : format(v.monthly) })]
          : []),
        t('summary.rate', { rate: v.rate }),
        t('summary.years', { count: Math.round(v.years) }),
      ]}
      form={
        <>
          {field('start', t('fields.start'), hint)}
          {field('monthly', t('fields.monthly'), saveHint)}
          {field('rate', t('fields.rate'))}
          {field('years', t('fields.years'))}
          <Assumptions
            values={[
              t('growth.chips.range', { low: v.rateLow, high: v.rateHigh }),
              t('growth.chips.inflation', { rate: v.inflation }),
              t('growth.chips.raise', { rate: v.raise }),
            ]}
          >
            {field('rateLow', caseLabel('rateLow', t('fields.rateLow')))}
            {field('rateHigh', caseLabel('rateHigh', t('fields.rateHigh')))}
            {field('inflation', t('fields.inflation'))}
            {field('raise', t('fields.raise'), t('fields.raiseHint'))}
          </Assumptions>
          {!holdingsRead && (
            <Held label={t('holdings.summary')}>
              <details className="plan-assumptions">
                <summary>
                  {t('holdings.summary')}
                  <span className="assumption-chips">
                    <span className="chip">{t('holdings.blended', { rate: 0 })}</span>
                  </span>
                </summary>
              </details>
            </Held>
          )}
          {holdingsRead && holdings.length > 0 && (
            <ReturnFromHoldings holdings={holdings} rate={v.rate} onRate={onRate} />
          )}
          {actions}
        </>
      }
    >
      <div className="stats answer">
        {/* Each tool's first figure is its answer, on the filled panel. */}
        <Stat
          className="stat-answer"
          label={t('growth.end')}
          value={withheld ? '—' : format(end.balance)}
          hint={
            beyond ? (
              t('growth.beyond')
            ) : reading ? (
              <HeldText later={endHint}>{needs(t, waiting, '')}</HeldText>
            ) : withheld ? (
              needs(t, waiting, t('retirement.enterSaved'))
            ) : (
              endHint
            )
          }
        />
        {/* Each part's share of the end balance, drawn round: what you put in beside what growth added. */}
        <Stat
          label={t('growth.putIn')}
          value={withheld ? '—' : format(end.contributed)}
          hint={shareHint(end.contributed)}
          visual={ringOf(end.contributed)}
        />
        <Stat
          label={t('growth.growth')}
          value={withheld ? '—' : format(end.growth)}
          tone={withheld ? undefined : toneOf(end.growth)}
          hint={end.growth > 0 ? shareHint(end.growth) : undefined}
          visual={end.growth > 0 ? ringOf(end.growth, 'positive') : undefined}
        />
      </div>
      <Steady id="planning-saved">
        <SavedPlan
          v={known}
          format={shown}
          blocked={blocked || reading || Boolean(waiting && unknown.includes('monthly'))}
        />
      </Steady>
      <Card title={t('growth.chart')} notes={[t('growth.chartNote')]}>
        {nothing ? (
          <p className="chart-empty">
            {beyond ? t('growth.beyond') : needs(t, withheld ? waiting : null, t('growth.empty'))}
          </p>
        ) : (
          hold(
            t('growth.chart'),
            <LinesChart
              projected
              series={cases.map(c => ({ ...c, values: c.rows.map(r => r.balance) }))}
              format={format}
              labels={cases[0]?.rows.map(r => t('growth.year', { year: r.year }))}
            />,
          )
        )}
      </Card>
      {/* A table of zeros says no more than the note above it. */}
      {!nothing && (
        <Card title={t('growth.byYear')}>
          {hold(
            t('growth.byYear'),
            // A long schedule scrolls inside the card; the box takes focus so a keyboard can scroll it too.
            <div className="plan-years-box">
              <ScrollTable label={t('growth.byYear')} className="plan-years-wrap">
                <table className="plan-years">
                  <caption className="plan-years-caption">{t('growth.todayCaption')}</caption>
                  <thead>
                    <tr>
                      <th>{t('growth.after')}</th>
                      {cases.map(c => (
                        <th className="right" key={c.key}>
                          {c.label}
                          <span className="plan-rate">
                            <span className="plan-rate-dot">, </span>
                            {c.rate}%
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {years.map(y => (
                      <tr key={y}>
                        <td>{t('growth.afterYears', { count: y })}</td>
                        {cases.map(c => (
                          <td className="right num" key={c.key}>
                            {format(c.rows[y].balance)}
                            <small className="muted plan-today">
                              {t('growth.today', { amount: format(c.rows[y].real) })}
                            </small>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollTable>
              {/* On a phone the three cases sit one under another per year, so none hides off to the side. */}
              <div className="plan-years-list">
                {years.map(y => (
                  <section key={y}>
                    <h3>{t('growth.afterYears', { count: y })}</h3>
                    <dl>
                      {cases.map(c => (
                        <div key={c.key}>
                          <dt>
                            {c.label}, {c.rate}%
                          </dt>
                          <dd className="num">
                            {format(c.rows[y].balance)}
                            <small className="muted">{t('growth.today', { amount: format(c.rows[y].real) })}</small>
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                ))}
                <p className="muted">{t('growth.todayCaption')}</p>
              </div>
            </div>,
          )}
        </Card>
      )}
    </Layout>
  );
}

/** How many holdings get a return of their own to edit; the rest count at the base return. */
const LISTED = 8;

/** Work out the base return from what you hold: a return per holding, weighted by value. */
function ReturnFromHoldings({
  holdings,
  rate,
  onRate,
}: {
  holdings: Holding[];
  rate: number;
  onRate: (n: number) => void;
}) {
  const barWidth = useBarWidth();
  const { shareNumber } = usePreferences();
  const { t } = useTranslation('planning');
  const [returns, setReturns] = useState<Record<string, number>>({});
  // Every valued holding counts, the ones past the list at the base return; only the largest are listed to edit.
  const valued = holdings.filter(isValued);
  const atCost = valued.filter(h => h.atCost).length;
  const listed = holdings.slice(0, LISTED);
  const blended = weightedReturn(valued.map(h => ({ value: h.value, returnPercent: returns[h.key] ?? rate })));
  const rounded = Math.round(blended * 10) / 10;
  const total = valued.reduce((sum, h) => sum + h.value, 0);
  const unvalued = holdings.length - valued.length;
  const unlisted = valued.filter(h => !listed.includes(h)).length;
  // A blend needs value to weigh by: holdings known to be worth nothing give no basis, so no return is offered.
  const weighable = total > 0;
  return (
    <details className="plan-assumptions">
      <summary>
        {t('holdings.summary')}
        <span className="assumption-chips">
          {weighable && <span className="chip">{t('holdings.blended', { rate: rounded })}</span>}
        </span>
      </summary>
      {/* Each holding's share sets how much its return counts, so the share is drawn beside it. */}
      <ul className="holding-returns">
        {listed.map(h => {
          const share = total && h.value !== null ? (h.value / total) * 100 : 0;
          return (
            <li key={h.key}>
              <span className="holding-return-name">
                <strong>{h.symbol || h.name}</strong>
                <small className="num">
                  {h.value === null
                    ? t('holdings.valueUnknown')
                    : t('holdings.share', { share: shareNumber(Math.round(share)) })}
                </small>
              </span>
              <span className="holding-return-bar" aria-hidden>
                <i style={{ width: barWidth(share, 100) }} />
              </span>
              <Field
                label={<span className="sr-only">{t('holdings.return', { name: h.symbol || h.name })}</span>}
                value={returns[h.key] ?? rate}
                min={planField('rate').min}
                max={planField('rate').max}
                suffix="%"
                onChange={n => setReturns({ ...returns, [h.key]: n })}
              />
            </li>
          );
        })}
      </ul>
      {unlisted > 0 && <p className="hint">{t('holdings.unlisted', { count: unlisted, rate })}</p>}
      {unvalued > 0 && <p className="hint">{t('holdings.unvaluedLeftOut', { count: unvalued })}</p>}
      {/* Weighed at what was paid: the blend counts them at the buy's value, and says so. */}
      {atCost > 0 && <p className="hint">{t('holdings.atCostWeighed', { count: atCost })}</p>}
      {valued.length > 0 && !weighable && <p className="hint">{t('holdings.nothingToWeigh')}</p>}
      {/* With nothing valued there is nothing to weigh, so no return is offered as if it came from what you hold. */}
      {weighable && (
        <Button variant="secondary" onClick={() => onRate(rounded)} disabled={rounded === rate}>
          {t('holdings.use', { rate: rounded })}
        </Button>
      )}
    </details>
  );
}
