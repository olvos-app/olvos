// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// This month's pace: spent, bills due and expected spending against a usual month; labelled as an estimate.
import '../../i18n/text/cashflow';

import { useTranslation } from 'react-i18next';

import { monthPace } from '../../../shared/cashflow/pace.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { type CashflowMonth, getCashflowMonths, peek } from '../../lib/api';
import { monthLong } from '../../lib/dates';
import { useLastRows } from '../ui/Steady';
import { Card, PendingNote, ReadFailed } from '../ui/ui';
import { useRecurringRead } from './Recurring';

export function MonthPace() {
  const { t } = useTranslation('cashflow');
  const { currency, format } = usePreferences();
  const { revision } = useData();
  const bills = useRecurringRead();
  const recurring = bills.data;
  const read = useRead(
    () => getCashflowMonths({ currency, months: 4 }),
    [currency],
    () => peek<CashflowMonth[]>('cashflow/months', { currency, months: 4 }) ?? null,
    [revision],
  );
  const months = read.data;
  const today = localDate();
  // Whether bills had a line last time: it is held for them again, and not claimed on a first visit.
  const lastBills = useLastRows(
    'cash-flow-pace-bills',
    months && recurring ? monthPace({ today, spentSoFar: 0, usualMonthly: 0, bills: recurring.items }).billCount : null,
    0,
  );
  const monthName = monthLong(today.slice(0, 7));
  // Not read: said so, with a retry, never an empty space that could pass for "nothing to show".
  const missing = [read, bills].filter(r => r.failed && !r.data);
  if (missing.length) {
    return (
      <Card title={t('pace.title', { month: monthName })}>
        <ReadFailed what={t('pace.readWhat')} onRetry={() => missing.forEach(r => r.retry())} />
      </Card>
    );
  }
  // While it reads, the card's own frame with its words in place and only the figures to come, so it takes the room
  // it will need instead of appearing from nothing and pushing the cards below it down.
  if (!months || !recurring) {
    const { daysLeft } = monthPace({ today, spentSoFar: 0, usualMonthly: 0, bills: [] });
    // The empty character keeps the figure's own line height.
    const figure = (
      <strong className="num" aria-hidden="true">
        {'\u200b'}
        <span className="loading-figure" />
      </strong>
    );
    return (
      <Card title={t('pace.title', { month: monthName })} notes={[t('pace.note')]}>
        <p className="pace-total">
          <span>{t('pace.total')}</span> {figure}{' '}
          <small className="held-shape" aria-hidden="true">
            {t('pace.nearUsual')}
          </small>
        </p>
        <div className="pace-bar" role="status" aria-busy="true" aria-label={t('pace.loading', { month: monthName })}>
          <span className="pace-track loading-track" />
        </div>
        <ul className="pace-legend">
          <li>
            <i className="spent" /> {t('pace.spent')} {figure}
          </li>
          {lastBills > 0 && (
            <li>
              {/* No count until it's known: an invented number would read as a fact. */}
              <i className="bills" /> {t('pace.billsStill')} {figure}
            </li>
          )}
          <li>
            <i className="daily" /> {t('pace.dayToDay', { days: t('pace.days', { count: daysLeft }) })} {figure}
          </li>
          <li>
            <i className="usual" /> {t('pace.usualMonth')} {figure}
          </li>
        </ul>
      </Card>
    );
  }
  const current = months.find(m => m.month === today.slice(0, 7));
  // Months with figures unknown (a payment no rate converts) are left out of the usual; this month unknown, no pace.
  const before = months.flatMap(m =>
    m.month < today.slice(0, 7) && m.usualSpending !== null && (m.usualIncome || m.usualSpending)
      ? [m.usualSpending]
      : [],
  );
  if (!current || current.usualSpending === null || before.length < 1) return null;
  const usualMonthly = before.reduce((s, spent) => s + spent, 0) / before.length;
  const pace = monthPace({
    today,
    spentSoFar: current.usualSpending,
    // Null when a pending row has no exchange rate: said as unknown, never as none.
    pending: current.pending?.spending,
    usualMonthly,
    bills: recurring.items,
  });
  const max = Math.max(pace.projected, pace.usual, 1) * 1.08;
  const pct = (n: number) => `${(n / max) * 100}%`;
  const difference = pace.projected - pace.usual;
  return (
    <Card title={t('pace.title', { month: monthName })} notes={[t('pace.note')]}>
      {/* The estimate and its difference from usual sit together above the bar, apart from the legend's actual
          figures, so the difference reads as the forecast's and not as money already spent. */}
      <p className="pace-total">
        <span>{t('pace.total')}</span> <strong className="num">≈ {format(pace.projected)}</strong>{' '}
        <small>
          {Math.abs(difference) < pace.usual * 0.03
            ? t('pace.nearUsual')
            : t(difference > 0 ? 'pace.aboveUsual' : 'pace.belowUsual', {
                difference: format(Math.abs(difference)),
              })}
        </small>
      </p>
      <div
        className="pace-bar"
        role="img"
        aria-label={t('pace.bar', {
          spent: format(pace.spentSoFar),
          bills: format(pace.billsLeft),
          days: t('pace.days', { count: pace.daysLeft }),
          daily: format(pace.dayToDay),
          usual: format(pace.usual),
        })}
      >
        <span className="pace-track">
          <i className="spent" style={{ width: pct(pace.spentSoFar) }} />
          <i className="bills" style={{ width: pct(pace.billsLeft) }} />
          <i className="daily" style={{ width: pct(pace.dayToDay) }} />
        </span>
        <b className="pace-usual" style={{ insetInlineStart: pct(pace.usual) }} />
      </div>
      <ul className="pace-legend">
        <li>
          <i className="spent" /> {t('pace.spent')} <strong className="num">{format(pace.spentSoFar)}</strong>
          {pace.pending !== 0 && (
            <small>
              <PendingNote value={pace.pending} format={format} />
            </small>
          )}
        </li>
        {pace.billCount > 0 && (
          <li>
            <i className="bills" /> {t('pace.billsDue', { count: pace.billCount })}{' '}
            <strong className="num">{format(pace.billsLeft)}</strong>
          </li>
        )}
        <li>
          <i className="daily" /> {t('pace.dayToDay', { days: t('pace.days', { count: pace.daysLeft }) })}{' '}
          <strong className="num">≈ {format(pace.dayToDay)}</strong>
        </li>
        <li>
          <i className="usual" /> {t('pace.usualMonth')} <strong className="num">{format(pace.usual)}</strong>
        </li>
      </ul>
    </Card>
  );
}
