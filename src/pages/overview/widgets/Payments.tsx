// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The latest payments in the period: date, name, category, account and amount, newest first.
import '../../../i18n/text/overview';

import { ReceiptText } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useData } from '../../../app/data';
import { usePreferences } from '../../../app/preferences';
import { useTransactionState } from '../../../app/useCashflow';
import { TransactionDetails } from '../../../components/cashflow/TransactionDetails';
import { Held } from '../../../components/ui/Held';
import { useLastRows } from '../../../components/ui/Steady';
import { type Transaction } from '../../../lib/api';
import { categoryName } from '../../../lib/categoryName';
import { colorFor, shortDate } from '../../../lib/model';
import { type WidgetDefinition } from './index';
import { Head, PAGE, ROWS, rowsOption, type WidgetProps } from './shared';

function PaymentsWidget({ options }: WidgetProps) {
  const { t } = useTranslation('overview');
  const { workspace } = useData();
  const { currency, format, value } = usePreferences();
  const rows = rowsOption(options);
  const read = useTransactionState(undefined, '', 0, rows);
  const { error, retry } = read;
  // Another period's payments never stand under this one's: while it loads, or if it fails, the card says so.
  const data = read.updating || error ? null : read.data;
  const last = useLastRows('overview-payments', data ? data.rows.length : null, workspace?.transactionCount || 1);
  const byId = new Map((workspace?.accounts ?? []).map(a => [a.id, a]));
  // A payment opens its details here, as it does in Cash flow's list.
  const [open, setOpen] = useState<Transaction | null>(null);
  return (
    <>
      <Head
        title={t('payments.title')}
        failed={error ? { what: t('payments.readWhat'), retry } : undefined}
        to={PAGE.cashFlow}
        label={t('payments.all')}
      />
      {error ? null : !data ? (
        <Held label={t('payments.title')}>
          <ul className="payment-rows">
            {Array.from({ length: Math.min(rows, last) }, (_, i) => (
              <li key={i} className="payment-row">
                <span className="payment-date">…</span>
                <span className="payment-name">
                  <strong>…</strong>
                  <small>…</small>
                </span>
                <span className="payment-category">…</span>
                <span className="payment-amount">…</span>
              </li>
            ))}
          </ul>
        </Held>
      ) : data.rows.length ? (
        <ul className="payment-rows">
          {/* The read brings a page of at least ten: the card shows as many as it was asked to. */}
          {data.rows.slice(0, rows).map(tx => {
            const account = byId.get(tx.accountId);
            const v = account ? value(tx.amount, account.currency) : null;
            const sign = tx.kind === 'Income' ? 1 : tx.kind === 'Expense' ? -1 : 0;
            return (
              <li key={tx.id}>
                <button type="button" className="payment-row" onClick={() => setOpen(tx)}>
                  <span className="payment-date">{shortDate(tx.date)}</span>
                  <span className="payment-name">
                    <strong title={tx.merchant ? tx.description : undefined}>{tx.merchant ?? tx.description}</strong>
                    {account && <small>{account.name}</small>}
                  </span>
                  {tx.category ? (
                    <span className="payment-category">
                      <i aria-hidden="true" style={{ background: colorFor(tx.category) }} />
                      <span>{categoryName(tx.category)}</span>
                    </span>
                  ) : (
                    <span />
                  )}
                  <span className={`payment-amount${sign > 0 ? ' positive' : sign === 0 ? ' muted' : ''}`}>
                    {v === null ? '—' : sign ? format(sign * v, undefined, { sign: true }) : format(v)}
                    {tx.pending && <small>{t('payments.pending')}</small>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="card-body widget-none">{t('payments.none')}</p>
      )}
      {open && (
        <TransactionDetails
          transaction={open}
          currency={byId.get(open.accountId)?.currency ?? currency}
          account={byId.get(open.accountId)?.name}
          onClose={() => {
            setOpen(null);
            retry();
          }}
        />
      )}
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'payments',
  icon: ReceiptText,
  component: PaymentsWidget,
  w: 12,
  h: 10,
  options: [ROWS],
  page: PAGE.cashFlow,
};
