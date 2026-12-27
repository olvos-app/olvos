// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Where the period's money went: countries shaded by what was spent there, and a dot for each place a source pinned.
// Shown only when a source said where.
import '../../i18n/text/cashflow';

import { useTranslation } from 'react-i18next';

import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { getSpendingPlaces, peek, type SpendingPlaces } from '../../lib/api';
import { regionName, WorldMap } from '../charts/WorldMap';
import { Card, ReadFailed, useBarWidth } from '../ui/ui';

export function SpendingMap({ accountId }: { accountId?: string }) {
  const barWidth = useBarWidth();
  const { t } = useTranslation('cashflow');
  const { currency, format, hidden, shareNumber } = usePreferences();
  const { revision, period } = useData();
  const query = { accountId, currency, from: period.start, to: period.end };
  const { data, failed, retry } = useRead(
    () => getSpendingPlaces(query),
    [accountId, currency, period.start, period.end],
    () => peek<SpendingPlaces>('spending/places', query) ?? null,
    [revision],
  );
  if (!data) {
    return failed ? (
      <Card title={t('map.title')}>
        <ReadFailed what={t('map.readWhat')} onRetry={retry} />
      </Card>
    ) : null;
  }
  if (data.placed <= 0) return null;
  const spent = new Map(data.countries.map(row => [row.country, row.amount]));
  const most = Math.max(...data.countries.map(row => row.amount), 0);
  // Of an unknown total no share can be told.
  const share = data.total === null ? null : data.total > 0 ? Math.round((data.placed / data.total) * 100) : 100;
  return (
    <Card
      title={t('map.title')}
      subtitle={share === null ? undefined : t('map.subtitle', { share: shareNumber(Math.min(share, 100)) })}
      notes={[t('map.note')]}
      className="spending-map-card"
    >
      <figure className="spending-map">
        <WorldMap
          countries={spent}
          even={hidden}
          points={data.points.map(point => ({
            lat: point.lat,
            lon: point.lon,
            amount: point.amount,
            title: `${point.city ?? (point.country ? regionName(point.country) : '')}: ${format(point.amount)}`,
          }))}
          title={(code, amount) => `${regionName(code)}: ${format(amount)}`}
          label={t('map.label', {
            places: (data.countries.length
              ? data.countries.map(row => `${regionName(row.country)} ${format(row.amount)}`)
              : data.points.map(point => `${point.city ?? ''} ${format(point.amount)}`.trim())
            )
              .slice(0, 5)
              .join(', '),
          })}
        />
      </figure>
      <ol className="spending-places">
        {data.countries.slice(0, 5).map(row => (
          <li key={row.country}>
            <span>{regionName(row.country)}</span>
            <i style={{ width: barWidth(row.amount, most) }} aria-hidden="true" />
            <strong className="num">{format(row.amount)}</strong>
          </li>
        ))}
      </ol>
      {data.unconverted > 0 && (
        <p className="muted" role="status">
          {t('unconverted', { count: data.unconverted })}
        </p>
      )}
    </Card>
  );
}
