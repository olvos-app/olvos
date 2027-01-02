// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Record a hand-valued asset's worth now or on a past date; each value holds until the next (steps, not a curve).
import '../../i18n/text/accounts';

import { Trash2 } from 'lucide-react';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { history, recordedOn } from '../../../shared/accounts/valuations.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { deleteValuation, saveValuation } from '../../lib/api';
import { shortDate } from '../../lib/model';
import { amountText, toneOf } from '../../lib/numbers.mjs';
import type { Account } from '../../types';
import { Button } from '../ui/primitives/button';
import { Dialog, UndoNotice } from '../ui/ui';

export function UpdateValue({ account, onClose }: { account: Account; onClose: () => void }) {
  const { t } = useTranslation('accounts');
  const { setWorkspace, workspace, refused } = useData();
  const { format } = usePreferences();
  const [error, setError] = useState('');
  const [badAmount, setBadAmount] = useState(false);
  const [deleted, setDeleted] = useState<{ date: string; amount: string; at: number } | null>(null);
  // Raised when a value is saved: the cleared form then counts as nothing typed (the dialog's guard).
  const [savedCount, setSavedCount] = useState(0);
  // What the last save recorded, said under the field: the form clears for the next one.
  const [last, setLast] = useState<{ date: string; amount: string } | null>(null);
  const current = workspace?.accounts.find(a => a.id === account.id) ?? account;
  const today = localDate();
  // As the server keeps them, with what the account says today in its place: what is shown is what a delete names.
  const entries = [...history(current)].reverse();
  async function change(action: () => ReturnType<typeof saveValuation>) {
    setError('');
    try {
      setWorkspace((await action()).workspace);
      return true;
    } catch (e) {
      // Refused over a value recorded elsewhere: the list shows it, and what is typed stays.
      setError((await refused(e)).message);
      return false;
    }
  }
  // One change at a time: each names the value it replaces, so the next waits for the one before it.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const [busy, setBusy] = useState(false);
  async function run(action: () => ReturnType<typeof saveValuation>) {
    const turn = queue.current.then(() => change(action));
    queue.current = turn;
    setBusy(true);
    const done = await turn;
    if (queue.current === turn) setBusy(false);
    return done;
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const element = event.currentTarget;
    const date = String(form.get('date'));
    const typed = String(form.get('amount'));
    const amount = amountText(typed);
    // Not a number: said beside the field, before anything is sent.
    setBadAmount(amount === 'NaN');
    if (amount === 'NaN') return;
    const saved = await run(() =>
      saveValuation({
        accountId: account.id,
        date,
        amount,
        was: recordedOn(current, date),
      }),
    );
    if (!saved) return;
    setLast({ date, amount });
    // The next value may be typed already: it stays, unsaved.
    const left = new FormData(element);
    if (left.get('amount') !== typed || left.get('date') !== date) return;
    element.reset();
    setSavedCount(n => n + 1);
  }
  return (
    // Guarded: a value typed and not saved is asked about before an outside tap or Back throws it away.
    <Dialog title={t('update.title', { name: account.name })} onClose={onClose} guard saved={savedCount}>
      <form className="form" onSubmit={e => void submit(e)}>
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        <div className="form-row">
          <label>
            {t('update.value', { currency: account.currency })}
            <input
              name="amount"
              required
              inputMode="decimal"
              autoComplete="off"
              aria-invalid={badAmount || undefined}
              aria-describedby={badAmount ? 'update-amount-error' : undefined}
              onChange={() => {
                setBadAmount(false);
                setLast(null);
              }}
            />
            {badAmount && (
              <small className="form-error" id="update-amount-error" role="alert">
                {t('update.badAmount')}
              </small>
            )}
          </label>
          <label>
            {t('update.on')}
            <input name="date" type="date" required max={today} defaultValue={today} />
          </label>
        </div>
        {last && (
          <p className="muted" role="status">
            {t('update.saved', { amount: format(Number(last.amount), account.currency), date: shortDate(last.date) })}
          </p>
        )}
        {deleted && (
          <UndoNotice
            key={deleted.at}
            name={`${shortDate(deleted.date)}, ${format(Number(deleted.amount), account.currency)}`}
            onUndo={async () => {
              // A failure shows in the form's own alert; the notice stays so it can be tried again.
              if (
                !(await run(() =>
                  saveValuation({ accountId: account.id, date: deleted.date, amount: deleted.amount, was: null }),
                ))
              ) {
                throw Error('');
              }
            }}
            onDone={() => setDeleted(null)}
          />
        )}
        <ul className="recurring-list" aria-label={t('update.pastValues')}>
          {entries.map((entry, i) => {
            const before = entries[i + 1];
            const change = before ? Number(entry.amount) - Number(before.amount) : 0;
            return (
              <li key={entry.date} className="upcoming-row value-row">
                {/* Every row the same: the day with its change under it, the value, then delete. */}
                <span className="value-when">
                  {shortDate(entry.date)}
                  {before && change !== 0 && (
                    <small className={toneOf(change)}>
                      {change > 0 ? '+' : '−'}
                      {format(Math.abs(change), account.currency)}
                    </small>
                  )}
                </span>
                <strong className="num">{format(Number(entry.amount), account.currency)}</strong>
                {entries.length > 1 && (
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    aria-label={t('update.deleteValue', { date: shortDate(entry.date) })}
                    onClick={() =>
                      void run(() =>
                        deleteValuation({ accountId: account.id, date: entry.date, was: entry.amount }),
                      ).then(result => {
                        if (result) setDeleted({ date: entry.date, amount: entry.amount, at: Date.now() });
                      })
                    }
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        <div className="form-actions">
          <Button variant="secondary" type="button" onClick={onClose}>
            {t('update.done')}
          </Button>
          <Button variant="primary" disabled={busy}>
            {t('update.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
