// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A month as a calendar, each day tinted by the investments' gain or loss; deposits and withdrawals never count.
import '../../i18n/text/performance';
import '../../i18n/text/returns';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { currencies } from '../../../shared/core/domain.mjs';
import { appLocale } from '../../../shared/core/locale.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { monthOfChanges } from '../../../shared/investments/returns.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { getKnownReturns, peek, type ReturnsResult } from '../../lib/api';
import { monthYear } from '../../lib/dates';
import { formatPercent, toneOf } from '../../lib/numbers.mjs';
import { useLeftOut } from '../../lib/returnsText';
import { Card, ReadFailed } from '../ui/ui';

type Day = NonNullable<ReturnsResult['days']>[number];
/** How strongly a day is tinted: by the size of its move, capped so the text on it stays readable. */
const tint = (day: Day) => {
  if (!day.change) return undefined;
  const size = day.percent === null ? 1 : Math.min(Math.abs(day.percent) / 2, 1);
  return {
    background: `color-mix(in srgb, var(${day.change > 0 ? '--positive' : '--negative'}) ${Math.round(10 + size * 35)}%, var(--surface))`,
  };
};
const at = (date: string) => new Date(`${date}T12:00:00Z`);
const longDay = (date: string) =>
  at(date).toLocaleDateString(appLocale(), { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

/** The first day of the week where the reader lives (1 Monday … 7 Sunday); Monday where the browser can't say. */
function weekStart() {
  try {
    // Region format left to the browser: Intl.Locale needs a name, so ask what the browser resolved.
    const locale = new Intl.Locale(appLocale() ?? new Intl.DateTimeFormat().resolvedOptions().locale) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    return locale.getWeekInfo?.().firstDay ?? locale.weekInfo?.firstDay ?? 1;
  } catch {
    return 1;
  }
}

/** The weeks of a month: seven slots each, a date or null for the days of the neighbouring months. */
function weeksOf(month: string, firstDay: number) {
  const [year, index] = month.split('-').map(Number);
  const length = new Date(Date.UTC(year, index, 0)).getUTCDate();
  // getUTCDay: 0 Sunday … 6 Saturday; firstDay: 1 Monday … 7 Sunday.
  const lead = (at(`${month}-01`).getUTCDay() - (firstDay % 7) + 7) % 7;
  const slots: (string | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`),
  ];
  while (slots.length % 7) slots.push(null);
  return Array.from({ length: slots.length / 7 }, (_, week) => slots.slice(week * 7, week * 7 + 7));
}

export function GainCalendar({ accountId }: { accountId?: string }) {
  const { t } = useTranslation('returns');
  const { t: tp } = useTranslation('performance');
  const sayLeftOut = useLeftOut();
  const { revision } = useData();
  const { currency, format } = usePreferences();
  const { data, failed, retry } = useRead(
    // Everything known: the calendar pages back through the months itself.
    () => getKnownReturns({ from: '2000-01-01', to: localDate(), accountId, currency, daily: true }),
    [accountId, currency],
    // Starts from what was last read for the same question, when that was a whole answer.
    () => {
      const kept = peek<ReturnsResult>('returns', {
        from: '2000-01-01',
        to: localDate(),
        accountId,
        currency,
        daily: true,
      });
      return kept?.status === 'ready' ? kept : null;
    },
    [revision],
  );
  const days = useMemo(() => (data?.status === 'ready' ? (data.days ?? []) : []), [data]);
  const months = useMemo(() => [...new Set(days.map(day => day.date.slice(0, 7)))].sort(), [days]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const failure = failed && <ReadFailed what={t('readWhat')} onRetry={retry} />;
  if (!data) return failure ? <Card title={t('calendar.title')}>{failure}</Card> : null;
  // Sources the figures can't include are named with the reason, as on the Performance card.
  const leftOut = sayLeftOut(data.excluded);
  const notes = [t('calendar.note')];
  if (!months.length) {
    return (
      <Card title={t('calendar.title')} notes={notes}>
        {failure}
        <p className="chart-empty">
          {leftOut.length ? tp('notEnough', { notes: leftOut.join('. ') }) : t('needsValues')}
        </p>
      </Card>
    );
  }
  const month = chosen && months.includes(chosen) ? chosen : months.at(-1)!;
  const position = months.indexOf(month);
  const byDate = new Map(days.map(day => [day.date, day]));
  const summary = monthOfChanges(days, month, (currencies as Record<string, number>)[currency] ?? 2);
  const signed = (n: number) => format(n, undefined, { sign: true });
  const firstDay = weekStart();
  const weekdays = Array.from({ length: 7 }, (_, i) => {
    // 2024-01-01 was a Monday.
    const date = new Date(Date.UTC(2024, 0, 1 + ((firstDay - 1 + i) % 7)));
    return {
      short: date.toLocaleDateString(appLocale(), { weekday: 'short', timeZone: 'UTC' }),
      long: date.toLocaleDateString(appLocale(), { weekday: 'long', timeZone: 'UTC' }),
    };
  });
  const shown = picked && picked.startsWith(month) ? byDate.get(picked) : undefined;
  const go = (to: string) => {
    setChosen(to);
    setPicked(null);
  };
  const describe = (day: Day) =>
    t(day.percent === null ? 'calendar.day' : 'calendar.dayPercent', {
      date: longDay(day.date),
      amount: signed(day.change),
      percent: day.percent === null ? '' : formatPercent(day.percent, 1, { sign: true }),
    });
  // Starts with what the day shows, so voice control can match what it sees.
  const named = (day: Day) =>
    day.percent === null
      ? describe(day)
      : t('calendar.dayName', {
          number: Number(day.date.slice(8)),
          percent: formatPercent(day.percent, 1, { sign: true }),
          date: longDay(day.date),
          amount: signed(day.change),
        });
  return (
    <Card title={t('calendar.title')} notes={notes}>
      {failure}
      <div className="gain-calendar">
        <div className="gain-calendar-head">
          <button
            type="button"
            className="icon-btn"
            aria-label={t('calendar.previous')}
            title={t('calendar.previous')}
            disabled={position === 0}
            onClick={() => go(months[position - 1])}
          >
            <ChevronLeft size={16} aria-hidden />
          </button>
          <h3 aria-live="polite">{monthYear(month)}</h3>
          <button
            type="button"
            className="icon-btn"
            aria-label={t('calendar.next')}
            title={t('calendar.next')}
            disabled={position === months.length - 1}
            onClick={() => go(months[position + 1])}
          >
            <ChevronRight size={16} aria-hidden />
          </button>
          <p className="gain-calendar-sum">
            {/* Named, beside the page's other changes: this one leaves money added or taken out aside. */}
            <span className="muted">{t('calendar.basis')}</span>
            <strong className={`num ${toneOf(summary.change) ?? ''}`}>{signed(summary.change)}</strong>
            {summary.percent !== null && (
              <span className="num">{formatPercent(summary.percent, 1, { sign: true })}</span>
            )}
            <span className="muted">{t('calendar.upDown', { up: summary.up, down: summary.down })}</span>
          </p>
        </div>
        <table className="gain-calendar-grid" aria-label={t('calendar.table', { month: monthYear(month) })}>
          <thead>
            <tr>
              {weekdays.map(day => (
                <th key={day.long} scope="col" abbr={day.long}>
                  {day.short}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeksOf(month, firstDay).map((week, index) => (
              <tr key={index}>
                {week.map((date, slot) => {
                  const day = date ? byDate.get(date) : undefined;
                  if (!date) return <td key={slot} className="gain-day outside" />;
                  const number = Number(date.slice(8));
                  if (!day) {
                    // A day still to come isn't a day without a change: drawn as an outline, not a grey tile.
                    return (
                      <td key={slot} className={`gain-day none${date > localDate() ? ' future' : ''}`}>
                        <span className="gain-day-number">{number}</span>
                      </td>
                    );
                  }
                  return (
                    <td key={slot} className="gain-day" style={tint(day)}>
                      <button
                        type="button"
                        aria-label={named(day)}
                        aria-pressed={picked === date}
                        onClick={() => setPicked(picked === date ? null : date)}
                      >
                        <span className="gain-day-number">{number}</span>
                        <span className="gain-day-move num" aria-hidden>
                          {day.percent === null ? '' : formatPercent(day.percent, 1, { sign: true })}
                        </span>
                        {/* Which way, without relying on the tint (and all a phone has room for). */}
                        <span className="gain-day-way" aria-hidden>
                          {day.change > 0 ? '▲' : day.change < 0 ? '▼' : ''}
                        </span>
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="gain-calendar-readout" role="status">
          {shown ? describe(shown) : t('calendar.pick')}
        </p>
        {/* Why each is left out is said once, under Performance; here only which. */}
        {leftOut.length > 0 && (
          <p className="form-hint">{tp('leftOutNames', { names: data.excluded.map(e => e.name).join(', ') })}</p>
        )}
      </div>
    </Card>
  );
}
