// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Money in and out over the last months, as paired columns, and what this month kept when the panel shows another period.
import '../../../i18n/text/overview';

import { ArrowLeftRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { daysInMonth, localDate, shiftMonth } from '../../../../shared/core/period.mjs';
import { useData } from '../../../app/data';
import { usePreferences } from '../../../app/preferences';
import { MonthBars } from '../../../components/charts/MonthBars';
import { monthShort, monthYear } from '../../../lib/dates';
import { useFlowMonths } from '../useFlowMonths';
import { type WidgetDefinition } from './index';
import { Head, PAGE, type WidgetProps } from './shared';

function MoneyFlowWidget({ options }: WidgetProps) {
  const { t } = useTranslation('overview');
  const { format } = usePreferences();
  const { data, failed, retry } = useFlowMonths();
  const count = Number(options?.months ?? 12);
  // Until they are read, the months they will be for: the chart's frame holds its room with empty columns.
  const loading = data === null;
  const recent = (
    data ??
    Array.from({ length: count }, (_, i) => ({
      month: shiftMonth(localDate().slice(0, 7), i + 1 - count),
      income: null,
      spending: null,
    }))
  ).slice(-count);
  // Months before the first payment are before the history starts, not months of nothing: the chart starts there. A
  // month whose figures are unknown (a payment no rate converts) has payments, so it stays, drawn as unknown.
  const paid = (m: { income: number | null; spending: number | null }) => m.income !== 0 || m.spending !== 0;
  const first = recent.findIndex(paid);
  const shown = first < 0 ? recent : recent.slice(first);
  const last = shown.at(-1);
  // A month with a payment no rate converts has no known total: it says so rather than read as smaller.
  const kept = last && last.income !== null && last.spending !== null ? last.income - last.spending : null;
  const any = shown.some(paid);
  // The panel above already says what was kept in the period it shows: not twice for the same month.
  const { period } = useData();
  const above =
    last !== undefined &&
    period.start === `${last.month}-01` &&
    period.end === `${last.month}-${String(daysInMonth(last.month)).padStart(2, '0')}`;
  return (
    <>
      <Head
        title={t('moneyFlow.title')}
        subtitle={
          kept === null || !any || above
            ? undefined
            : kept >= 0
              ? t('moneyFlow.kept', { amount: format(kept) })
              : t('moneyFlow.over', { amount: format(-kept) })
        }
        loading={loading && !failed && !above}
        failed={failed && !data ? { what: t('moneyFlow.readWhat'), retry } : undefined}
        to={PAGE.cashFlow}
        label={t('cashflow.month')}
      />
      <div className="card-body">
        {failed && !data ? null : any ? (
          <MonthBars
            loading={loading}
            label={t('moneyFlow.title')}
            styles={['columns', 'table']}
            format={format}
            legend={
              <p className="legend-inline">
                <span className="dot in" /> {t('cashflow.in')} <span className="dot out" /> {t('cashflow.out')}
              </p>
            }
            months={shown.map(m => ({
              id: m.month,
              short: monthShort(m.month),
              long: monthYear(m.month),
              bars: [
                { label: t('cashflow.in'), value: m.income, tone: 'up' },
                { label: t('cashflow.out'), value: m.spending, tone: 'down' },
              ],
            }))}
          />
        ) : (
          <p className="widget-none">{t('cashflow.none')}</p>
        )}
      </div>
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'moneyFlow',
  icon: ArrowLeftRight,
  component: MoneyFlowWidget,
  w: 6,
  h: 10,
  options: [{ key: 'months', default: '12', choices: ['6', '12'] }],
  page: PAGE.cashFlow,
};
