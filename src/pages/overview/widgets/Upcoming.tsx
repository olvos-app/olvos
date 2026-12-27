// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Bills and payments due soon.
import '../../../i18n/text/overview';

import { CalendarClock } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../../app/preferences';
import { useRoute } from '../../../app/router';
import { UpcomingRow, useRecurringRead } from '../../../components/cashflow/Recurring';
import { Held } from '../../../components/ui/Held';
import { Button } from '../../../components/ui/primitives/button';
import { useLastRows } from '../../../components/ui/Steady';
import { type WidgetDefinition } from './index';
import { Head, PAGE, ROWS, rowsOption, type WidgetProps } from './shared';

function UpcomingWidget({ options }: WidgetProps) {
  const { t } = useTranslation('overview');
  const { format } = usePreferences();
  const read = useRecurringRead();
  const data = read.data;
  const bills = data?.upcoming.items ?? [];
  const { navigate } = useRoute();
  const limit = rowsOption(options);
  const last = useLastRows('overview-bills', data ? bills.length : null, limit + 1);
  const shown = bills.slice(0, limit);
  // The total counts every bill due; the ones not listed are said, one press from the full list.
  const more = bills.length - shown.length;
  return (
    <>
      <Head
        title={t('upcoming.title')}
        loading={!data && !read.failed}
        failed={read.failed && !data ? { what: t('upcoming.readWhat'), retry: read.retry } : undefined}
        subtitle={
          !data
            ? undefined
            : bills.length
              ? t('upcoming.due', { amount: format(data.upcoming.total), days: data.upcoming.days })
              : data.items.length
                ? t('upcoming.none')
                : t('upcoming.noneFound')
        }
        to="cash-flow"
        params={{ section: 'insights' }}
        label={t('upcoming.recurring')}
      />
      {!data && !read.failed && (
        <Held label={t('upcoming.title')}>
          <div className="card-body">
            <ul className="recurring-list">
              {Array.from({ length: Math.min(last, limit) }, (_, i) => (
                <li key={i} className="upcoming-row">
                  <span className="date-tile">
                    <small>…</small>
                    <strong>…</strong>
                  </span>
                  <span className="upcoming-name">…</span>
                  <span className="upcoming-amount">…</span>
                </li>
              ))}
            </ul>
            {last > limit && (
              <Button variant="ghost" size="sm">
                {t('upcoming.more', { count: last - limit })}
              </Button>
            )}
          </div>
        </Held>
      )}
      {bills.length > 0 && (
        <div className="card-body">
          <ul className="recurring-list">
            {shown.map(bill => (
              <UpcomingRow key={bill.id} bill={bill} />
            ))}
          </ul>
          {more > 0 && (
            <Button variant="ghost" size="sm" onClick={() => navigate('cash-flow', '', { section: 'insights' })}>
              {t('upcoming.more', { count: more })}
            </Button>
          )}
        </div>
      )}
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'upcoming',
  icon: CalendarClock,
  component: UpcomingWidget,
  w: 6,
  h: 10,
  options: [ROWS],
  page: PAGE.cashFlow,
};
