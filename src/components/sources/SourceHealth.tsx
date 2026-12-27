// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Health beside affected totals. Only reads local connection metadata, never contacts a bank.
import '../../i18n/text/health';

import * as Popover from '@radix-ui/react-popover';
import { ChevronDown, TriangleAlert } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { sourceIssues, waitsForRetry } from '../../../shared/app/sourcehealth.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { useData } from '../../app/data';
import { useRoute } from '../../app/router';
import { useRead } from '../../app/useRead';
import { api } from '../../lib/api';
import { handKept, shortDate } from '../../lib/model';
import type { Account } from '../../types';
import { AccountAvatar } from '../identity/Avatar';

type Health = {
  id: string;
  status: string;
  lastError?: string;
  nextSyncAt?: string | null;
  consentExpiresAt?: string | null;
};
const ASSETS = 'assets';

/** `area`: the page's attention area, open on the page (Overview): the most urgent account with its one action, the rest
 *  one press away. Otherwise a quiet chip that lists them when pressed. */
export function SourceHealth({
  accounts,
  variant = 'chip',
  otherwise = null,
}: {
  accounts: Account[];
  variant?: 'chip' | 'area';
  /** Shown instead when no account has anything to say. */
  otherwise?: ReactNode;
}) {
  const { t } = useTranslation('health');
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const { revision, insights } = useData();
  const { navigate } = useRoute();
  const key = accounts
    .filter(a => a.source && a.source.providerId !== 'demo')
    .map(a => a.source!.connectionId)
    .sort()
    .join('|');
  const read = useRead(
    () =>
      key
        ? api<{ connections: Health[] }>('sources').then(result => result.connections)
        : Promise.resolve<Health[]>([]),
    [key],
    () => null,
    [revision],
  );
  const connections = read.data ?? [];
  const error = read.failed;
  const affected = accounts
    .filter(a => a.source?.providerId !== 'demo')
    .map(account => ({
      account,
      issues: sourceIssues(
        account,
        connections.find(c => c.id === account.source?.connectionId),
        insights?.accounts[account.id]?.change,
        localDate(),
      ),
    }))
    .filter(row => row.issues.length);
  if (!affected.length && !error) {
    // Nothing to say so far: a chip's place knows it is still being read, and nobody hears it.
    return variant === 'chip' && key && !read.data ? <span hidden aria-busy="true" /> : otherwise;
  }
  const urgent = accounts.filter(account => {
    const connection = connections.find(c => c.id === account.source?.connectionId);
    return (
      connection &&
      !waitsForRetry(connection) &&
      (['expired', 'disconnected', 'error', 'authorizing'].includes(connection.status) ||
        connection.lastError ||
        (connection.consentExpiresAt && connection.consentExpiresAt.slice(0, 10) < localDate()))
    );
  });
  const isUrgent = (account: Account) => urgent.includes(account);
  // Accounts whose only issue is a gap in the past are working; their count is said apart from ones to fix.
  const historyOnly = (row: (typeof affected)[number]) => row.issues.every(issue => issue.history);
  const title = error
    ? t('sources.couldNotCheck')
    : affected.every(historyOnly)
      ? t('sources.historyGaps', { count: affected.length })
      : t('sources.reviewData', { count: affected.length });
  // A history gap is looked at on the account's own page (cards and loans live in Cash flow, coins in Investments); a
  // connection on Sources; a value kept by hand where it is kept.
  const go = (row: (typeof affected)[number]) =>
    historyOnly(row)
      ? ['Cash', 'Debt'].includes(row.account.kind)
        ? navigate('cash-flow', row.account.id)
        : ['Investments', 'Crypto'].includes(row.account.kind)
          ? navigate('investments', row.account.id)
          : navigate(ASSETS)
      : navigate(row.account.source && !handKept(row.account) ? 'sources' : ASSETS);
  const actionLabel = (row: (typeof affected)[number]) =>
    historyOnly(row)
      ? ['Cash', 'Debt', 'Investments', 'Crypto'].includes(row.account.kind)
        ? t('sources.seeAccount')
        : t('sources.seeAccounts')
      : t(row.account.source && !handKept(row.account) ? 'sources.open' : 'sources.reviewValuation');
  // Each account with what is wrong in a few words and the one thing to do about it; inside a popover, the action
  // closes it.
  const rows = (list: typeof affected, inPopover: boolean) => (
    <ul className="health-list">
      {list.map(row => {
        const { account, issues } = row;
        const action = (
          <button className="text-button" onClick={() => go(row)}>
            {actionLabel(row)}
          </button>
        );
        return (
          <li key={account.id}>
            <AccountAvatar account={account} size={32} />
            <span className="grow">
              <strong>{account.name}</strong>
              {issues.map(issue => (
                <small key={issue.key}>
                  {issue.key === 'cashIncomplete' && issue.date && issue.until
                    ? t('sources.issues.cashBetween', { from: shortDate(issue.date), to: shortDate(issue.until) })
                    : issue.key === 'cashIncomplete' && issue.until
                      ? t('sources.issues.cashUntil', { date: shortDate(issue.until) })
                      : issue.key === 'cashIncomplete' && issue.date
                        ? t('sources.issues.cashFrom', { date: shortDate(issue.date) })
                        : t(`sources.issues.${issue.key}`, { count: issue.count ?? 0 })}
                </small>
              ))}
            </span>
            {inPopover ? <Popover.Close asChild>{action}</Popover.Close> : action}
          </li>
        );
      })}
    </ul>
  );
  if (variant === 'area') {
    // The most urgent first; none is left out, the rest wait behind Show all.
    const ordered = [...affected].sort((a, b) => Number(isUrgent(b.account)) - Number(isUrgent(a.account)));
    return (
      <aside
        className={`source-health attention-area card surface-insight attention${urgent.length ? ' urgent' : ''}`}
        aria-label={t('sources.label')}
      >
        <p className="attention-title">
          <TriangleAlert size={16} aria-hidden />
          {title}
        </p>
        {error && (
          <button className="text-button" onClick={read.retry}>
            {t('sources.retry')}
          </button>
        )}
        {/* The rest unfold in the card itself, pushing what is under it down, never floating over the next card. */}
        <div id={listId}>{rows(expanded ? ordered : ordered.slice(0, 1), false)}</div>
        {ordered.length > 1 && (
          <button
            type="button"
            className="text-button attention-more"
            aria-expanded={expanded}
            aria-controls={listId}
            onClick={() => setExpanded(open => !open)}
          >
            {expanded ? t('sources.showFewer') : t('sources.showAll', { count: ordered.length })}
            <ChevronDown size={14} aria-hidden className={expanded ? 'flipped' : undefined} />
          </button>
        )}
      </aside>
    );
  }
  // One quiet chip by default; an account that can't sync at all makes it urgent.
  return (
    <aside className="source-health" aria-label={t('sources.label')}>
      <Popover.Root>
        <Popover.Trigger className={`health-chip${urgent.length ? ' urgent' : ''}`}>
          <TriangleAlert size={14} aria-hidden />
          {title}
          <ChevronDown size={14} aria-hidden />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content className="health-pop" align="start" sideOffset={6} collisionPadding={12}>
            {/* Status unreadable: what is known is still listed, with a retry. */}
            {error && (
              <button className="text-button" onClick={read.retry}>
                {t('sources.retry')}
              </button>
            )}
            {rows(affected, true)}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </aside>
  );
}
