// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The next round number net worth reaches, and when.
import '../../../i18n/text/overview';

import { Milestone } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { milestones } from '../../../../shared/accounts/milestones.mjs';
import { usePreferences } from '../../../app/preferences';
import { useNetWorthMonths } from '../../../app/useNetWorthMonths';
import { useBarWidth } from '../../../components/ui/ui';
import { monthShortYear } from '../../../lib/dates';
import { type WidgetDefinition } from './index';
import { Head, PAGE, useMonthEnds } from './shared';

function MilestonesWidget() {
  const { t } = useTranslation('overview');
  const { format } = usePreferences();
  const read = useNetWorthMonths();
  const rows = read.data;
  // Recorded and rebuilt month ends first; while too few (an account with no past values stops the rebuild), the
  // Overview line's month ends, as Monthly change uses.
  const monthEnds = useMonthEnds();
  const drawn = monthEnds.months;
  const recorded = rows ? milestones(rows.map(r => ({ month: r.month, netWorth: r.netWorth }))) : null;
  const result = recorded ?? (drawn ? milestones(drawn) : null);
  // Neither the recorded month ends nor the Overview line's could be read: that is said, not shown as too little history.
  const failed = !result && read.failed && monthEnds.failed;
  const loading = !failed && ((!rows && !read.failed) || (!recorded && !drawn));
  const money = (n: number) => format(n, undefined, { compact: true });
  const barWidth = useBarWidth();
  return (
    <>
      <Head
        title={t('milestones.title')}
        loading={loading}
        failed={
          failed
            ? {
                what: t('milestones.readWhat'),
                retry: () => {
                  read.retry();
                  monthEnds.retry();
                },
              }
            : undefined
        }
        subtitle={
          loading ? undefined : result ? t('milestones.every', { amount: money(result.step) }) : t('milestones.needs')
        }
        to="cash-flow"
        sub="reports"
        label={t('milestones.link')}
      />
      {result && (
        <div className="card-body milestones">
          <div className="milestone-next">
            <span className="milestone-next-head">
              <strong>{t('milestones.next', { amount: money(result.next.amount) })}</strong>
              <small>
                {result.next.month
                  ? t('milestones.toGoAround', {
                      amount: money(result.next.remaining),
                      month: monthShortYear(result.next.month),
                    })
                  : t('milestones.toGo', { amount: money(result.next.remaining) })}
              </small>
            </span>
            <span
              className="milestone-bar"
              role="progressbar"
              aria-label={t('milestones.towards', { amount: money(result.next.amount) })}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(result.next.progress * 100)}
            >
              <i style={{ width: barWidth(result.next.progress, 1) }} />
            </span>
          </div>
          {result.reached.length > 0 && (
            <ol className="milestone-list" aria-label={t('milestones.reached')}>
              {result.reached
                .slice(-4)
                .reverse()
                .map(m => (
                  <li key={m.amount}>
                    <strong className="num">{money(m.amount)}</strong>
                    <span>{monthShortYear(m.month)}</span>
                    <small>
                      {m.months === 0 ? t('milestones.sameMonth') : t('milestones.after', { count: m.months })}
                    </small>
                  </li>
                ))}
            </ol>
          )}
        </div>
      )}
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'milestones',
  icon: Milestone,
  component: MilestonesWidget,
  w: 6,
  h: 9,
  page: PAGE.cashFlow,
};
