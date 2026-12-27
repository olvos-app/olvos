// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Money you expect back (a shared bill, a work expense) and how much of it is still to come; hidden when nothing is.
import '../../i18n/text/cashflow';

import { useTranslation } from 'react-i18next';

import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { getOwedBack, type OwedBack as Owed, peek } from '../../lib/api';
import { shortDate } from '../../lib/model';
import { Card, ReadFailed } from '../ui/ui';

export function OwedBack() {
  const { t } = useTranslation('cashflow');
  const { workspace, revision } = useData();
  const { format } = usePreferences();
  const read = useRead<Owed | null>(
    () => (workspace ? getOwedBack() : Promise.resolve(null)),
    [Boolean(workspace)],
    () => peek<Owed>('paybacks') ?? null,
    [revision],
  );
  const data = read.data;
  if (!data && read.failed) {
    return (
      <Card title={t('owed.title')}>
        <ReadFailed what={t('owed.readWhat')} onRetry={read.retry} />
      </Card>
    );
  }
  if (!data?.items.length) return null;
  return (
    <Card title={t('owed.title')} surface="working" className="owed-back">
      <p className="owed-total">
        {data.totals.map(total => (
          <strong key={total.currency} className="num">
            {format(Number(total.left), total.currency)}
          </strong>
        ))}
        <span className="muted">{t('owed.left', { count: data.items.length })}</span>
      </p>
      <ul className="owed-list">
        {data.items.map(item => (
          <li key={item.id}>
            <div className="owed-name">
              <span>{item.description}</span>
              <small className="muted">
                {[
                  shortDate(item.date),
                  item.account,
                  Number(item.received) > 0
                    ? t('owed.received', { amount: format(Number(item.received), item.currency) })
                    : '',
                  Number(item.pending) > 0
                    ? t('owed.pending', { amount: format(Number(item.pending), item.currency) })
                    : '',
                  item.by ? t('owed.by', { date: shortDate(item.by) }) : '',
                ]
                  .filter(Boolean)
                  .join(', ')}
              </small>
            </div>
            <div className="owed-amount">
              <strong className="num">{format(Number(item.left), item.currency)}</strong>
              {item.late && <span className="chip warn">{t('owed.late')}</span>}
            </div>
          </li>
        ))}
      </ul>
      <p className="form-hint">{t('owed.hint')}</p>
    </Card>
  );
}
