// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// When locked money comes free, soonest first: the day when known, else only the year (never turned into a day).
// Amounts are today's balances in each account's currency; bonds with a maturity date are listed on that day.
import '../../i18n/text/accounts';

import { CalendarClock, LockKeyhole } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { comingFree, countedOn } from '../../../shared/accounts/accountstatus.mjs';
import { owned } from '../../../shared/core/domain.mjs';
import { DAY, localDate } from '../../../shared/core/period.mjs';
import { usePreferences } from '../../app/preferences';
import { useModel } from '../../app/useModel';
import { shortDate } from '../../lib/model';
import type { Account } from '../../types';
import { AccountAvatar } from '../identity/Avatar';
import { Card } from '../ui/ui';

export function ComingFree({ accounts, onEdit }: { accounts: Account[]; onEdit: (account: Account) => void }) {
  const { t } = useTranslation('accounts');
  const { format, currency } = usePreferences();
  const model = useModel();
  const today = localDate();
  type Row = {
    key: string;
    account: Account;
    name: string;
    year: number;
    date: string | null;
    /** Unknown for a bond whose value today isn't known. */
    amount: number | null;
    bond: boolean;
  };
  // An account no statement has said the balance of has no amount to free: it isn't listed as freeing nothing.
  const locked: Row[] = (comingFree(accounts, today) as { account: Account; year: number; date: string | null }[])
    .filter(row => !row.account.balanceUnknown)
    .map(row => ({
      ...row,
      key: row.account.id,
      name: row.account.name,
      amount: Number(owned(row.account)),
      bond: false,
    }));
  // A locked account is listed whole on the day it opens: a bond inside it comes back into money still locked.
  const lockedIds = new Set(locked.map(row => row.account.id));
  const bonds: Row[] = (countedOn(accounts, today) as Account[])
    .filter(account => account.kind !== 'Debt' && !lockedIds.has(account.id))
    .flatMap(account =>
      (model.insightsFor(account)?.holdings ?? [])
        .filter(holding => holding.maturity && holding.maturity > today)
        .map(holding => ({
          key: `${account.id}:${holding.key}`,
          account,
          name: holding.name,
          year: Number(holding.maturity!.slice(0, 4)),
          date: holding.maturity!,
          // The account's share of it, as everywhere a holding is counted.
          amount: holding.value === null ? null : Number(owned(account, holding.value)),
          bond: true,
        })),
    );
  const rows = [...locked, ...bonds].sort(
    (a, b) => (a.date ?? `${a.year}-12-31`).localeCompare(b.date ?? `${b.year}-12-31`) || a.name.localeCompare(b.name),
  );
  if (!rows.length) return null;
  const thisYear = Number(today.slice(0, 4));
  // Each in the currencies it is held in, never added across them. One bond of unknown value leaves its currency without
  // a total.
  const sum = (list: Row[]) => {
    const totals = new Map<string, number | null>();
    for (const { account, amount } of list) {
      const before = totals.has(account.currency) ? totals.get(account.currency)! : 0;
      totals.set(account.currency, before === null || amount === null ? null : before + amount);
    }
    return [...totals];
  };
  const totals = [
    { label: t('free.locked'), amounts: sum(locked), Icon: LockKeyhole },
    { label: t('free.bonds'), amounts: sum(bonds), Icon: CalendarClock },
  ].filter(total => total.amounts.length);
  // The years ahead as one line, from this year to the last lock: where on it each account opens.
  const last = Math.max(...rows.map(row => row.year), thisYear + 1);
  const span = last - thisYear;
  const at = (row: (typeof rows)[number]) => {
    const year = row.date ? Number(row.date.slice(0, 4)) + (Number(row.date.slice(5, 7)) - 1) / 12 : row.year;
    return Math.max(0, Math.min(100, ((year - thisYear) / span) * 100));
  };
  const away = (row: (typeof rows)[number]) => {
    if (row.date) {
      const days = Math.round((Date.parse(row.date) - Date.parse(today)) / DAY);
      if (days < 61) return t('free.inDays', { count: days });
      if (days < 730) return t('free.inMonths', { count: Math.round(days / 30.44) });
    }
    return t('free.inYears', { count: Math.max(1, row.year - thisYear) });
  };
  return (
    <Card title={t('free.title')} subtitle={t('free.subtitle')}>
      {totals.map(({ label, amounts, Icon }) => (
        <p key={label} className="free-totals">
          <Icon size={15} aria-hidden="true" />
          <span>
            {label}{' '}
            {amounts.map(([code, total], i) => (
              <strong key={code} className="num">
                {i > 0 && <span className="muted">, </span>}
                {total === null ? '—' : format(total, code)}
              </strong>
            ))}
          </span>
        </p>
      ))}
      <div
        className="free-line"
        role="img"
        aria-label={t('free.line', { from: thisYear, to: last, count: rows.length })}
      >
        <span className="free-track">
          {rows.map(row => (
            <i key={row.key} className={row.date ? 'exact' : undefined} style={{ insetInlineStart: `${at(row)}%` }} />
          ))}
        </span>
        <span className="meter-ends">
          <small>{thisYear}</small>
          <small>{last}</small>
        </span>
      </div>
      <ol className="held-calendar">
        {rows.map(row => {
          const { account } = row;
          const converted =
            account.currency === currency || row.amount === null
              ? null
              : model.value(String(row.amount), account.currency);
          return (
            <li key={row.key} className="held-event free-row">
              <span className="held-event-date">
                <strong>{row.date ? shortDate(row.date) : t('free.during', { year: row.year })}</strong>
                <small className="muted">{away(row)}</small>
              </span>
              <AccountAvatar account={account} />
              <span className="held-event-text">
                {row.bond ? (
                  <strong>{row.name}</strong>
                ) : (
                  <button className="news-listing" onClick={() => onEdit(account)}>
                    {account.name}
                  </button>
                )}
                <small className="muted">
                  {row.bond
                    ? t('free.matures', { account: account.name })
                    : row.date
                      ? t('free.exact')
                      : t('free.yearOnly')}
                </small>
              </span>
              <span className="free-amount">
                <strong className="num">{row.amount === null ? '—' : format(row.amount, account.currency)}</strong>
                {converted !== null && (
                  <small className="muted num">{t('free.about', { value: format(converted) })}</small>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      <p className="form-hint">{t('free.note')}</p>
    </Card>
  );
}
