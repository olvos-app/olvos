// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// How much net worth changed each month, as bars.
import '../../../i18n/text/overview';

import { BarChart3 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../../app/preferences';
import { MonthBars } from '../../../components/charts/MonthBars';
import { LoadState } from '../../../components/ui/LoadState';
import { monthShort, monthYear } from '../../../lib/dates';
import { type WidgetDefinition } from './index';
import { Head, PAGE, useMonthEnds, type WidgetProps } from './shared';

function MonthlyWidget({ options }: WidgetProps) {
  const { t } = useTranslation('overview');
  const { format } = usePreferences();
  const { months: series, failed, retry } = useMonthEnds();
  const months: { month: string; change: number }[] = [];
  let previous: number | undefined;
  for (const { month, netWorth } of series ?? []) {
    if (previous !== undefined) months.push({ month, change: netWorth - previous });
    previous = netWorth;
  }
  const shown = months.slice(-Number(options?.months ?? 12));
  return (
    <>
      <Head title={t('monthly.title')} failed={failed ? { what: t('monthly.readWhat'), retry } : undefined} />
      <div className="card-body">
        {failed ? null : series === null ? (
          <LoadState kind="chart" label={t('monthly.title')} />
        ) : shown.length ? (
          <MonthBars
            format={n => format(n, undefined, { sign: true })}
            months={shown.map(m => ({
              id: m.month,
              short: monthShort(m.month),
              long: monthYear(m.month),
              headline: format(m.change, undefined, { compact: true, sign: true }),
              bars: [{ label: t('monthly.change'), value: m.change, tone: m.change >= 0 ? 'up' : 'down' }],
            }))}
          />
        ) : (
          <p className="widget-none">{t('monthly.none')}</p>
        )}
      </div>
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'monthly',
  icon: BarChart3,
  component: MonthlyWidget,
  w: 6,
  h: 10,
  options: [{ key: 'months', default: '12', choices: ['6', '12'] }],
  page: PAGE.cashFlow,
};
