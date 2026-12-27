// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What investing cost in the period. Only clear costs count; mixed or unreported ones are named, never silently left
// out. Returns already include these costs.
import '../../i18n/text/fees';

import { useTranslation } from 'react-i18next';

import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { type FeesResult, getFees, peek } from '../../lib/api';
import { formatNumber } from '../../lib/numbers.mjs';
import { type Identified, Identity } from '../identity/Identity';
import { Bar, Card, ReadFailed } from '../ui/ui';
import { FeeGap } from './FeeGap';

const TYPES = ['spread', 'commission', 'other'] as const;

/** Named amounts with a bar each, so the big costs stand out; holdings with their logo and ticker when known. */
function Rows({
  rows,
  format,
  securities = false,
}: {
  rows: (Identified & { amount: number })[];
  format: (n: number) => string;
  securities?: boolean;
}) {
  const max = Math.max(...rows.map(r => Math.abs(r.amount)), 0);
  return (
    <ul className="fee-list">
      {rows.map(r => (
        <li key={r.name} className={securities ? 'bar-row fee-security' : 'bar-row'}>
          {securities ? <Identity security={r} size={24} /> : <span>{r.name}</span>}
          <strong className="num">{format(r.amount)}</strong>
          <Bar value={Math.abs(r.amount)} max={max} color={r.amount < 0 ? 'var(--positive)' : 'var(--negative)'} />
        </li>
      ))}
    </ul>
  );
}

/** Parts of one whole as a single split bar with a legend. */
function Split({ rows, format }: { rows: { name: string; amount: number }[]; format: (n: number) => string }) {
  const { hidden, shareNumber } = usePreferences();
  const total = rows.reduce((sum, r) => sum + r.amount, 0) || 1;
  const colors = ['var(--data)', 'var(--cat-8, var(--warning))', 'var(--text-3)'];
  return (
    <div className="split">
      <span className="split-bar" aria-hidden="true">
        {rows.map((r, i) => (
          <i
            key={r.name}
            style={{
              width: `${hidden ? 100 / rows.length : (r.amount / total) * 100}%`,
              background: colors[i % colors.length],
            }}
          />
        ))}
      </span>
      <ul className="split-legend">
        {rows.map((r, i) => (
          <li key={r.name}>
            <i style={{ background: colors[i % colors.length] }} />
            <span>{r.name}</span>
            <strong className="num">{format(r.amount)}</strong>
            <small>{shareNumber(Math.round((r.amount / total) * 100))}%</small>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Fees({ accountId }: { accountId?: string }) {
  const { t } = useTranslation('fees');
  const { period, revision } = useData();
  const { currency, format, hidden } = usePreferences();
  const { data, failed, retry } = useRead(
    () => getFees({ from: period.start, to: period.end, accountId, currency }),
    [period.start, period.end, accountId, currency],
    () => peek<FeesResult>('fees', { from: period.start, to: period.end, accountId, currency }) ?? null,
    [revision],
  );
  // Not read: said, with a retry, never a missing card that could pass for "no fees".
  if (!data) {
    return failed ? (
      <Card title={t('title')}>
        <ReadFailed what={t('readWhat')} onRetry={retry} />
        {/* A what-if needs none of the records that failed to load, so it stays at hand, apart from them. */}
        <FeeGap key={currency} />
      </Card>
    ) : null;
  }
  const types = TYPES.map(key => ({ name: t(`types.${key}`), amount: data[key] })).filter(row => row.amount !== 0);
  const paid = data.total !== 0;
  // Of any year, not only this period's, which the notes say.
  const leftOut = data.years.reduce((sum, y) => sum + y.unconverted, 0);
  return (
    <Card
      title={t('title')}
      subtitle={
        paid
          ? data.share !== null
            ? t('thisPeriodShare', {
                amount: format(data.total),
                share: hidden ? '••' : data.share < 0.01 ? t('underShare') : formatNumber(data.share, 2),
              })
            : t('thisPeriod', { amount: format(data.total) })
          : t('none')
      }
      notes={[
        t('reflected'),
        data.unknown.length > 0 && t('notReported', { names: data.unknown.join(', ') }),
        data.mixed && t('mixed'),
        !!data.unconverted && t('unconverted', { count: data.unconverted }),
      ]}
    >
      {/* A refresh that failed keeps the last figures, said so beside them. */}
      {failed && <ReadFailed what={t('readWhat')} onRetry={retry} />}
      {paid && (
        <div className="fee-grid">
          {types.length > 1 && (
            <div>
              <h3>{t('byType')}</h3>
              {/* A refund is negative, so it can't be a part of the whole: list the types instead. */}
              {types.every(row => row.amount > 0) ? (
                <Split rows={types} format={format} />
              ) : (
                <Rows rows={types} format={format} />
              )}
            </div>
          )}
          {data.sources.length > 1 && (
            <div>
              <h3>{t('bySource')}</h3>
              <Rows rows={data.sources} format={format} />
            </div>
          )}
          {data.holdings.length > 0 && (
            <div>
              <h3>{t('costliest')}</h3>
              <Rows rows={data.holdings} format={format} securities />
            </div>
          )}
          {data.years.length > 1 && (
            <div>
              <h3>{t('byYear')}</h3>
              <Rows rows={data.years.map(y => ({ name: y.year, amount: y.amount }))} format={format} />
              {leftOut > 0 && <p className="muted">{t('unconverted', { count: leftOut })}</p>}
            </div>
          )}
        </div>
      )}
      {/* Closed until asked for, and apart from what was recorded: no fees paid is no reason not to compare charges. */}
      <FeeGap key={currency} />
    </Card>
  );
}
