// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Bills that come quarterly or yearly, and what to put aside each month to have each ready; hidden when there are none.
import '../../i18n/text/recurring';

import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../app/preferences';
import { shortDate } from '../../lib/model';
import { Card, ReadFailed } from '../ui/ui';
import { useRecurringRead } from './Recurring';

export function BillsReady() {
  const { t } = useTranslation('recurring');
  const { format, currency } = usePreferences();
  const read = useRecurringRead();
  const ready = read.data?.ready;
  if (read.failed && !read.data) {
    return (
      <Card title={t('ready.title')}>
        <ReadFailed what={t('ready.readWhat')} onRetry={read.retry} />
      </Card>
    );
  }
  if (!ready?.items.length) return null;
  return (
    <Card title={t('ready.title')} className="bills-ready">
      <p className="ready-total">
        <strong className="num">{format(ready.perMonth)}</strong>
        <span className="muted">{t('ready.summary', { count: ready.items.length })}</span>
      </p>
      <ul className="ready-list">
        {ready.items.map(bill => (
          <li key={bill.id}>
            <div className="ready-name">
              <span>{bill.name}</span>
              <small className="muted">{t(`ready.due.${bill.cadence}`, { date: shortDate(bill.date) })}</small>
            </div>
            <div className="ready-amount">
              <strong className="num">{format(bill.value)}</strong>
              {bill.currency !== currency && (
                <small className="muted num">{format(Number(bill.amount), bill.currency)}</small>
              )}
              {bill.late ? (
                <span className="chip warn">{t('ready.late')}</span>
              ) : (
                <small className="muted">
                  {bill.months ? t('ready.perMonth', { amount: format(bill.perMonth) }) : t('ready.now')}
                </small>
              )}
            </div>
          </li>
        ))}
      </ul>
      <p className="form-hint">{t('ready.hint')}</p>
    </Card>
  );
}
