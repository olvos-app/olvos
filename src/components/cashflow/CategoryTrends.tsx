// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Each big category's last twelve months as a sparkline, its last full month against its usual; one-offs left out.
import '../../i18n/text/cashflow';

import { useTranslation } from 'react-i18next';

import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { getSpendingMonths, peek, type SpendingMonths } from '../../lib/api';
import { categoryName } from '../../lib/categoryName';
import { monthLong } from '../../lib/dates';
import { colorFor } from '../../lib/model';
import { Sparkline } from '../charts/Sparkline';
import { Card, ReadFailed } from '../ui/ui';

export function CategoryTrends({ accountId, onCategory }: { accountId?: string; onCategory?: (name: string) => void }) {
  const { t } = useTranslation('cashflow');
  const { currency, format } = usePreferences();
  const { revision } = useData();
  const { data, failed, retry } = useRead(
    () => getSpendingMonths({ accountId, currency }),
    [accountId, currency],
    () => peek<SpendingMonths>('spending/months', { accountId, currency }) ?? null,
    [revision],
  );
  const failure = failed && <ReadFailed what={t('trends.readWhat')} onRetry={retry} />;
  if (!data) return failure ? <Card title={t('trends.title')}>{failure}</Card> : null;
  if (!data.categories.length) return null;
  // The last full month is what's compared; the current one is only so far.
  const last = data.partial ? data.months.length - 2 : data.months.length - 1;
  if (last < 1) return null;
  const rows = data.categories.map(c => {
    const before = c.values.slice(0, last).filter((v): v is number => v !== null);
    const usual = before.length ? before.reduce((s, v) => s + v, 0) / before.length : null;
    const value = c.values[last];
    return { ...c, value, usual, change: value === null || usual === null ? null : value - usual };
  });
  return (
    <Card
      title={t('trends.title')}
      // Says why last month is shown while this one is still running.
      subtitle={t(data.partial ? 'trends.subtitlePartial' : 'trends.subtitle', {
        month: monthLong(data.months[last]),
        current: monthLong(data.months[data.months.length - 1]),
      })}
      notes={[t('trends.note')]}
    >
      {failure}
      <ul className="category-trends">
        {rows.map(row => {
          const color = row.other ? 'var(--text-3)' : colorFor(row.name);
          const content = (
            <>
              <span className="category-name">
                <i style={{ background: color }} />
                {categoryName(row.name)}
              </span>
              <Sparkline
                values={row.values}
                color={color}
                baseline={row.usual}
                label={t('trends.sparkline', {
                  name: categoryName(row.name),
                  count: data.months.length,
                  values: row.values.map(v => (v === null ? t('trends.unknown') : format(v))).join(', '),
                })}
              />
              <span className="trend-figures">
                <strong className="num">{row.value === null ? '—' : format(row.value)}</strong>
                {row.change !== null && row.usual !== null && Math.abs(row.change) >= Math.max(1, row.usual * 0.05) ? (
                  <small
                    className={row.change > 0 ? 'negative' : 'positive'}
                    aria-label={t(row.change > 0 ? 'trends.moreThanUsual' : 'trends.lessThanUsual', {
                      amount: format(Math.abs(row.change)),
                    })}
                  >
                    {format(row.change, undefined, { sign: true })}
                  </small>
                ) : (
                  // Nothing to say is said to a screen reader only; no month to compare with is said to everyone.
                  <small className={row.change === null ? undefined : 'sr-only'}>
                    {t(row.value === null ? 'trends.unknown' : row.change === null ? 'trends.noUsual' : 'trends.usual')}
                  </small>
                )}
              </span>
            </>
          );
          return (
            <li key={row.name}>
              {onCategory && !row.other ? (
                <button
                  className="trend-row"
                  onClick={() => onCategory(row.name)}
                  title={t('trends.show', { name: categoryName(row.name) })}
                >
                  {content}
                </button>
              ) : (
                <div className="trend-row">{content}</div>
              )}
            </li>
          );
        })}
      </ul>
      {data.unconverted > 0 && (
        <p className="muted" role="status">
          {t('trends.unconverted', { count: data.unconverted })}
        </p>
      )}
    </Card>
  );
}
