// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// This month's investment plan and what is done.
import '../../../i18n/text/monthly';
import '../../../i18n/text/overview';

import { ClipboardList } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../../app/preferences';
import { useMonthlyPlan } from '../../../components/planning/MonthlyPlan';
import { PlanLogo, PlanRow } from '../../../components/planning/PlanRow';
import { cadence } from '../../../lib/planText';
import { type WidgetDefinition } from './index';
import { Head, PAGE, ROWS, rowsOption, type WidgetProps } from './shared';

function PlanWidget({ options }: WidgetProps) {
  const { t } = useTranslation('overview');
  const { format } = usePreferences();
  const { t: monthly } = useTranslation('monthly');
  const { plan, failed, load } = useMonthlyPlan();
  const rows = (plan?.rows ?? []).slice(0, rowsOption(options));
  // When every line shown buys on the same day of the month, that is said once in the heading, not under each.
  const together = rows.length > 1 && rows.every(row => row.every === 'month' && row.day === rows[0].day);
  const when = together ? cadence(monthly, rows[0]) : '';
  return (
    <>
      <Head
        title={t('plan.title')}
        loading={!plan && !failed}
        failed={failed ? { what: t('plan.readWhat'), retry: load } : undefined}
        subtitle={
          plan && rows.length
            ? together
              ? t('plan.investOn', { amount: format(plan.invest), when: when.charAt(0).toLowerCase() + when.slice(1) })
              : t('plan.invest', { amount: format(plan.invest) })
            : undefined
        }
        to="planning"
        sub="month"
        label={rows.length ? t('plan.open') : t('plan.setUp')}
      />
      {rows.length > 0 && (
        <div className="card-body">
          {rows.map(row => (
            <PlanRow key={row.id} row={row} quiet={together} lead={<PlanLogo row={row} name={row.name} />} />
          ))}
        </div>
      )}
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'plan',
  icon: ClipboardList,
  component: PlanWidget,
  w: 6,
  h: 10,
  options: [ROWS],
  page: PAGE.planning,
};
