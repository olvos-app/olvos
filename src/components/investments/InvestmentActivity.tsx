// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Investments → Activity: every source's own records in one list by day, filtered by type, source or text.
import '../../i18n/text/activity';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { getHistory, type HistoryPage } from '../../lib/api';
import { shortDate } from '../../lib/model';
import { toneOf } from '../../lib/numbers.mjs';
import type { Account } from '../../types';
import { LoadState } from '../ui/LoadState';
import { SelectField } from '../ui/SelectField';
import { Card, ReadFailed, Segmented } from '../ui/ui';

type Row = {
  date: string;
  kind: string;
  description: string;
  amount: string;
  currency: string;
  symbol?: string;
  name?: string;
  quantity?: string;
  price?: string;
  unitPrice?: string;
  contributor?: 'you' | 'employer';
  accountId: string;
  accountName: string;
};
const GROUPS = {
  all: null,
  trades: ['TradeOpen', 'TradeClose'],
  income: ['Dividend', 'Interest', 'Staking'],
  cash: ['Deposit', 'Withdrawal', 'Transfer', 'CopyTransfer'],
  costs: ['Fee', 'Tax'],
} as const;
type Group = keyof typeof GROUPS;
const KINDS = [
  'TradeOpen',
  'TradeClose',
  'Dividend',
  'Interest',
  'Staking',
  'Deposit',
  'Withdrawal',
  'Transfer',
  'CopyTransfer',
  'Fee',
  'Tax',
  'Adjustment',
] as const;

export function InvestmentActivity({ accounts, initialQuery = '' }: { accounts: Account[]; initialQuery?: string }) {
  const { t } = useTranslation('activity');
  const { format, unitPrice, units } = usePreferences();
  const { revision } = useData();
  const [group, setGroup] = useState<Group>('all');
  const [source, setSource] = useState('all');
  const [query, setQuery] = useState(initialQuery);
  const [page, setPage] = useState(0);
  const [answer, setAnswer] = useState<{ filter: string; page: number; result: HistoryPage<Row> } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const filter = JSON.stringify([group, source, query]);
  const data = answer?.result ?? null;
  /** The rows on screen answer an earlier filter or page: faded until the new ones come. */
  const updating = !!answer && !failed && (answer.filter !== filter || answer.page !== page);
  useEffect(() => {
    let live = true;
    setFailed(false);
    const timer = window.setTimeout(
      () =>
        getHistory<Row>({
          kind: 'activity',
          ...(GROUPS[group] ? { kinds: [...GROUPS[group]!] } : {}),
          ...(source !== 'all' ? { accountIds: [source] } : {}),
          query,
          page,
          pageSize: 25,
          sort: 'date-desc',
        })
          .then(result => live && setAnswer({ filter, page, result }))
          .catch(() => {
            if (!live) return;
            setFailed(true);
            // Rows of another page stay; rows another filter found would answer the wrong question.
            setAnswer(kept => (kept?.filter === filter ? kept : null));
          }),
      query ? 200 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [group, source, query, filter, page, revision, attempt]);
  const kindLabel = (kind: string) =>
    (KINDS as readonly string[]).includes(kind) ? t(`kinds.${kind as (typeof KINDS)[number]}`) : kind;
  // A typed price saved before it kept a name: a buy or sale on the page in the same account and currency names it. A
  // code alone may be another fund elsewhere, so no other account's name is borrowed.
  const sameFund = (row: Row) => `${row.accountId}|${row.currency}|${row.symbol}`;
  const names = new Map<string, string>();
  for (const row of data?.rows ?? []) if (row.symbol && row.name) names.set(sameFund(row), row.name);
  const days = new Map<string, Row[]>();
  for (const row of data?.rows ?? []) {
    days.set(row.date.slice(0, 10), [...(days.get(row.date.slice(0, 10)) ?? []), row]);
  }
  return (
    // On one holding's page (opened on its symbol) the card isn't about every source: no subtitle saying so.
    <Card title={t('title')} subtitle={initialQuery ? undefined : t('subtitle')}>
      <div className="activity-filters">
        <Segmented<Group>
          label={t('filters')}
          value={group}
          onChange={g => {
            setGroup(g);
            setPage(0);
          }}
          options={(Object.keys(GROUPS) as Group[]).map(g => ({ value: g, label: t(g) }))}
        />
        <div className="activity-row-filters">
          <input
            type="search"
            aria-label={t('search')}
            placeholder={t('search')}
            value={query}
            onChange={e => {
              setQuery(e.target.value);
              setPage(0);
            }}
          />
          {accounts.length > 1 && (
            <SelectField
              label={t('source')}
              value={source}
              onChange={value => {
                setSource(value);
                setPage(0);
              }}
              options={[
                { value: 'all', label: t('everySource') },
                ...accounts.map(a => ({ value: a.id, label: a.name })),
              ]}
            />
          )}
        </div>
      </div>
      {failed && <ReadFailed what={t('readWhat')} onRetry={() => setAttempt(n => n + 1)} />}
      {!data ? (
        !failed && <LoadState label={t('loading')} rows={4} />
      ) : !data.rows.length ? (
        <p className={`muted${updating ? ' updating' : ''}`}>{t('none')}</p>
      ) : (
        <div className={updating ? 'updating' : undefined} aria-busy={updating}>
          <p className="muted activity-count">{t('count', { count: data.total })}</p>
          {[...days].map(([date, rows]) => (
            <section key={date} className="activity-day" aria-label={shortDate(date)}>
              <h3 className="panel-label">{shortDate(date)}</h3>
              <ul>
                {rows.map((row, i) => {
                  const amount = Number(row.amount);
                  // A unit price typed by hand moves no money: it shows the price, never a zero amount.
                  const price = row.kind === 'Adjustment' && row.unitPrice ? Number(row.unitPrice) : null;
                  const name = row.name || (row.symbol && names.get(sameFund(row))) || '';
                  const traded =
                    row.quantity && row.price && (row.kind === 'TradeOpen' || row.kind === 'TradeClose')
                      ? t('units', {
                          units: units(row.quantity),
                          price: unitPrice(Number(row.price), row.currency),
                        })
                      : '';
                  const details = [
                    traded || (name ? '' : row.symbol ? row.description : ''),
                    row.contributor ? t(`paidBy.${row.contributor}`) : '',
                    row.accountName,
                  ].filter(Boolean);
                  return (
                    <li key={`${row.accountId}:${row.date}:${i}`}>
                      <span className={`activity-kind kind-${row.kind}`}>
                        {price !== null ? t('kinds.price') : kindLabel(row.kind)}
                      </span>
                      <span className="activity-text">
                        <strong>{name || row.symbol || row.description}</strong>
                        <small>{details.join(', ')}</small>
                      </span>
                      {price !== null ? (
                        <span className="num">{unitPrice(price, row.currency)}</span>
                      ) : (
                        <span className={`num ${toneOf(amount) ?? ''}`}>
                          {format(amount, row.currency, { sign: true })}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {data.pages > 1 && !failed && (
            <div className="activity-pages">
              <button
                className="icon-btn"
                aria-label={t('previous')}
                disabled={page === 0}
                onClick={() => setPage(page - 1)}
              >
                <ChevronLeft size={16} />
              </button>
              <span className="muted">
                {page + 1} / {data.pages}
              </span>
              <button
                className="icon-btn"
                aria-label={t('next')}
                disabled={page >= data.pages - 1}
                onClick={() => setPage(page + 1)}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
