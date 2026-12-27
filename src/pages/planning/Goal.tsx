// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The savings goal calculator: when it is reached, what its deadline needs, and the way there.
import '../../i18n/text/planning';

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { savingsGoal, savingsPath } from '../../../shared/planning/planning.mjs';
import type { PlanValues } from '../../app/usePlanning';
import { LinesChart } from '../../components/charts/LinesChart';
import { Held } from '../../components/ui/Held';
import { Button } from '../../components/ui/primitives/button';
import { Card, Stat } from '../../components/ui/ui';
import { monthsAhead } from '../../lib/dates';
import { duration, heldFrom, Layout, needs, type ToolProps } from './shared';

export function Goal({
  v: known,
  field,
  actions,
  format: shown,
  onTrack,
  tools,
  unknown = [],
  waiting,
}: ToolProps & { onTrack: () => void; tools?: ReactNode }) {
  const { t } = useTranslation('planning');
  const { reading, v, format } = heldFrom({ v: known, unknown, waiting, format: shown }, ['goalSaved', 'monthly']);
  const goal = savingsGoal({
    target: v.target,
    saved: v.goalSaved,
    monthly: v.monthly,
    ratePercent: v.goalRate,
    years: v.goalYears,
  });
  // Without a known saving there is no "at this rate": only what the deadline needs can be told.
  const saving = !reading && (!unknown.includes('monthly') || goal.months === 0);
  return (
    <Layout
      summary={[
        t('summary.goal', { amount: format(v.target) }),
        ...(saving || reading ? [t('summary.monthly', { amount: reading ? '…' : format(v.monthly) })] : []),
        t('summary.years', { count: Math.round(v.goalYears) }),
      ]}
      form={
        <>
          {field('target', t('fields.target'))}
          {field('goalSaved', t('fields.goalSaved'), t('fields.goalSavedHint'))}
          {field('monthly', t('fields.monthly'))}
          {field('goalRate', t('fields.goalRate'))}
          {field('goalYears', t('fields.goalYears'))}
          <Button variant="primary" onClick={onTrack}>
            {t('goal.track')}
          </Button>
          {actions}
        </>
      }
    >
      <div className="stats answer">
        <Stat
          className="stat-answer"
          label={t('goal.reached')}
          value={!saving || goal.months === null ? '—' : duration(t, goal.months)}
          hint={
            !saving
              ? needs(t, waiting, t('retirement.enterSaved'))
              : goal.months === null
                ? t('goal.addMonthly')
                : goal.months
                  ? monthsAhead(goal.months)
                  : t('goal.enough')
          }
        />
        <Stat
          label={t('goal.within', { years: v.goalYears })}
          // What the deadline needs waits for what is set aside already, not for the saving.
          value={
            (reading && unknown.includes('goalSaved')) || goal.monthlyNeeded === null
              ? '—'
              : t('goal.perMonth', { amount: shown(goal.monthlyNeeded) })
          }
        />
      </div>
      {(saving || reading) && <GoalPath v={v} goal={goal} format={format} reading={reading} />}
      {tools}
    </Layout>
  );
}

const MOST_POINTS = 120;

/** The way to the goal month by month: at what is added now, and at what the deadline needs, against the goal. */
function GoalPath({
  v,
  goal,
  format,
  reading,
}: {
  /** The amounts are still being read: these stand in for them and only hold the card's size. */
  reading: boolean;
  v: PlanValues;
  goal: ReturnType<typeof savingsGoal>;
  format: (n: number) => string;
}) {
  const { t } = useTranslation('planning');
  const deadline = Math.round(v.goalYears * 12);
  // As far as the later of the two ends, so both lines are seen arriving; a goal never reached shows the deadline.
  const months = Math.min(600, Math.max(goal.months ?? 0, deadline));
  if (!(v.target > 0) || v.goalSaved >= v.target || months < 1) return null;
  // Long horizons are sampled every few months, always keeping the goal month, the deadline and the last month.
  const step = Math.ceil(months / MOST_POINTS);
  const at = [
    ...new Set([
      ...Array.from({ length: Math.floor(months / step) + 1 }, (_, i) => i * step),
      ...(goal.months !== null && goal.months <= months ? [goal.months] : []),
      ...(deadline > 0 && deadline <= months ? [deadline] : []),
      months,
    ]),
  ].sort((a, b) => a - b);
  // Each line stops where it reaches the goal.
  const pick = (monthly: number) => {
    const path = savingsPath({ saved: v.goalSaved, monthly, ratePercent: v.goalRate, months });
    // Within half a cent counts as there: the deadline's amount comes from a formula, the path from adding up.
    const arrives = at.findIndex(m => path[m] >= v.target - 0.005);
    return at.map((m, i) => (arrives < 0 || i <= arrives ? path[m] : null));
  };
  const needed =
    goal.monthlyNeeded !== null && deadline > 0 && Math.abs(goal.monthlyNeeded - v.monthly) >= 0.5
      ? goal.monthlyNeeded
      : null;
  const reached = goal.months !== null && goal.months <= months ? at.findIndex(m => m >= goal.months!) : -1;
  const chart = (
    <LinesChart
      projected
      label={t('goal.chart')}
      format={format}
      floor={null}
      labels={at.map(m => (m ? monthsAhead(m) : t('goal.now')))}
      marks={reached > 0 ? [{ index: reached, label: t('goal.markReached') }] : undefined}
      marksLabel={t('goal.markReached')}
      series={[
        {
          key: 'now',
          label: t('goal.lineNow', { amount: format(v.monthly) }),
          color: 'var(--data)',
          values: pick(v.monthly),
        },
        ...(needed === null
          ? []
          : [
              {
                key: 'needed',
                label: t('goal.lineNeeded', { amount: format(needed) }),
                color: 'var(--chart-compare)',
                pattern: 'dots' as const,
                values: pick(needed),
              },
            ]),
        {
          key: 'target',
          label: t('goal.lineTarget'),
          color: 'var(--text-2)',
          values: at.map(() => v.target),
          dashed: true,
        },
      ]}
    />
  );
  return (
    <Card title={t('goal.chart')} notes={[t('goal.chartNote')]}>
      {reading ? <Held label={t('goal.chart')}>{chart}</Held> : chart}
    </Card>
  );
}
