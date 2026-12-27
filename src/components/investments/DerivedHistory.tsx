// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Statement-only reconstruction is a separate view of known lots, never labelled as total account wealth.
import '../../i18n/text/research';

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { addDays, localDate } from '../../../shared/core/period.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { api } from '../../lib/api';
import { handKept, ownedIn, shortDate } from '../../lib/model';
import type { Account } from '../../types';
import { AreaChart } from '../charts/charts';
import { LoadState } from '../ui/LoadState';
import { Card } from '../ui/ui';
type Result = {
  status: string;
  reason: string;
  currency?: string;
  series: { date: string; value: string | null }[];
  listings?: { symbol: string; listing: string | null }[];
  withheld?: { symbol: string; reason: string }[];
  splitAdjusted?: string[];
  gaps?: { symbol: string; date: string; reason: string }[];
  /** Present when the rebuild rolled the verified current positions back through saved activity. */
  anchored?: { date: string; coveredFrom: string | null };
  /** Days before this date have no statement covering them, so the roll-back cannot reach them. */
  uncovered?: { before: string };
};
export function DerivedHistory({ account }: { account: Account }) {
  const { t } = useTranslation('research');
  const accountId = account.id;
  const { period, revision } = useData();
  const { format } = usePreferences();
  const [data, setData] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setData(null);
    setError('');
    api<Result>('investment-history/derived', {
      accountId,
      from: period.start || addDays(localDate(), -365),
      to: period.end || localDate(),
    })
      .then(r => {
        if (live) setData(r);
      })
      .catch(e => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [accountId, period.start, period.end, revision, attempt]);
  return (
    <Card
      // Holdings typed in have no statements to speak of: the card says what it is, their value over time.
      title={t(handKept(account) ? 'derived.titleHand' : 'derived.titleIn', { name: account.name })}
      subtitle={
        handKept(account)
          ? t('derived.subtitleHand')
          : data?.anchored
            ? t('derived.subtitleAnchored', { date: shortDate(data.anchored.coveredFrom ?? data.anchored.date) })
            : t('derived.subtitle')
      }
    >
      {!data ? (
        <LoadState label={t('derived.loading')} error={error} retry={() => setAttempt(n => n + 1)} />
      ) : (
        <>
          {data.series.some(p => p.value !== null) ? (
            <AreaChart
              points={data.series.map(p => ({
                date: p.date,
                value: p.value === null ? null : Number(ownedIn(account, p.value, data.currency ?? account.currency)),
              }))}
              format={n => format(n, data.currency)}
              label={t('derived.chartLabel')}
            />
          ) : (
            <p className="derived-empty">{data.withheld ? data.reason : t('derived.nothing')}</p>
          )}
          {(!!data.gaps?.length ||
            !!data.listings?.length ||
            !!data.splitAdjusted?.length ||
            !!data.anchored ||
            !!data.uncovered) && (
            <details className="derived-details">
              <summary>
                {t('derived.details')}
                {!!data.gaps?.length && (
                  <span className="chip warn">
                    {t('derived.withGaps', { count: new Set(data.gaps.map(gap => gap.symbol)).size })}
                  </span>
                )}
              </summary>
              {!data.withheld && <p className="form-hint">{data.reason}</p>}
              {data.anchored && (
                <p className="form-hint">{t('derived.anchored', { date: shortDate(data.anchored.date) })}</p>
              )}
              {data.uncovered && (
                <p className="form-hint">{t('derived.uncovered', { date: shortDate(data.uncovered.before) })}</p>
              )}
              {!!data.splitAdjusted?.length && (
                <p className="form-hint">{t('derived.splitAdjusted', { names: data.splitAdjusted.join(', ') })}</p>
              )}
              {!!data.gaps?.length && (
                <ul className="derived-list">
                  {[...new Set(data.gaps.map(gap => `${gap.symbol}: ${gap.reason}`))].map(reason => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              )}
              {!!data.listings?.length && (
                <p className="form-hint">
                  {t('derived.pricesFrom', {
                    names: data.listings
                      .map(r =>
                        r.listing && r.listing !== r.symbol
                          ? `${r.symbol} (${r.listing})`
                          : r.listing || t('derived.noneVerified', { symbol: r.symbol }),
                      )
                      .join(', '),
                  })}
                </p>
              )}
            </details>
          )}
        </>
      )}
    </Card>
  );
}
