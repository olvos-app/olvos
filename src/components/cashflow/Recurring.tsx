// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Correct and add recurring payments and show what's due next. The person's word wins; rejected ones stay restorable,
// and a hand-added bill's payment can be set right when matching got it wrong.
import '../../i18n/text/recurring';

import { CircleCheck, Plus, Undo2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { useRead } from '../../app/useRead';
import {
  addRecurring,
  type BillCandidate,
  editRecurring,
  getBillCandidates,
  getRecurring,
  linkBillPayment,
  peek,
  type RecurringData,
  type RecurringPayment,
  removeRecurring,
} from '../../lib/api';
import { factsText } from '../../lib/listText';
import { shortDate } from '../../lib/model';
import { amountText } from '../../lib/numbers.mjs';
import { ConfirmStep } from '../ui/ConfirmStep';
import { Button } from '../ui/primitives/button';
import { SelectField } from '../ui/SelectField';
import { Dialog, ReadFailed } from '../ui/ui';

const CADENCES = ['monthly', 'weekly', 'quarterly', 'yearly'] as const;

export function useRecurring() {
  return useRecurringRead().data;
}

/** The recurring read whole, for a card that says when it failed. */
export function useRecurringRead() {
  const { revision } = useData();
  const { currency } = usePreferences();
  // A revisit starts from the read kept in memory, so the card never flashes a placeholder.
  return useRead(
    () => getRecurring(currency),
    [currency],
    () => peek<RecurringData>('recurring', { currency }) ?? null,
    [revision],
  );
}

export function UpcomingRow({ bill }: { bill: RecurringData['upcoming']['items'][number] }) {
  const { t } = useTranslation('recurring');
  const { format, currency } = usePreferences();
  const { navigate } = useRoute();
  const row = (
    <>
      <span
        className="date-tile"
        aria-label={bill.late ? t('overdueSince', { date: shortDate(bill.date) }) : shortDate(bill.date)}
      >
        <small>{new Date(`${bill.date}T12:00:00`).toLocaleDateString(appLocale(), { month: 'short' })}</small>
        <strong>{Number(bill.date.slice(8, 10))}</strong>
      </span>
      <span className="upcoming-name">
        {bill.name}
        {bill.late && <small className="negative">{t('overdue')}</small>}
      </span>
      <span className="upcoming-amount">
        <strong className="num">{format(bill.value)}</strong>
        {/* Paid in another currency: its own amount, as the figure beside it moves with the rate. */}
        {bill.currency !== currency && (
          <small className="muted num">{format(Number(bill.amount), bill.currency)}</small>
        )}
      </span>
    </>
  );
  // A bill opens its own payment's details on Cash flow (a real control, reached by keyboard too).
  const late = bill.late ? ' late' : '';
  if (!bill.recurringId) return <li className={`upcoming-row${late}`}>{row}</li>;
  return (
    <li>
      {/* Named by what it shows (its date, name and amount), as a label must contain the visible words. */}
      <button
        className={`upcoming-row upcoming-link${late}`}
        onClick={() => navigate('cash-flow', '', { section: 'insights', bill: bill.recurringId! })}
      >
        {row}
      </button>
    </li>
  );
}

/** A hand-added bill's payment: the one that paid it, which can be taken back, or likely ones to choose from. */
function BillPayment({ item, run }: { item: RecurringPayment; run: (action: () => Promise<unknown>) => void }) {
  const { t } = useTranslation('recurring');
  const { format } = usePreferences();
  const paid = item.paid ?? null;
  const { data, failed, retry } = useRead(
    () => (paid ? Promise.resolve({ items: [] as BillCandidate[] }) : getBillCandidates(item.id)),
    [item.id, paid?.transactionId ?? null],
    () => (paid ? { items: [] } : (peek<{ items: BillCandidate[] }>('recurring/candidates', { id: item.id }) ?? null)),
  );
  if (paid) {
    return (
      <div className="bill-paid">
        <span>
          <CircleCheck size={14} className="positive" aria-hidden="true" />
          {t('paidOn', { date: shortDate(paid.date) })}
        </span>
        <strong className="num">{format(Number(paid.amount), paid.currency)}</strong>
        <button
          type="button"
          className="text-button"
          onClick={() => run(() => linkBillPayment({ id: item.id, transactionId: paid.transactionId, paid: false }))}
        >
          {t('notThis')}
        </button>
      </div>
    );
  }
  if (failed) return <ReadFailed what={t('readCandidates')} onRetry={retry} />;
  const candidates = data?.items ?? [];
  if (!candidates.length) return null;
  return (
    <div className="bill-candidates" role="group" aria-labelledby={`which-${item.id}`}>
      <small id={`which-${item.id}`}>{t('whichPayment')}</small>
      <ul className="recurring-list">
        {candidates.map(c => (
          <li key={c.id}>
            <button
              type="button"
              className="bill-candidate"
              onClick={() => run(() => linkBillPayment({ id: item.id, transactionId: c.id, paid: true }))}
            >
              <span className="recurring-what">
                <strong>{c.name || '—'}</strong>
                <small>
                  {shortDate(c.date)}
                  {c.likely && <span className="bill-likely">{t('likely')}</span>}
                </small>
              </span>
              <strong className="num">{format(Number(c.amount), c.currency)}</strong>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ManageRecurring({ item, onClose }: { item: RecurringPayment; onClose: (changed: boolean) => void }) {
  const { t } = useTranslation('recurring');
  const { format } = usePreferences();
  const [error, setError] = useState('');
  const monthBased = item.cadence !== 'weekly';
  async function run(action: () => Promise<unknown>) {
    setError('');
    try {
      await action();
      onClose(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const day = String(form.get('day') ?? '').trim();
    const ends = String(form.get('ends') ?? '').trim();
    void run(() =>
      editRecurring({
        id: item.id,
        name: String(form.get('name')),
        ...(monthBased && !item.manual ? { day: day ? Number(day) : null } : {}),
        ends: ends || null,
      }),
    );
  }
  return (
    <Dialog title={item.name} onClose={() => onClose(false)} guard>
      <p className="muted">
        {factsText([
          t('summary', {
            amount: format(Number(item.amount), item.currency),
            cadence: t(`cadences.${item.cadence as 'monthly'}`),
          }),
          item.count > 0 && t('soFar', { count: item.count }),
        ])}
      </p>
      {item.manual && <BillPayment item={item} run={action => void run(action)} />}
      <form className="form" onSubmit={submit}>
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        <label>
          {t('name')}
          <input name="name" required maxLength={60} defaultValue={item.name} />
        </label>
        {monthBased && !item.manual && (
          <label>
            {t('billingDay')}
            <input
              name="day"
              type="number"
              min={1}
              max={31}
              defaultValue={item.day ?? ''}
              placeholder={t('fromPayments')}
            />
          </label>
        )}
        <label>
          {t('ends')}
          <input name="ends" type="date" defaultValue={item.ends ?? ''} aria-describedby="recurring-ends-hint" />
          <small id="recurring-ends-hint" className="form-hint">
            {t('endsHint')}
          </small>
        </label>
        {item.manual ? (
          <ConfirmStep
            note={t('deleteNote')}
            action={t('deleteConfirm', { name: item.name })}
            onConfirm={() => run(() => removeRecurring(item.id))}
            trigger={ask => (
              <button type="button" className="text-button danger-text" onClick={ask}>
                {t('delete')}
              </button>
            )}
          />
        ) : (
          <div className="repeat-question">
            <span>{t('repeats')}</span>
            <div>
              <Button
                variant="secondary"
                type="button"

                aria-pressed={!!item.confirmed}
                onClick={() =>
                  void run(() => editRecurring({ id: item.id, status: item.confirmed ? null : 'confirmed' }))
                }
              >
                {item.confirmed ? t('confirmed') : t('yesRepeats')}
              </Button>
              <Button
                variant="secondary"
                type="button"
                onClick={() => void run(() => editRecurring({ id: item.id, status: 'wrong' }))}
              >
                {t('noHide')}
              </Button>
            </div>
          </div>
        )}
        <div className="form-actions">
          <Button variant="secondary" type="button" onClick={() => onClose(false)}>
            {t('cancel')}
          </Button>
          <Button variant="primary">{t('save')}</Button>
        </div>
      </form>
    </Dialog>
  );
}

export function AddRecurring({ onClose }: { onClose: (changed: boolean) => void }) {
  const { t } = useTranslation('recurring');
  const { currency } = usePreferences();
  const [cadence, setCadence] = useState('monthly');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setError('');
    setBusy(true);
    try {
      await addRecurring({
        name: String(form.get('name')),
        amount: amountText(String(form.get('amount'))),
        start: String(form.get('start')),
        cadence,
        currency,
      });
      onClose(true);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Dialog title={t('addTitle')} onClose={() => onClose(false)} guard>
      <form className="form" onSubmit={e => void submit(e)}>
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        <label>
          {t('name')}
          <input name="name" required maxLength={60} placeholder={t('namePlaceholder')} />
        </label>
        <div className="form-row">
          <label>
            {t('amount', { currency })}
            <input name="amount" required inputMode="decimal" />
          </label>
          <label>
            {t('next')}
            <input name="start" type="date" required defaultValue={localDate()} />
          </label>
        </div>
        <label>
          {t('howOften')}
          <SelectField
            label={t('howOften')}
            value={cadence}
            onChange={setCadence}
            options={CADENCES.map(value => ({ value, label: t(`cadences.${value}`) }))}
          />
        </label>
        <div className="form-actions">
          <Button variant="secondary" type="button" onClick={() => onClose(false)}>
            {t('cancel')}
          </Button>
          <Button variant="primary" disabled={busy}>
            <Plus size={14} /> {t('add')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function HiddenRecurring({ items, onChange }: { items: RecurringData['hidden']; onChange: () => void }) {
  const { t } = useTranslation('recurring');
  const [error, setError] = useState('');
  if (!items.length) return null;
  const restore = (id: string) => {
    setError('');
    editRecurring({ id, status: null }).then(onChange, (e: Error) => setError(e.message));
  };
  return (
    <details className="recurring-stopped">
      <summary>{t('hidden', { count: items.length })}</summary>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <ul className="recurring-list">
        {items.map(h => (
          <li key={h.id} className="upcoming-row">
            <span>{h.name}</span>
            <button className="text-button" onClick={() => restore(h.id)}>
              <Undo2 size={13} /> {t('restore')}
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function ConfirmedMark() {
  const { t } = useTranslation('recurring');
  return <CircleCheck size={13} className="positive" aria-label={t('confirmedMark')} />;
}
