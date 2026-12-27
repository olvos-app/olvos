// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The retirement calculator: whether the plan lasts, its range by age, and money locked until a later year.
import '../../i18n/text/planning';

import { type ReactNode, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { lifeEventsForPlan } from '../../../shared/planning/lifeevents.mjs';
import { lockedProjection } from '../../../shared/planning/planning.mjs';
import { fireLevels, retirementPlan, savingNeeded, stressTest } from '../../../shared/planning/retirement.mjs';
import { useModel } from '../../app/useModel';
import {
  lockedRateKey,
  type PlanEvent,
  type PlanFieldKey,
  type PlanValues,
  retirementInput,
} from '../../app/usePlanning';
import { usePhone } from '../../app/useWide';
import { Plot } from '../../components/charts/Plot';
import { AccountAvatar } from '../../components/identity/Avatar';
import { ComparePlans } from '../../components/planning/ComparePlans';
import { FireLevels } from '../../components/planning/FireLevels';
import { LifeEvents, useLifeEvents } from '../../components/planning/LifeEvents';
import { PastMarkets } from '../../components/planning/PastMarkets';
import { Held } from '../../components/ui/Held';
import { PhoneRows } from '../../components/ui/PhoneRows';
import { ScrollTable } from '../../components/ui/ScrollTable';
import { Steady } from '../../components/ui/Steady';
import { Card, ReadFailed, Stat, Switch } from '../../components/ui/ui';
import type { Account } from '../../types';
import { Assumptions, caseLabel, CASES, heldFrom, Layout, needs, RESULT_MAX, type ToolProps } from './shared';

type LockedMoney = { account: Account; value: number };

export function Retirement({
  v: known,
  field,
  actions,
  hint,
  saveHint,
  format: shown,
  events,
  locked,
  setValue,
  unknown = [],
  waiting,
  ageExample = false,
}: ToolProps & {
  events: PlanEvent[];
  locked: LockedMoney[];
  setValue: (key: PlanFieldKey, value: number) => void;
  /** No age entered yet: the one used is a placeholder. */
  ageExample?: boolean;
}) {
  const { t } = useTranslation('planning');
  const model = useModel();
  const life = useLifeEvents();
  const thisYear = new Date().getFullYear();
  const fromLife = lifeEventsForPlan(life.events ?? [], {
    age: Math.round(known.age),
    thisYear,
    convert: (amount: number, currency?: string) => (currency ? model.value(String(amount), currency) : null),
  });
  const { reading, v, format } = heldFrom({ v: known, unknown, waiting, format: shown }, ['start', 'monthly', 'spend']);
  const hold = (label: string, node: ReactNode) => (reading ? <Held label={label}>{node}</Held> : node);
  const inputFrom = (from: PlanValues) => ({
    ...retirementInput(from, locked),
    events: [...events, ...fromLife.events],
    pauses: fromLife.pauses,
  });
  const input = inputFrom(v);
  // Spending or saving with nothing known yet: the outcome waits for the number.
  const missing = reading || input.monthlySpend <= 0 || unknown.includes('spend') || unknown.includes('monthly');
  const askFor = needs(
    t,
    waiting,
    input.monthlySpend <= 0 || unknown.includes('spend') ? t('retirement.enterSpending') : t('retirement.enterSaved'),
  );
  const savingUnknown = reading || unknown.includes('monthly');
  const key = JSON.stringify([input, v.volatility, v.rateLow, v.rateHigh]);
  const { plan, stress, extra, levels, outcomes } = useMemo(
    () => ({
      plan: retirementPlan(input),
      stress: stressTest(input, { volatilityPercent: v.volatility }),
      extra: savingNeeded(input),
      levels: fireLevels(input),
      outcomes: CASES.map(c => ({ ...c, plan: retirementPlan({ ...input, returnPercent: v[c.key] }) })),
    }),
    [key], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // As in Growth: assumptions that compound past any real amount show no figures, never unreadable ones.
  const beyond = [plan, ...outcomes.map(o => o.plan)].some(
    p => !(Math.abs(p.atRetirement) <= RESULT_MAX) || p.rows.some(r => !(Math.abs(r.balance) <= RESULT_MAX)),
  );
  const percent = Math.round(stress.success * 100);
  const endsFirst = input.endAge < (input.partner ? plan.allRetiredAge : input.retireAge);
  return (
    <Layout
      summary={[
        t(ageExample ? 'summary.ageExample' : 'summary.age', { age: v.age }),
        t('summary.retireAt', { age: v.retireAge }),
        ...(reading || !unknown.includes('spend')
          ? [t('summary.spend', { amount: reading ? '…' : format(v.spend) })]
          : []),
      ]}
      form={
        <>
          {field('age', t('fields.age'))}
          {field('retireAge', t('fields.retireAge'))}
          {field('endAge', t('fields.endAge'))}
          {field('start', t('fields.invested'), locked.length ? t('fields.investedLocked') : hint)}
          {field('monthly', t('fields.saved'), saveHint)}
          {field('spend', t('fields.spend'), hint && t('fields.spendHint'))}
          {field('other', t('fields.other'))}
          <div className="plan-couple">
            <Switch
              label={t('fields.couple')}
              checked={v.couple === 1}
              onChange={on => setValue('couple', on ? 1 : 0)}
            />
            <span>
              {t('fields.couple')}
              <small>{t('fields.coupleHint')}</small>
            </span>
          </div>
          {v.couple === 1 && (
            <>
              {field('partnerAge', t('fields.partnerAge'))}
              {field('partnerRetireAge', t('fields.partnerRetireAge'))}
              {field('partnerSaved', t('fields.partnerSaved'))}
              {field('partnerOther', t('fields.partnerOther'))}
            </>
          )}
          <Assumptions
            values={[
              t('retirement.chips.rate', { rate: v.rate }),
              t('retirement.chips.inflation', { rate: v.inflation }),
              t('retirement.chips.withdrawal', { rate: v.withdrawal }),
              t('retirement.chips.volatility', { rate: v.volatility }),
            ]}
          >
            {field('rate', caseLabel('rate', t('fields.rate')))}
            {field('rateLow', caseLabel('rateLow', t('fields.rateLow')))}
            {field('rateHigh', caseLabel('rateHigh', t('fields.rateHigh')))}
            {field('inflation', t('fields.inflation'))}
            {field('raise', t('fields.raise'), t('fields.raiseLevel'))}
            {field('withdrawal', t('fields.withdrawal'), t('fields.withdrawalHint'))}
            {field('volatility', t('fields.volatility'), t('fields.volatilityHint'))}
            {field('lean', t('fields.lean'), t('fields.leanHint'))}
            {field('partTime', t('fields.partTime'), t('fields.partTimeHint'))}
          </Assumptions>
          {actions}
        </>
      }
    >
      {beyond ? (
        <p className="chart-empty">{t('growth.beyond')}</p>
      ) : (
        // The answers alone are the first child: Layout puts the folded inputs right after it.
        <>
          {/* Until an age is entered the answers use a placeholder one, and say so beside them. */}
          {ageExample && <p className="form-hint plan-example">{t('retirement.exampleAge', { age: v.age })}</p>}
          <div className="stats answer">
            {missing ? (
              <Stat className="stat-answer" label={t('retirement.works')} value="—" hint={askFor} />
            ) : (
              <Stat
                className="stat-answer"
                label={t('retirement.works')}
                value={
                  plan.runsOutAge === null
                    ? t(percent >= 85 ? 'retirement.onTrack' : 'retirement.onAverage')
                    : plan.lockedGap
                      ? t('retirement.gap', plan.lockedGap)
                      : t('retirement.runsOut', { age: plan.runsOutAge })
                }
                tone={plan.runsOutAge === null ? (percent >= 85 ? 'positive' : undefined) : 'negative'}
                hint={
                  plan.runsOutAge === null
                    ? percent >= 85
                      ? t('retirement.lasts', { age: input.endAge })
                      : t('retirement.badRun')
                    : plan.lockedGap && !extra
                      ? t('retirement.gapHint', { age: plan.lockedGap.until })
                      : extra
                        ? t('retirement.saveMore', { amount: format(extra) })
                        : t('retirement.later')
                }
              />
            )}
            {/* A plan that ends before retiring has no balance at retirement: its last year's is shown, at its own age. */}
            <Stat
              label={
                endsFirst
                  ? t('retirement.at', { age: input.endAge })
                  : input.partner
                    ? t('retirement.atBoth', { age: plan.allRetiredAge })
                    : t('retirement.at', { age: input.retireAge })
              }
              value={savingUnknown ? '—' : format(plan.atRetirement)}
              hint={
                savingUnknown
                  ? needs(t, waiting, t('retirement.enterSaved'))
                  : endsFirst
                    ? t('retirement.endsFirst', { age: input.endAge })
                    : t('retirement.supports', { amount: format(plan.sustainableMonthly) })
              }
            />
            {/* Without spending to cover, a chance of lasting means nothing: it waits for the number. */}
            {missing ? (
              <Stat label={t('retirement.chance')} info={t('retirement.chanceInfo')} value="—" hint={askFor} />
            ) : (
              <Stat
                label={t('retirement.chance')}
                info={t('retirement.chanceInfo')}
                value={`${percent}%`}
                tone={percent >= 85 ? 'positive' : percent < 60 ? 'negative' : undefined}
                hint={t('retirement.chanceHint', { age: input.endAge })}
              />
            )}
          </div>
        </>
      )}
      {!beyond && (
        <>
          {events.length > 0 && (
            <p className="form-hint">
              {t('retirement.includes', {
                events: events
                  .map(e => t('retirement.event', { name: e.name, amount: format(e.cost), age: e.age }))
                  .join(', '),
              })}
            </p>
          )}
          <Card title={t('retirement.byAge')} notes={[t('retirement.byAgeNote')]}>
            {savingUnknown && !reading ? (
              <p className="chart-empty">{needs(t, waiting, t('retirement.enterSaved'))}</p>
            ) : (
              hold(
                t('retirement.byAge'),
                <BandChart
                  bands={stress.bands}
                  format={format}
                  marks={(life.events ?? [])
                    .filter(e => e.year + e.years - 1 >= thisYear)
                    .map(e => ({ age: Math.max(input.age, input.age + e.year - thisYear), label: e.name }))}
                />,
              )
            )}
          </Card>
          {!life.failed && (
            <Steady id="planning-life">
              <LifeEvents events={life.events} age={v.age} onChange={life.setEvents} />
            </Steady>
          )}
          {life.failed && (
            <Card title={t('life.title')}>
              <ReadFailed what={t('life.readWhat')} failed={life.failed} onRetry={life.retry} />
            </Card>
          )}
          {/* Independence levels and the cases below all measure against spending: without it they would only ask
              for the number again, which the answers above already do. */}
          {(reading || !missing) && (
            <Card title={t('retirement.fire')} notes={[t('retirement.fireNote')]}>
              {hold(
                t('retirement.fire'),
                <FireLevels levels={levels} age={input.age} spending={input.monthlySpend} format={format} />,
              )}
            </Card>
          )}
          {locked.length > 0 && <LockedCard locked={locked} v={v} age={input.age} format={format} field={field} />}
          {(reading || (input.monthlySpend > 0 && !savingUnknown)) && (
            <PastMarkets input={input} chance={missing ? null : stress.success} reading={reading} />
          )}
          <ComparePlans
            input={inputFrom(known)}
            v={known}
            field={field}
            setValue={setValue}
            format={shown}
            reading={reading}
          />
          {(reading || !missing) && (
            <Card title={t('retirement.differ')}>
              {hold(
                t('retirement.differ'),
                // Scrolls sideways on a narrow screen: the box takes focus so a keyboard can scroll it too.
                <ScrollTable label={t('retirement.differ')}>
                  <table className="differ-table">
                    <thead>
                      <tr>
                        <th>{t('retirement.case')}</th>
                        <th className="right">{t('retirement.at', { age: input.retireAge })}</th>
                        <th className="right">{t('retirement.fullFire')}</th>
                        <th className="right">{t('retirement.lastsTo', { age: input.endAge })}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {outcomes.map(c => (
                        <tr key={c.key}>
                          <td>
                            {t(`cases.${c.key}`)}, {v[c.key]}%
                          </td>
                          <td className="right num" data-label={t('retirement.at', { age: input.retireAge })}>
                            {format(c.plan.atRetirement)}
                          </td>
                          <td className="right" data-label={t('retirement.fullFire')}>
                            {c.plan.fireAge === null ? '—' : t('retirement.age', { age: c.plan.fireAge })}
                          </td>
                          <td className="right" data-label={t('retirement.lastsTo', { age: input.endAge })}>
                            {c.plan.runsOutAge === null
                              ? t('retirement.yes')
                              : c.plan.lockedGap
                                ? t('retirement.gap', c.plan.lockedGap)
                                : t('retirement.runsOut', { age: c.plan.runsOutAge })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ScrollTable>,
              )}
            </Card>
          )}
        </>
      )}
    </Layout>
  );
}

/** Pensions and other locked money: kept apart from what's spendable, with what each reaches by its access year. */
function LockedCard({
  locked,
  v,
  age,
  format,
  field,
}: {
  locked: LockedMoney[];
  v: PlanValues;
  age: number;
  format: (n: number) => string;
  field: ToolProps['field'];
}) {
  const { t } = useTranslation('planning');
  const thisYear = new Date().getFullYear();
  const phone = usePhone();
  const ahead = (account: Account, value: number) => {
    const years = (account.lockedUntil ?? thisYear) - thisYear;
    const own = v[lockedRateKey(account.id)];
    const worth = lockedProjection({ value, years, returnPercent: own ?? v.rate, inflationPercent: v.inflation });
    return { years, own, worth };
  };
  return (
    <Card title={t('locked.title')} notes={[t('locked.note')]}>
      {phone ? (
        <PhoneRows
          label={t('locked.title')}
          rows={locked.map(({ account, value }) => {
            const { years, own, worth } = ahead(account, value);
            return {
              key: account.id,
              mark: <AccountAvatar account={account} size={32} />,
              name: account.name,
              detail: `${t('locked.opens')} ${account.lockedUntil}, ${t('locked.age', { age: age + years })}`,
              value: format(worth.future),
              note: t('locked.worth'),
              facts: [
                { label: t('locked.today'), value: format(value) },
                {
                  label: t('locked.return'),
                  value: `${own ?? v.rate}%, ${t(own === undefined ? 'locked.plans' : 'locked.own')}`,
                },
                { label: t('locked.inTodaysMoney'), value: format(worth.today) },
              ],
            };
          })}
        />
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('locked.account')}</th>
                <th className="right">{t('locked.today')}</th>
                <th className="right">{t('locked.opens')}</th>
                <th className="right">{t('locked.return')}</th>
                <th className="right">{t('locked.worth')}</th>
              </tr>
            </thead>
            <tbody>
              {locked.map(({ account, value }) => {
                const { years, own, worth } = ahead(account, value);
                return (
                  <tr key={account.id}>
                    <td>{account.name}</td>
                    <td className="right num">{format(value)}</td>
                    <td className="right">
                      {account.lockedUntil}
                      <small className="muted plan-today">{t('locked.age', { age: age + years })}</small>
                    </td>
                    <td className="right">
                      {own ?? v.rate}%
                      <small className="muted plan-today">{t(own === undefined ? 'locked.plans' : 'locked.own')}</small>
                    </td>
                    <td className="right num">
                      {format(worth.future)}
                      <small className="muted plan-today">{t('locked.inToday', { amount: format(worth.today) })}</small>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="quick-fields locked-fields">
        {locked.map(({ account }) =>
          field(
            lockedRateKey(account.id),
            t('fields.lockedRate', { name: account.name }),
            t('fields.lockedRateHint'),
            v.rate,
          ),
        )}
      </div>
    </Card>
  );
}

/** How far above the median's highest point the axis goes when the band reaches much higher. */
const CEILING = 1.6;

/** Median line inside a low–high band, by age. */
function BandChart({
  bands,
  format,
  marks = [],
}: {
  bands: { age: number; low: number; median: number; high: number }[];
  format: (n: number) => string;
  /** Life events by the age they start at. */
  marks?: { age: number; label: string }[];
}) {
  const { t } = useTranslation('planning');
  const first = bands[0]?.age ?? 0,
    last = bands.at(-1)?.age ?? first;
  // Nothing invested and nothing saved: a flat line at zero says nothing, so the chart asks for the numbers instead.
  const empty = bands.every(b => b.high <= 0);
  if (empty) return <p className="chart-empty">{t('retirement.byAgeEmpty')}</p>;
  // When the best scenarios reach far above the median, the axis stops a little above it and the band runs off the
  // chart (noted under it) rather than flattening the line.
  const medianTop = Math.max(...bands.map(b => b.median));
  const bandTop = Math.max(...bands.map(b => b.high));
  const ceiling = medianTop > 0 && bandTop > medianTop * CEILING ? medianTop * CEILING : null;
  return (
    <>
      <Plot
        projected
        label={t('retirement.range')}
        height={240}
        floor={0}
        ceiling={ceiling}
        format={format}
        positions={bands.map(b => (b.age - first) / Math.max(1, last - first))}
        labels={bands.map(b => t('retirement.age', { age: b.age }))}
        series={[
          { key: 'median', label: t('retirement.median'), color: 'var(--chart-1)', values: bands.map(b => b.median) },
          {
            key: 'low',
            label: t('retirement.low'),
            color: 'var(--chart-2)',
            values: bands.map(b => b.low),
            hidden: true,
          },
          {
            key: 'high',
            label: t('retirement.high'),
            color: 'var(--chart-3)',
            values: bands.map(b => b.high),
            hidden: true,
          },
        ]}
        range={{ lower: 'low', upper: 'high' }}
        marks={marks
          .map(m => ({ index: m.age - first, label: m.label }))
          .filter(m => m.index >= 0 && m.index < bands.length)}
        marksLabel={t('life.title')}
      />
      {ceiling !== null && <p className="form-hint">{t('retirement.byAgeAbove', { amount: format(bandTop) })}</p>}
    </>
  );
}
