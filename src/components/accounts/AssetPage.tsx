// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One hand-valued asset (property, metals): its stepped value over time, loans against it and entered values.
import '../../i18n/text/accounts';

import { ArrowLeft, ArrowLeftRight, Pencil, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { linkedEquity } from '../../../shared/accounts/loans.mjs';
import { valueSteps } from '../../../shared/accounts/steps.mjs';
import { history } from '../../../shared/accounts/valuations.mjs';
import { owned } from '../../../shared/core/domain.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { useModel } from '../../app/useModel';
import { useWide } from '../../app/useWide';
import { shortDate } from '../../lib/model';
import type { Account } from '../../types';
import { AreaChart } from '../charts/charts';
import { AccountAvatar } from '../identity/Avatar';
import { PageActions } from '../ui/PageActions';
import { Button } from '../ui/primitives/button';
import { Card, Stat } from '../ui/ui';
import { LoanCard } from './LoanCard';

export function AssetPage({
  account,
  onEdit,
  onUpdate,
}: {
  account: Account;
  onEdit: (account: Account) => void;
  onUpdate: () => void;
}) {
  const { t } = useTranslation('accounts');
  const { t: tc } = useTranslation('common');
  const model = useModel();
  const { navigate } = useRoute();
  const { format, amount, share } = usePreferences();
  // The same dated history the rest of the app values the asset by, at your share and in the asset's currency.
  const byDay = new Map<string, number>();
  for (const entry of history(account)) {
    if (!entry.date || !Number.isFinite(Number(entry.amount))) continue;
    byDay.set(entry.date.slice(0, 10), Number(owned(account, entry.amount)));
  }
  const entries = [...byDay].map(([date, value]) => ({ date, value })).sort((a, b) => a.date.localeCompare(b.date));
  const now = model.value(owned(account), account.currency);
  const first = entries[0];
  // Values that never moved still draw (each date confirms the value), but there is no change to show.
  const moved = entries.some(entry => entry.value !== first?.value);
  const change = moved && first ? entries.at(-1)!.value - first.value : null;
  const loans = model.allAccounts.filter(debt => debt.kind === 'Debt' && debt.loan?.linkedAssetId === account.id);
  const equity = loans.length ? linkedEquity(account, model.allAccounts) : null;
  const money = (n: number) => format(n, account.currency);
  const steps = valueSteps(entries, localDate());
  // A debt is what is owed, as a positive amount the way a statement shows it, and growing is the bad direction.
  const debt = account.kind === 'Debt';
  const good = (step: number) => (step === 0 ? undefined : step > 0 !== debt ? 'positive' : 'negative');
  const cash = account.kind === 'Cash' || debt;
  const wide = useWide();
  return (
    <div className="stack">
      <div className="page-head">
        <div className="asset-page-head">
          {/* On a phone or tablet the top bar carries the way back, as a phone app keeps it. */}
          {wide && (
            <Button variant="ghost" onClick={() => navigate('assets')}>
              <ArrowLeft size={15} /> {t('asset.back')}
            </Button>
          )}
          <div className="asset-page-title">
            <AccountAvatar account={account} />
            <div>
              <h1>{account.name}</h1>
              <p>
                {t(`groups.${account.kind as 'Property'}`)}
                {account.institution && account.institution !== 'Manual' ? `, ${account.institution}` : ''}
              </p>
            </div>
          </div>
        </div>
        <PageActions
          actions={[
            ...(cash
              ? [
                  {
                    id: 'transactions',
                    label: t('asset.transactions'),
                    icon: <ArrowLeftRight size={15} />,
                    run: () => navigate('cash-flow', account.id),
                  },
                ]
              : []),
            { id: 'edit', label: t('asset.edit'), icon: <Pencil size={15} />, run: () => onEdit(account) },
            {
              id: 'update',
              label: t(debt ? 'asset.updateBalance' : 'page.updateValue'),
              icon: <RefreshCw size={15} />,
              run: onUpdate,
              main: true,
              primary: true,
            },
          ]}
        />
      </div>
      <div className="stats">
        <Stat
          className="stat-answer"
          label={t(debt ? 'asset.owed' : 'asset.value')}
          value={now === null ? tc('preferences.fxMissing') : format(now)}
          hint={t('page.valueFrom', { date: shortDate(account.asOf) })}
        />
        {change !== null && first && (
          <Stat
            label={t('asset.change')}
            value={format(change, account.currency, { sign: true })}
            tone={good(change)}
            hint={t('asset.since', { date: shortDate(first.date) })}
          />
        )}
        {account.share !== undefined && (
          <Stat
            label={t('asset.share')}
            value={share(account.share, Number.isInteger(account.share) ? 0 : 2)}
            hint={t('asset.shareHint', { amount: money(Number(account.amount)) })}
          />
        )}
        {loans.length > 0 && (
          <Stat
            label={t('asset.equity')}
            value={equity === null ? t('page.equityUnknown') : amount(equity, account.currency)}
            info={t('asset.equityInfo')}
          />
        )}
      </div>
      {/* One recorded value carried forward is a flat line, not a history: the dated list says it plainly. */}
      {entries.length > 1 && steps.length > 1 && (
        <Card
          title={t(debt ? 'asset.owedHistory' : 'asset.history')}
          subtitle={moved || !first ? t('asset.historyHint') : t('asset.unchanged', { date: shortDate(first.date) })}
        >
          <AreaChart
            points={steps}
            format={money}
            axisFormat={n => format(n, account.currency, { compact: true })}
            label={t(debt ? 'asset.owedHistoryLabel' : 'asset.historyLabel', { name: account.name })}
            owed={debt}
          />
        </Card>
      )}
      {debt && account.loan && (
        <LoanCard account={account} accounts={model.allAccounts} onEdit={() => onEdit(account)} />
      )}
      {/* A loan's estimates start from its terms: the way to add them is on its own page too. */}
      {debt && !account.loan && account.type !== 'overdraft' && (
        <Card
          title={t('page.noTerms')}
          action={
            <Button variant="secondary" size="sm" onClick={() => onEdit(account)}>
              {t('page.editTerms')}
            </Button>
          }
        >
          <p className="form-hint">{t('page.loanHint')}</p>
        </Card>
      )}
      {loans.map(loan => (
        <LoanCard key={loan.id} account={loan} accounts={model.allAccounts} onEdit={() => onEdit(loan)} />
      ))}
      <Card title={t(debt ? 'asset.balances' : 'asset.values')}>
        {entries.length < 2 && <p className="form-hint">{t(debt ? 'asset.oneBalance' : 'asset.oneValue')}</p>}
        <ul className="recurring-list" aria-label={t(debt ? 'asset.balances' : 'asset.values')}>
          {[...entries].reverse().map((entry, i, list) => {
            const before = list[i + 1];
            const step = before ? entry.value - before.value : 0;
            return (
              <li key={entry.date} className="upcoming-row">
                <span>{shortDate(entry.date)}</span>
                <small className={good(step)}>
                  {before && step !== 0 ? format(step, account.currency, { sign: true }) : ''}
                </small>
                <strong className="num">{money(entry.value)}</strong>
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
