// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Why a net worth line has estimated days: each account behind them, the days, and how its values were made.
import '../../i18n/text/overview';

import * as Popover from '@radix-ui/react-popover';
import { ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { EstimateSource } from '../../app/useModel';
import type { AccountInsights } from '../../lib/api';
import { shortDate } from '../../lib/model';
import type { Account } from '../../types';
import { AccountAvatar } from '../identity/Avatar';

const span = (first: string, last: string) =>
  first === last ? shortDate(first) : `${shortDate(first)} – ${shortDate(last)}`;

export function EstimateSources({
  sources,
  accounts,
  insights,
  allDays,
}: {
  sources: EstimateSource[];
  accounts: Account[];
  insights: Record<string, AccountInsights | undefined>;
  /** Every day drawn is an estimate: said as such, not as a part of the line. */
  allDays: boolean;
}) {
  const { t } = useTranslation('overview');
  const named = sources.flatMap(source => {
    const account = accounts.find(a => a.id === source.accountId);
    return account ? [{ ...source, account }] : [];
  });
  // How a rebuilt account's values were made, from what its source says about the rebuild.
  const how = (source: (typeof named)[number]) => {
    if (source.reason === 'carried') return t('page.estimates.carried');
    const facts = insights[source.accountId]?.estimate;
    return [
      t('page.estimates.rebuilt'),
      facts?.cash === 'balance'
        ? t('page.estimates.cashBalance')
        : facts?.cash === 'running-sum'
          ? t('page.estimates.cashSum')
          : '',
      facts?.anchored ? t('page.estimates.anchored', { date: shortDate(facts.anchored.date) }) : '',
    ]
      .filter(Boolean)
      .join(' ');
  };
  const title = allDays ? t('page.estimates.all') : t('page.includesEstimated');
  if (!named.length) return <span className="hero-estimated">{title}</span>;
  return (
    <Popover.Root>
      <Popover.Trigger className="text-button hero-estimated">
        {title}
        <ChevronDown size={14} aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="health-pop"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          aria-label={t('page.estimates.label')}
        >
          <p className="form-hint">{t('page.estimates.lead')}</p>
          <ul className="health-list">
            {named.map(source => (
              <li key={`${source.accountId}:${source.reason}`}>
                <AccountAvatar account={source.account} size={32} />
                <span className="grow">
                  <strong>{source.account.name}</strong>
                  <small>
                    {t('page.estimates.days', { count: source.days, dates: span(source.first, source.last) })}
                  </small>
                  <small>{how(source)}</small>
                </span>
              </li>
            ))}
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
