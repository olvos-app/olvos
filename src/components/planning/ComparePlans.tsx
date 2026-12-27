// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Two retirement plans side by side: the plan above and one with a few numbers changed; everything else is shared.
import '../../i18n/text/planning';

import { ChevronRight } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { retirementPlan, stressTest } from '../../../shared/planning/retirement.mjs';
import { useRoute } from '../../app/router';
import type { PlanFieldKey, PlanValues } from '../../app/usePlanning';
import { formatPercent } from '../../lib/numbers.mjs';
import { LinesChart } from '../charts/LinesChart';
import { Held } from '../ui/Held';
import { Button } from '../ui/primitives/button';
import { Card } from '../ui/ui';

type Input = Parameters<typeof retirementPlan>[0];

export function ComparePlans({
  input,
  v,
  field,
  setValue,
  format,
  reading,
}: {
  /** The plan's own numbers are still being read: the comparison keeps its room until they are known. */
  reading: boolean;
  input: Input;
  v: PlanValues;
  field: (key: PlanFieldKey, label: ReactNode, hint?: string, fallback?: number) => ReactNode;
  setValue: (key: PlanFieldKey, value: number) => void;
  format: (n: number) => string;
}) {
  const { t } = useTranslation('planning');
  const { navigate } = useRoute();
  const on = v.compare === 1;
  const other: Input = {
    ...input,
    retireAge: Math.round(v.bRetireAge ?? input.retireAge),
    monthlySaving: v.bMonthly ?? input.monthlySaving,
    monthlySpend: v.bSpend ?? input.monthlySpend,
    returnPercent: v.bRate ?? input.returnPercent,
  };
  const key = JSON.stringify([input, other, v.volatility, on]);
  const result = useMemo(() => {
    if (!on) return null;
    const run = (x: Input) => ({ plan: retirementPlan(x), stress: stressTest(x, { volatilityPercent: v.volatility }) });
    return { mine: run(input), theirs: run(other) };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` holds both plans’ inputs
  }, [key]);
  const lasts = (p: ReturnType<typeof retirementPlan>, endAge: number) =>
    p.runsOutAge === null
      ? t('retirement.lastsTo', { age: endAge })
      : p.lockedGap
        ? t('retirement.gap', p.lockedGap)
        : t('retirement.runsOut', { age: p.runsOutAge });
  const hold = (node: ReactNode) => (reading ? <Held label={t('compare.title')}>{node}</Held> : node);
  const ages = result ? result.mine.plan.rows.map(r => r.age) : [];
  return (
    <Card
      title={t('compare.title')}
      notes={[t('compare.subtitle'), on && result ? t('compare.note') : null]}
      action={
        on ? (
          <button className="text-button" onClick={() => setValue('compare', 0)}>
            {t('compare.stop')}
          </button>
        ) : undefined
      }
    >
      {!on || !result ? (
        <div className="compare-start">
          <Button variant="secondary" onClick={() => setValue('compare', 1)}>
            {t('compare.start')}
          </Button>
          <button type="button" className="text-button" onClick={() => navigate('planning', 'compare')}>
            {t('compareSaved.open')} <ChevronRight size={14} aria-hidden="true" />
          </button>
        </div>
      ) : (
        <div className="stack">
          <div className="compare-fields">
            {field('bRetireAge', t('fields.retireAge'), undefined, input.retireAge)}
            {field('bMonthly', t('fields.saved'), undefined, input.monthlySaving)}
            {field('bSpend', t('fields.spend'), undefined, input.monthlySpend)}
            {field('bRate', t('fields.rate'), undefined, input.returnPercent)}
          </div>
          {hold(
            <div className="table-wrap">
              <table className="compare-table">
                <thead>
                  <tr>
                    <th />
                    <th className="right">{t('compare.yours')}</th>
                    <th className="right">{t('compare.other')}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">{t('compare.retireAt')}</th>
                    <td className="right num">{input.retireAge}</td>
                    <td className="right num">{other.retireAge}</td>
                  </tr>
                  <tr>
                    <th scope="row">{t('compare.atRetirement')}</th>
                    <td className="right num">{format(result.mine.plan.atRetirement)}</td>
                    <td className="right num">{format(result.theirs.plan.atRetirement)}</td>
                  </tr>
                  <tr>
                    <th scope="row">{t('compare.supports')}</th>
                    <td className="right num">{format(result.mine.plan.sustainableMonthly)}</td>
                    <td className="right num">{format(result.theirs.plan.sustainableMonthly)}</td>
                  </tr>
                  <tr>
                    <th scope="row">{t('compare.lasts')}</th>
                    <td className="right">{lasts(result.mine.plan, input.endAge)}</td>
                    <td className="right">{lasts(result.theirs.plan, other.endAge)}</td>
                  </tr>
                  <tr>
                    <th scope="row">{t('retirement.chance')}</th>
                    <td className="right num">{formatPercent(result.mine.stress.success * 100, 0)}</td>
                    <td className="right num">{formatPercent(result.theirs.stress.success * 100, 0)}</td>
                  </tr>
                  <tr>
                    <th scope="row">{t('retirement.fullFire')}</th>
                    <td className="right">
                      {result.mine.plan.fireAge === null ? '—' : t('retirement.age', { age: result.mine.plan.fireAge })}
                    </td>
                    <td className="right">
                      {result.theirs.plan.fireAge === null
                        ? '—'
                        : t('retirement.age', { age: result.theirs.plan.fireAge })}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>,
          )}
          {hold(
            <LinesChart
              projected
              format={format}
              labels={ages.map(age => t('retirement.age', { age }))}
              series={[
                {
                  key: 'yours',
                  label: t('compare.yours'),
                  color: 'var(--data)',
                  values: result.mine.plan.rows.map(r => r.balance),
                },
                {
                  key: 'other',
                  label: t('compare.other'),
                  color: 'var(--chart-3)',
                  dashed: true,
                  values: result.theirs.plan.rows.map(r => r.balance),
                },
              ]}
            />,
          )}
        </div>
      )}
    </Card>
  );
}
