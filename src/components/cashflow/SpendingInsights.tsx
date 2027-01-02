// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Spending insights: categories against usual, and recurring payments with their monthly cost and due date.
import '../../i18n/text/insights';

import { Pencil, Plus, Repeat } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { localDate } from '../../../shared/core/period.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { getSpending, peek, type RecurringPayment, type SpendingInsights as Insights } from '../../lib/api';
import { categoryName } from '../../lib/categoryName';
import { factsText } from '../../lib/listText';
import { colorFor, shortDate } from '../../lib/model';
import { placesOf } from '../../lib/netWorthWhy';
import { formatNumber, sameAmount } from '../../lib/numbers.mjs';
import { Avatar } from '../identity/Avatar';
import { Held } from '../ui/Held';
import { Button } from '../ui/primitives/button';
import { useLastRows } from '../ui/Steady';
import { Card, Empty, InfoTip, ReadFailed, useBarWidth } from '../ui/ui';
import { AddRecurring, ConfirmedMark, HiddenRecurring, ManageRecurring } from './Recurring';

const SHOWN = 6;
const today = () => localDate();

/** Two lists as long as they show and one more, for the room they take while the real ones are read: their numbers are never shown. */
const STAND_IN: Insights = {
  changes: {
    from: '',
    to: '',
    soFar: true,
    unit: 'month',
    compared: [{ from: '', to: '' }],
    currency: 'EUR', // convention: allow text (a stand-in never shown)
    total: 1,
    usual: 2,
    unconverted: 0,
    categories: Array.from({ length: SHOWN + 1 }, (_, i) => ({ name: `${i}`, current: 1, usual: 1, change: 1 })),
  },
  recurring: {
    currency: '',
    items: Array.from({ length: SHOWN + 1 }, (_, i) => ({
      id: `${i}`,
      name: '…',
      match: '',
      accountId: '',
      category: '',
      cadence: 'monthly' as const,
      count: 1,
      first: '2000-01-01',
      last: '2000-01-01',
      next: '2000-01-01',
      amount: '1',
      currency: '',
      value: 1,
      monthly: 1,
      change: null,
      active: true,
    })),
    monthly: 1,
    yearly: 1,
    hidden: [],
    unconverted: 0,
    upcoming: { days: 30, total: 1, items: [] },
    ready: { total: 0, perMonth: 0, items: [] },
  },
};

/** Insights for the selected period and account; `onCategory` filters the transactions list. */
export function SpendingInsights({
  accountId,
  onCategory,
  bill,
}: {
  accountId?: string;
  onCategory: (name: string) => void;
  /** A recurring payment to open, from a bill due on Overview. */
  bill?: string;
}) {
  const { t } = useTranslation('insights');
  const { period, revision } = useData();
  const { currency, fx } = usePreferences();
  const query = { from: period.start, to: period.end, accountId, currency };
  const read = useRead(
    () => getSpending(query),
    [period.start, period.end, accountId, currency],
    () => peek<Insights>('spending', query) ?? null,
    [fx?.date ?? null, revision],
  );
  const data = read.data;
  const compared = useLastRows('cash-flow-compared', data ? comparedRows(data.changes).length : null, SHOWN);
  const recurring = useLastRows(
    'cash-flow-recurring',
    data ? data.recurring.items.filter(item => item.active).length : null,
    SHOWN,
  );
  if (!data) {
    const { changes, recurring: bills } = STAND_IN;
    return read.failed ? (
      <ReadFailed what={t('readWhat')} onRetry={read.retry} />
    ) : (
      <Held label={t('title')}>
        <div className="grid-2">
          <ComparedWithUsual
            data={{ ...changes, categories: changes.categories.slice(0, compared) }}
            onCategory={onCategory}
            ahead={period.start > today()}
          />
          <Recurring data={{ ...bills, items: bills.items.slice(0, recurring) }} onChange={read.retry} />
        </div>
      </Held>
    );
  }
  return (
    <>
      {/* The last figures stay on show when they couldn't be read again, and say so. */}
      {read.failed && <ReadFailed what={t('readWhat')} onRetry={read.retry} />}
      <div className="grid-2">
        <ComparedWithUsual data={data.changes} onCategory={onCategory} ahead={period.start > today()} />
        <Recurring data={data.recurring} onChange={read.retry} bill={bill} />
      </div>
    </>
  );
}

/** What differs from usual, and what can't be told: a category with a payment no exchange rate converts. */
const comparedRows = (data: Insights['changes']) =>
  data.categories.filter(c => (c.change === null ? data.compared.length > 0 : Math.abs(c.change) >= 0.5));

function ComparedWithUsual({
  data,
  onCategory,
  ahead,
}: {
  data: Insights['changes'];
  onCategory: (name: string) => void;
  /** The period hasn't begun: nothing is spent yet, so nothing is less than usual. */
  ahead: boolean;
}) {
  const barWidth = useBarWidth();
  const { t } = useTranslation('insights');
  const { format, hidden } = usePreferences();
  const [all, setAll] = useState(false);
  const compared = data.compared.length;
  const unit = data.unit === 'month' ? 'month' : 'period';
  const subtitle = !compared
    ? t('comparisonsStart')
    : data.soFar
      ? t(`soFar.${unit}`, { count: compared })
      : t(`against.${unit}`, { count: compared });
  const difference = data.usual === null || data.total === null ? null : data.total - data.usual;
  const rows = comparedRows(data);
  const shown = all ? rows : rows.slice(0, SHOWN);
  const max = Math.max(1, ...shown.map(c => Math.max(c.current ?? 0, c.usual ?? 0)));
  return (
    <Card title={t('title')} subtitle={ahead ? undefined : subtitle}>
      {ahead ? (
        <Empty title={t('notStarted')}>{t('notStartedText')}</Empty>
      ) : !compared || !rows.length ? (
        <Empty title={compared ? t('asUsual') : t('notEnough')}>{compared ? t('everyClose') : t('afterMonth')}</Empty>
      ) : (
        <>
          {data.unconverted > 0 && (
            <p className="muted" role="status">
              {t('unconverted', { count: data.unconverted })}
            </p>
          )}
          {data.total !== null && (
            <p className="usual-summary">
              <Trans
                t={t}
                i18nKey="spent"
                components={[
                  <strong key="amount" className="num">
                    {format(data.total)}
                  </strong>,
                ]}
              />
              {difference !== null && Math.abs(difference) >= 0.5 && (
                <>
                  {', '}
                  <span className={difference > 0 ? 'negative' : 'positive'}>
                    {t(difference > 0 ? 'moreThanUsual' : 'lessThanUsual', { amount: format(Math.abs(difference)) })}
                  </span>
                </>
              )}
            </p>
          )}
          {shown.some(c => c.usual) && (
            <p className="usual-key muted">
              <i aria-hidden="true" /> {t('usualKey')}
              {/* Each usual amount in figures: the marks on the bars only place them. */}
              <InfoTip label={t('usualKey')}>
                {shown
                  .filter(c => c.usual)
                  .map(c => (
                    <span key={c.name} className="usual-amount">
                      {categoryName(c.name)} <b className="num">{format(c.usual!)}</b>
                    </span>
                  ))}
              </InfoTip>
            </p>
          )}
          <ul className="usual-list">
            {shown.map(c => (
              <li key={c.name}>
                <button
                  className="usual-row"
                  onClick={() => onCategory(c.name)}
                  title={t('showTransactions', { name: categoryName(c.name) })}
                >
                  <span className="category-name">
                    <i style={{ background: colorFor(c.name) }} />
                    {categoryName(c.name)}
                  </span>
                  {/* The difference as a figure; what usual is, on the bar, behind the key's info sign, and in words here for a screen reader. */}
                  {c.change === null ? (
                    <small className="usual-change">{t('changeUnknown')}</small>
                  ) : (
                    <small className={`usual-change num ${c.change > 0 ? 'negative' : 'positive'}`}>
                      <span aria-hidden="true">{format(c.change, undefined, { sign: true })}</span>
                      <span className="sr-only">
                        {factsText([
                          t(c.change > 0 ? 'more' : 'less', { amount: format(Math.abs(c.change)) }),
                          c.usual ? t('usually', { amount: format(c.usual) }) : t('newThisPeriod'),
                        ])}
                      </span>
                    </small>
                  )}
                  <strong className="num">{c.current === null ? '—' : format(c.current)}</strong>
                  {/* One bar for this period, with a tick where usual spending would reach. */}
                  <span className="usual-bars" aria-hidden="true">
                    <span style={{ width: barWidth(c.current ?? 0, max), background: colorFor(c.name) }} />
                    {c.usual && !hidden ? (
                      <span
                        className="usual-mark"
                        style={{ insetInlineStart: `${Math.min(100, (c.usual / max) * 100)}%` }}
                      />
                    ) : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {rows.length > SHOWN && (
            <button className="text-button" onClick={() => setAll(!all)}>
              {all ? t('showFewer') : t('showAll', { count: rows.length })}
            </button>
          )}
        </>
      )}
    </Card>
  );
}

function Recurring({ data, onChange, bill }: { data: Insights['recurring']; onChange: () => void; bill?: string }) {
  const { t } = useTranslation('insights');
  const { format } = usePreferences();
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState<RecurringPayment | null>(null);
  const [adding, setAdding] = useState(false);
  // A bill opened from Overview: its own details once, or a word that it's gone (never another bill in its place).
  const [gone, setGone] = useState(false);
  const opened = useRef('');
  useEffect(() => {
    if (!bill || opened.current === bill) return;
    opened.current = bill;
    // The link has done its work: the page's own address drops it before the details take their Back step, so a
    // reload, a copied link or coming back later opens nothing by itself.
    const [path, query = ''] = window.location.hash.split('?');
    const rest = new URLSearchParams(query);
    rest.delete('bill');
    window.history.replaceState(window.history.state, '', `${path}${rest.size ? `?${rest}` : ''}`);
    const found = data.items.find(item => item.id === bill);
    setGone(!found);
    if (found) setEditing(found);
  }, [bill, data.items]);
  const closed = (changed: boolean) => {
    setEditing(null);
    setAdding(false);
    if (changed) onChange();
  };
  const active = data.items.filter(r => r.active);
  const stopped = data.items.filter(r => !r.active);
  return (
    <Card
      title={t('recurringTitle')}
      action={
        <button className="text-button" onClick={() => setAdding(true)}>
          <Plus size={14} /> {t('add')}
        </button>
      }
      subtitle={
        active.length ? (
          <>
            {/* The amount is a child, never parsed as markup. */}
            <Trans
              t={t}
              i18nKey="aboutAMonth"
              components={[
                <span key="amount" className="nowrap">
                  {format(data.monthly)}
                </span>,
              ]}
            />
            {', '}
            {factsText([
              t('payments', { count: active.length }),
              // Said once: what's due soon only when it isn't the same figure as the month's.
              data.upcoming.items.length > 0 &&
                !sameAmount(data.upcoming.total, data.monthly, placesOf(data.currency)) &&
                t('dueIn', { amount: format(data.upcoming.total), days: data.upcoming.days }),
            ])}
          </>
        ) : (
          t('foundFromRhythm')
        )
      }
    >
      {gone && (
        <p className="alert note" role="status">
          {t('billGone')}
        </p>
      )}
      {data.unconverted > 0 && (
        <p className="muted recurring-currency" role="status">
          {t('billsUnconverted', { count: data.unconverted })}
        </p>
      )}
      {active.length > 0 &&
        data.otherCurrencies?.map(c => (
          <p key={c.currency} className="muted recurring-currency">
            {t('otherCurrency', {
              count: c.count,
              currency: c.currency,
              amount: format(Number(c.amount), c.currency),
              value: format(c.value),
              move: format(c.value / 10),
            })}
          </p>
        ))}
      {editing && <ManageRecurring item={editing} onClose={closed} />}
      {adding && <AddRecurring onClose={closed} />}
      {!data.items.length ? (
        <Empty
          title={t('noneFound')}
          icon={<Repeat size={20} />}
          actions={
            <Button variant="secondary" onClick={() => setAdding(true)}>
              {t('addRecurring')}
            </Button>
          }
        >
          {t('showUpAfter')}
        </Empty>
      ) : (
        <>
          <ul className="recurring-list">
            {(all ? active : active.slice(0, SHOWN)).map(r => (
              <RecurringRow key={r.id} r={r} currency={data.currency} onManage={() => setEditing(r)} />
            ))}
          </ul>
          {active.length > SHOWN && (
            <button className="text-button" onClick={() => setAll(!all)}>
              {all ? t('showFewer') : t('showAll', { count: active.length })}
            </button>
          )}
          {stopped.length > 0 && (
            <details className="recurring-stopped">
              <summary>{t('stopped', { count: stopped.length })}</summary>
              <ul className="recurring-list">
                {stopped.map(r => (
                  <RecurringRow key={r.id} r={r} currency={data.currency} onManage={() => setEditing(r)} />
                ))}
              </ul>
            </details>
          )}
        </>
      )}
      <HiddenRecurring items={data.hidden} onChange={onChange} />
    </Card>
  );
}

function RecurringRow({ r, currency, onManage }: { r: RecurringPayment; currency: string; onManage: () => void }) {
  const { t } = useTranslation('insights');
  const { format } = usePreferences();
  // Shown in the reporting currency; the bill's own currency underneath when it differs.
  const original = r.currency !== currency;
  return (
    <li className="recurring-row">
      <Avatar label={r.name} size={32} />
      <span className="recurring-what">
        <strong>
          {r.name} {r.confirmed && <ConfirmedMark />}
        </strong>
        <small>
          {factsText([
            t(`cadence.${r.cadence}`),
            !r.active
              ? t('last', { date: shortDate(r.last) })
              : r.paid
                ? t('paid', { date: shortDate(r.paid.date) })
                : r.next < today()
                  ? t('due', { date: shortDate(r.next) })
                  : t('next', { date: shortDate(r.next) }),
            r.active && r.ends && t(r.ends < today() ? 'ended' : 'ends', { date: shortDate(r.ends) }),
          ])}
          {r.change && (
            <span className={r.change.percent > 0 ? 'negative' : 'positive'}>
              {', '}
              {t(r.change.percent > 0 ? 'up' : 'down', { percent: formatNumber(Math.abs(r.change.percent), 0) })}
            </span>
          )}
        </small>
      </span>
      <span className="recurring-amount num">
        {format(r.value)}
        {original && <small>{format(Number(r.amount), r.currency)}</small>}
      </span>
      <button className="text-button" aria-label={t('manage', { name: r.name })} onClick={onManage}>
        <Pencil size={13} />
      </button>
    </li>
  );
}
