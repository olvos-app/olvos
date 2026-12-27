// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Account-linked amortisation estimates, separate from actual recorded debt balances.
import '../../i18n/text/loans';

import { useTranslation } from 'react-i18next';

import { loanProjection } from '../../../shared/accounts/loans.mjs';
import { currencies } from '../../../shared/core/domain.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { usePreferences } from '../../app/preferences';
import { shortDate } from '../../lib/model';
import { plainDecimal } from '../../lib/numbers.mjs';
import type { Account } from '../../types';
import { Plot } from '../charts/Plot';
import { Button } from '../ui/primitives/button';
import { Card, Stat } from '../ui/ui';

export function LoanCard({ account, accounts, onEdit }: { account: Account; accounts: Account[]; onEdit: () => void }) {
  const { t } = useTranslation('loans');
  const { amount, hidden } = usePreferences();
  const today = localDate();
  const projection = loanProjection(account, today);
  const linked = accounts.find(asset => asset.id === account.loan?.linkedAssetId);
  const money = (value: string | null) => (value === null ? '—' : amount(value, account.currency));
  const next = projection?.payments.find(payment => payment.date > today);
  const points = projection
    ? [{ date: account.loan!.startDate!, balance: account.loan!.originalPrincipal! }, ...projection.payments]
    : [];
  const first = points.length ? Date.parse(points[0].date) : 0;
  const last = points.length ? Date.parse(points.at(-1)!.date) : 0;
  return (
    <Card
      title={t('card.title', { name: account.name })}
      subtitle={linked ? t('card.linked', { name: linked.name }) : undefined}
      action={
        <Button variant="ghost" onClick={onEdit} aria-label={t('card.editLabel', { name: account.name })}>
          {t('card.edit')}
        </Button>
      }
      notes={[t('card.notes.rate'), t('card.notes.dates'), t('card.notes.schedule')]}
    >
      {!projection ? (
        <p>{t('card.noSchedule')}</p>
      ) : (
        <div className="stack">
          <div className="stats answer">
            <Stat
              className="stat-answer"
              label={t('card.payoff')}
              value={projection.payoffDate ? shortDate(projection.payoffDate) : '—'}
              info={t('card.payoffInfo')}
            />
            <Stat
              label={t('card.remaining')}
              value={money(account.amount)}
              hint={t('card.recorded', { date: shortDate(account.asOf) })}
              info={t('card.remainingInfo')}
            />
            <Stat
              label={t('card.interestLeft')}
              value={money(projection.interestLeft)}
              info={t('card.interestLeftInfo')}
            />
          </div>
          {hidden ? (
            <p className="muted">{t('card.chartHidden')}</p>
          ) : (
            <Plot
              label={t('card.chartLabel', { name: account.name })}
              projected
              height={160}
              floor={0}
              positions={points.map(point => (Date.parse(point.date) - first) / (last - first || 1))}
              labels={points.map(point => shortDate(point.date))}
              series={[
                {
                  key: 'expected',
                  label: t('card.expectedBalance'),
                  color: 'var(--chart-1)',
                  values: points.map(point => Number(point.balance)),
                  dashed: true,
                },
              ]}
              format={value =>
                amount(plainDecimal(value, currencies[account.currency as keyof typeof currencies]), account.currency)
              }
            />
          )}
          <div className="stats">
            <Stat
              label={t('card.expectedToday')}
              value={money(projection.expectedBalance)}
              info={t('card.expectedTodayInfo')}
            />
            <Stat label={t('card.difference')} value={money(projection.difference)} info={t('card.differenceInfo')} />
          </div>
          {next && (
            <p className="muted">
              {t('card.next', {
                date: shortDate(next.date),
                payment: money(next.payment),
                principal: money(next.principal),
                interest: money(next.interest),
              })}
            </p>
          )}
        </div>
      )}
    </Card>
  );
}
