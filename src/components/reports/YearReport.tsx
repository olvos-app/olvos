// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A year at a glance, beside the year before.
import '../../i18n/text/reports';

import { useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { getHouseholdView, getYearReview, onHouseholdView, type YearReview } from '../../lib/api';
import { categoryName } from '../../lib/categoryName';
import { monthLong, monthShort, monthYear } from '../../lib/dates';
import { shortDate } from '../../lib/model';
import { toneOf } from '../../lib/numbers.mjs';
import { MiniRing } from '../charts/Mini';
import { MonthBars } from '../charts/MonthBars';
import { SelectField } from '../ui/SelectField';
import { Card, Empty, PendingFlow, ReadFailed, Stat } from '../ui/ui';
import { LeftOut, Reading } from './ReportNotes';

function Compare({
  now,
  before,
  good,
  running,
}: {
  now: number;
  before: number | undefined;
  good: 'up' | 'down';
  running: boolean;
}) {
  const { t } = useTranslation('reports');
  const { format } = usePreferences();
  if (before === undefined) return null;
  const change = now - before;
  const when = t(running ? 'compare.lastYearSoFar' : 'compare.yearBefore');
  if (Math.abs(change) < 0.5) return <>{t('compare.same', { when })}</>;
  const better = change > 0 === (good === 'up');
  return (
    <span className={better ? 'positive' : 'negative'}>
      {t(change > 0 ? 'compare.more' : 'compare.less', { amount: format(Math.abs(change)), when })}
    </span>
  );
}

export function YearReport() {
  const { t } = useTranslation('reports');
  const { revision } = useData();
  const { currency, format, shareNumber } = usePreferences();
  const [year, setYear] = useState('');
  const read = useRead(
    () => getYearReview({ year, currency }),
    [year, currency],
    () => null,
    [revision],
  );
  // While another year is read the last one stays, under its own name; never in another currency's amounts, nor another
  // household view's.
  const scope = `${useSyncExternalStore(onHouseholdView, getHouseholdView)} ${currency}`;
  const last = useRef<{ scope: string; answer: YearReview } | null>(null);
  if (read.data) last.current = { scope, answer: read.data };
  const before = last.current?.scope === scope ? last.current.answer : null;
  const data = read.data ?? (read.reading ? before : null);
  if (!data && read.reading) return <Reading title={year || t('views.year')} />;
  const pick = (chosen: string, years: string[]) => (
    <SelectField
      label={t('year.field')}
      value={chosen}
      onChange={setYear}
      options={years.map(y => ({ value: y, label: y }))}
    />
  );
  // A read that failed is not a year without payments; the other years stay in reach.
  if (!data && read.failed) {
    return (
      <Card title={year || t('views.year')} action={before && year ? pick(year, before.years) : undefined}>
        <ReadFailed what={t('year.readWhat')} onRetry={read.retry} />
      </Card>
    );
  }
  if (!data) return <Empty title={t('year.none')}>{t('year.noneText')}</Empty>;
  const list = (title: string, rows: YearReview['categories'], shown = (name: string) => name) =>
    rows.length > 0 && (
      <div>
        <h3>{title}</h3>
        <ul className="fee-list">
          {rows.map(r => (
            <li key={r.name}>
              <span>{shown(r.name)}</span>
              <strong className="num">{format(r.value)}</strong>
            </li>
          ))}
        </ul>
      </div>
    );
  return (
    <Card
      title={t(data.running ? 'year.titleSoFar' : 'year.title', { year: data.year })}
      action={pick(data.year, data.years)}
    >
      {read.failed && <ReadFailed what={t('year.readWhat')} onRetry={read.retry} />}
      <div className="stats answer">
        <Stat
          // What the year kept is its answer, on the filled panel; money in and out follow as tiles.
          className="stat-answer"
          label={t('year.kept')}
          value={data.kept === null ? '—' : format(data.kept, undefined, { sign: true })}
          tone={data.kept === null ? undefined : toneOf(data.kept)}
          hint={
            data.savingsRate === null ? undefined : t('year.rate', { rate: shareNumber(Math.round(data.savingsRate)) })
          }
          // The share of the year's income kept, drawn round (the months themselves are drawn just below).
          visual={
            data.savingsRate === null ? undefined : (
              <MiniRing percent={data.savingsRate} tone={toneOf(data.savingsRate)} />
            )
          }
        />
        <Stat
          label={t('year.in')}
          value={format(data.income)}
          hint={<Compare now={data.income} before={data.previous?.income} good="up" running={data.running} />}
        />
        <Stat
          label={t('year.out')}
          value={format(data.spending)}
          hint={<Compare now={data.spending} before={data.previous?.spending} good="down" running={data.running} />}
        />
      </div>
      <PendingFlow pending={data.pending} format={format} />
      <LeftOut count={data.unconverted} />
      {data.months.length > 1 && (
        <div className="year-chart">
          <MonthBars
            format={format}
            months={data.months.map(m => ({
              id: m.month,
              short: monthShort(m.month),
              long: monthYear(m.month),
              bars: [
                { label: t('year.in'), value: m.income, tone: 'up' },
                { label: t('year.out'), value: m.spending, tone: 'down' },
              ],
            }))}
          />
        </div>
      )}
      <div className="fee-grid year-grid">
        {list(t('year.where'), data.categories, categoryName)}
        {list(t('year.paidTo'), data.merchants)}
      </div>
      {data.biggestMonth && (
        <p className="form-hint">
          {t('year.biggestMonth', {
            month: monthLong(data.biggestMonth.month),
            amount: format(data.biggestMonth.value),
          })}
          {data.biggestPayment &&
            ` ${t('year.biggestPayment', {
              description: data.biggestPayment.description,
              amount: format(data.biggestPayment.value),
              date: shortDate(data.biggestPayment.date),
            })}`}
        </p>
      )}
    </Card>
  );
}
