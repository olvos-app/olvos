// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Where net worth heads at the current pace, with the life events planned.
import '../../../i18n/text/overview';
import '../../../i18n/text/planning';

import { TrendingUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { netWorthOutlook } from '../../../../shared/accounts/outlook.mjs';
import { localDate } from '../../../../shared/core/period.mjs';
import { lifeEventsByMonth } from '../../../../shared/planning/lifeevents.mjs';
import { usePreferences } from '../../../app/preferences';
import { useModel } from '../../../app/useModel';
import { useNetWorthMonths } from '../../../app/useNetWorthMonths';
import { usePlanning } from '../../../app/usePlanning';
import { Plot } from '../../../components/charts/Plot';
import { useLifeEvents } from '../../../components/planning/LifeEvents';
import { LoadState } from '../../../components/ui/LoadState';
import { monthsAhead, monthShortYear } from '../../../lib/dates';
import { type WidgetDefinition } from './index';
import { Head, LeftOut, PAGE } from './shared';

function OutlookWidget() {
  const { t } = useTranslation('overview');
  const { format } = usePreferences();
  const model = useModel();
  const { t: tp } = useTranslation('planning');
  const { v, unset, waiting, failedRead, monthlyFrom } = usePlanning();
  // With the saving unread and none typed in, the estimate would start from nothing saved: it waits, or says it can't.
  const savingUnread = Boolean(waiting) && unset.includes('monthly');
  // Nor without the life events, which can cost more than a year saves.
  const life = useLifeEvents();
  const unread = savingUnread || !life.events;
  const rows = useNetWorthMonths().data;
  const money = (n: number) => format(n, undefined, { compact: true });
  const byKind = model.totals.byKind;
  const invested = (byKind.Investments ?? 0) + (byKind.Crypto ?? 0);
  const now = model.totals.netWorth;
  // Life events in the next twelve months (Planning → Retirement) come off the estimate, and pauses stop the saving.
  const events = lifeEventsByMonth(life.events ?? [], {
    today: localDate(),
    convert: (amount: number, from?: string) => (from ? model.value(String(amount), from) : null),
  });
  const ahead = netWorthOutlook({
    netWorth: now,
    invested,
    monthly: v.monthly,
    rates: { low: v.rateLow, base: v.rate, high: v.rateHigh },
    events,
  });
  const year = ahead.at(-1)!;
  // The record up to last month, then today's total where the estimate starts.
  const thisMonth = localDate().slice(0, 7);
  const history = (rows ?? []).filter(r => r.month < thisMonth).slice(-11);
  const labels = [
    ...history.map(r => monthShortYear(r.month)),
    monthsAhead(0),
    ...ahead.map(r => monthsAhead(r.month)),
  ];
  // Nothing recorded and nothing that grows: a flat line between two equal figures would only repeat today's total.
  const flat = !history.length && year.low === now && year.high === now;
  const past = [...history.map(r => r.netWorth), now];
  const gap = ahead.map(() => null);
  const lead = history.map(() => null);
  return (
    <>
      <Head
        title={t('outlook.title')}
        subtitle={unread ? undefined : flat ? t('outlook.flat') : t('outlook.subtitle', { amount: money(year.base) })}
        failed={
          savingUnread && failedRead
            ? { what: tp(failedRead.what), retry: failedRead.retry }
            : life.failed
              ? { what: t('outlook.readWhat'), retry: life.retry }
              : undefined
        }
        to="planning"
        sub="growth"
        label={t('outlook.assumptions')}
      />
      {unread && !(savingUnread && failedRead) && !life.failed && (
        <div className="card-body">
          <LoadState kind="chart" label={t('outlook.title')} />
        </div>
      )}
      {!flat && !unread && (
        <div className="card-body outlook">
          <Plot
            label={t('outlook.chart')}
            height={170}
            floor={null}
            format={money}
            positions={labels.map((_, i) => i / Math.max(1, labels.length - 1))}
            labels={labels}
            series={[
              { key: 'recorded', label: t('outlook.recorded'), color: 'var(--chart-1)', values: [...past, ...gap] },
              {
                key: 'estimate',
                label: t('outlook.estimate'),
                color: 'var(--chart-1)',
                dashed: true,
                values: [...lead, now, ...ahead.map(r => r.base)],
              },
              {
                key: 'low',
                label: t('outlook.cautious', { rate: v.rateLow }),
                color: 'var(--chart-2)',
                hidden: true,
                values: [...lead, now, ...ahead.map(r => r.low)],
              },
              {
                key: 'high',
                label: t('outlook.optimistic', { rate: v.rateHigh }),
                color: 'var(--chart-3)',
                hidden: true,
                values: [...lead, now, ...ahead.map(r => r.high)],
              },
            ]}
            range={{ lower: 'low', upper: 'high', label: t('outlook.range', { low: v.rateLow, high: v.rateHigh }) }}
          />
          {/* Read as text, not chips: these are the estimate's inputs, not filters. */}
          <dl className="outlook-facts">
            <div>
              <dt className="sr-only">{t('outlook.range', { low: v.rateLow, high: v.rateHigh })}</dt>
              <dd className="num">{t('outlook.between', { low: money(year.low), high: money(year.high) })}</dd>
            </div>
            <div>
              <dt>{t('outlook.assumes')}</dt>
              <dd>
                {unset.includes('monthly')
                  ? t('outlook.monthlyUnknown')
                  : t(`outlook.monthlyFrom.${monthlyFrom}`, {
                      amount: format(v.monthly, undefined, { compact: true, sign: true }),
                    })}
                , {t('outlook.invested', { amount: money(invested), low: v.rateLow, high: v.rateHigh })}
                {events.names.length > 0 && <> {t('outlook.events', { names: events.names.join(', ') })}</>}
              </dd>
            </div>
          </dl>
          <LeftOut count={model.totals.unconverted.length} unknown={model.totals.unknown.length} />
        </div>
      )}
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'outlook',
  icon: TrendingUp,
  component: OutlookWidget,
  w: 6,
  h: 11,
  page: PAGE.planning,
};
