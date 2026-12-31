// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// This period's spending by category: the largest as ranked bars, the rest one press away, or as a ring or a map.
import '../../../i18n/text/overview';

import { PieChart } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../../app/preferences';
import { useCashflowState } from '../../../app/useCashflow';
import { Donut } from '../../../components/charts/charts';
import { Held } from '../../../components/ui/Held';
import { useLastRows } from '../../../components/ui/Steady';
import { categoryName } from '../../../lib/categoryName';
import { colorFor } from '../../../lib/model';
import { type WidgetDefinition } from './index';
import { Head, PAGE } from './shared';

function SpendingWidget() {
  const { t } = useTranslation('overview');
  const { format } = usePreferences();
  const { data, updating, error, retry } = useCashflowState();
  // Another period's spending never stands under this one's: while it loads, or if it fails, the card says so.
  const m = updating || error ? null : data;
  const top = 4;
  const categories = m?.categories.filter(c => c.value > 0) ?? [];
  const last = useLastRows('overview-categories', m ? categories.length : null, top + 2);
  return (
    <>
      <Head
        title={t('spending.title')}
        subtitle={m?.unconverted ? t('spending.leftOut', { count: m.unconverted }) : undefined}
        failed={error ? { what: t('spending.readWhat'), retry } : undefined}
        to={PAGE.cashFlow}
        label={t('cashflow.month')}
      />
      <div className="card-body">
        {error ? null : !m ? (
          <Held label={t('spending.title')}>
            <Donut
              centerLabel={t('spending.center')}
              label={t('spending.title')}
              format={() => '…'}
              initialStyle="bars"
              top={top}
              slices={Array.from({ length: last }, (_, i) => ({ label: `${i}`, value: 1 }))}
            />
          </Held>
        ) : categories.length ? (
          <Donut
            centerLabel={t('spending.center')}
            label={t('spending.title')}
            format={n => format(n, undefined, { compact: true })}
            initialStyle="bars"
            top={top}
            slices={categories.map(c => ({ label: categoryName(c.name), value: c.value, color: colorFor(c.name) }))}
          />
        ) : (
          <p className="widget-none">{t('spending.none')}</p>
        )}
      </div>
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'spending',
  icon: PieChart,
  component: SpendingWidget,
  w: 6,
  h: 10,
  page: PAGE.cashFlow,
};
