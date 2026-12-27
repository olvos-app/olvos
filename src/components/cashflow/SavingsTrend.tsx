// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Each month's savings rate as a bar, with the year's rate, streak and trend. Usual figures, one-offs aside.
import '../../i18n/text/cashflow';

import { TrendingDown, TrendingUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { savingsMonths, savingsSummary } from '../../../shared/cashflow/savings.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { type CashflowMonth, getCashflowMonths, peek } from '../../lib/api';
import { monthShort, monthYear } from '../../lib/dates';
import { formatPercent, toneOf } from '../../lib/numbers.mjs';
import { MonthBars } from '../charts/MonthBars';
import { Card, ReadFailed } from '../ui/ui';

const shown = (n: number) => (n < -100 ? `< ${formatPercent(-100, 0)}` : formatPercent(n, 0, { sign: true }));
/** A month that spent far more than came in is drawn just past -100%: further, the bar would dwarf every other month.
 *  Just past, not at, so the bar's own label still reads "< -100%". */
const drawn = (rate: number) => Math.max(-101, rate);

/** `bare`: only the facts and the chart, for a card that already has its heading (Cash flow's "By month"). */
export function SavingsTrend({ accountId, bare = false }: { accountId?: string; bare?: boolean }) {
  const { t } = useTranslation('cashflow');
  const { currency, format, hidden, share, shareNumber } = usePreferences();
  const percent = (n: number) => (hidden ? share(n) : shown(n));
  const { revision } = useData();
  const read = useRead(
    () => getCashflowMonths({ accountId, currency, months: 24 }),
    [accountId, currency],
    () => peek<CashflowMonth[]>('cashflow/months', { accountId, currency, months: 24 }) ?? null,
    [revision],
  );
  const months = read.data;
  if (!months) {
    if (!read.failed) return null;
    const failure = <ReadFailed what={t('savings.readWhat')} onRetry={read.retry} />;
    return bare ? failure : <Card title={t('savings.title')}>{failure}</Card>;
  }
  const rows = savingsMonths(months);
  const rated = rows.filter(r => r.rate !== null);
  if (rated.length < 3) return null;
  const summary = savingsSummary(rows);
  const body = (
    <>
      <p className="heatmap-facts">
        {summary.rate !== null && (
          <span className="chip">
            {t('savings.savedShare', { rate: shareNumber(Math.round(summary.rate)), count: summary.months })}
          </span>
        )}
        <span className="chip">{t('savings.monthsSaved', { saved: summary.saved, months: summary.months })}</span>
        {summary.streak > 1 && <span className="chip">{t('savings.streak', { count: summary.streak })}</span>}
        {summary.trend !== null && Math.abs(summary.trend) >= 1 && (
          <span className={`chip ${toneOf(summary.trend) ?? ''}`}>
            {summary.trend > 0 ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
            {t('savings.trend', { points: shareNumber(Math.abs(Math.round(summary.trend))) })}
          </span>
        )}
      </p>
      <MonthBars
        signed
        label={t('savings.chartLabel')}
        format={n => percent(n)}
        months={rows.map(r => ({
          id: r.month,
          short: monthShort(r.month),
          long:
            r.kept === null
              ? t('savings.unknown', { month: monthYear(r.month) })
              : t('savings.kept', { month: monthYear(r.month), amount: format(r.kept) }),
          headline: r.rate === null ? undefined : percent(r.rate),
          bars: [
            {
              label: t('savings.rate'),
              value: r.rate === null ? null : drawn(r.rate),
              tone: (r.rate ?? 0) >= 0 ? 'up' : 'down',
            },
          ],
        }))}
      />
    </>
  );
  return bare ? (
    body
  ) : (
    <Card title={t('savings.title')} notes={[t('savings.note')]}>
      {body}
    </Card>
  );
}
