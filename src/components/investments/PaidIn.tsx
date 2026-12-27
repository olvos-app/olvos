// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// An account kept by hand: what its buys cost by who paid for them (you, an employer, not said), drawn on one scale.
import '../../i18n/text/investments';

import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../app/preferences';
import type { AccountInsights } from '../../lib/api';
import { ownedIn } from '../../lib/model';
import type { Account } from '../../types';
import { Bar, Card } from '../ui/ui';

export function PaidIn({ account, insights }: { account: Account; insights: AccountInsights | null }) {
  const { t } = useTranslation('investments');
  const { value, format } = usePreferences();
  const paid = insights?.paidIn;
  // Only once a buy says who paid: an account that never says has nothing to split.
  if (!paid) return null;
  // An unknown total stays unknown (—), never a zero or a smaller sum.
  const shown = (amount: string | null) =>
    amount === null ? null : value(ownedIn(account, amount, insights.currency), insights.currency);
  const missing = paid.missing.you + paid.missing.employer + paid.missing.unsaid;
  const rows = [
    { key: 'you', label: t('paidIn.you'), amount: shown(paid.you), color: 'var(--data)' },
    { key: 'employer', label: t('paidIn.employer'), amount: shown(paid.employer), color: 'var(--positive)' },
    ...(paid.unsaid === null || Number(paid.unsaid) > 0
      ? [{ key: 'unsaid', label: t('paidIn.unsaid'), amount: shown(paid.unsaid), color: 'var(--chart-other)' }]
      : []),
  ];
  // A known amount the reporting currency has no rate for reads unknown too, and says why.
  const noRate = [paid.you, paid.employer, paid.unsaid].some(amount => amount !== null && shown(amount) === null);
  const most = Math.max(0, ...rows.map(row => row.amount ?? 0));
  return (
    <Card title={t('paidIn.title')} notes={[t('paidIn.note')]}>
      <ul className="fee-list paid-in">
        {rows.map(row => (
          <li key={row.key} className="bar-row">
            <span>{row.label}</span>
            <strong className="num" aria-label={row.amount === null ? t('paidIn.unknown') : undefined}>
              {row.amount === null ? '—' : format(row.amount)}
            </strong>
            <Bar value={Math.max(0, row.amount ?? 0)} max={most} color={row.color} />
          </li>
        ))}
      </ul>
      {noRate && (
        <p className="form-hint widget-left-out" role="status">
          {t('paidIn.noRate', { currency: insights.currency })}
        </p>
      )}
      {missing > 0 && (
        <p className="form-hint widget-left-out" role="status">
          {t('paidIn.unconverted', { count: missing })}
        </p>
      )}
    </Card>
  );
}
