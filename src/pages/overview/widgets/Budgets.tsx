// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// This month's budgets and how much of each is left.
import '../../../i18n/text/budgets';
import '../../../i18n/text/overview';

import { Gauge } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../../app/preferences';
import { BudgetRow, budgetSummary, useBudgets } from '../../../components/cashflow/Budgets';
import { type WidgetDefinition } from './index';
import { Head, PAGE, ROWS, rowsOption, type WidgetProps } from './shared';

function BudgetsWidget({ options }: WidgetProps) {
  const { t } = useTranslation('overview');
  const { t: tb } = useTranslation('budgets');
  const { format } = usePreferences();
  const { data, failed, load } = useBudgets();
  const items = data?.items ?? [];
  return (
    <>
      <Head
        title={t('budgets.title')}
        loading={!data}
        failed={failed ? { what: tb('readWhat'), retry: load } : undefined}
        subtitle={
          !data
            ? undefined
            : items.length
              ? budgetSummary(tb, data, format)
              : data.unrated
                ? tb('unrated', { currency: data.unrated })
                : t('budgets.none')
        }
        to="cash-flow"
        params={{ section: 'budgets' }}
        label={items.length || data?.unrated ? t('budgets.open') : t('budgets.set')}
      />
      {data && items.length > 0 && (
        <div className="card-body">
          {items.slice(0, rowsOption(options)).map(item => (
            <BudgetRow key={item.category} item={item} elapsed={data.elapsed} />
          ))}
        </div>
      )}
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'budgets',
  icon: Gauge,
  component: BudgetsWidget,
  w: 6,
  h: 10,
  options: [ROWS],
  page: PAGE.cashFlow,
};
