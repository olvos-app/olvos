// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Planned transfers under the cash forecast. They only shape the forecast; nothing is moved.
import '../../i18n/text/forecast';

import { ArrowRight } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { currencies } from '../../../shared/core/domain.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { type CashForecast, planTransfer, removePlannedTransfer } from '../../lib/api';
import { shortDate } from '../../lib/model';
import { amountText, editableText, plainDecimal } from '../../lib/numbers.mjs';
import { ConfirmStep } from '../ui/ConfirmStep';
import { Button } from '../ui/primitives/button';
import { SelectField } from '../ui/SelectField';
import { Dialog } from '../ui/ui';

/** What a new transfer starts from: nothing, or what an account that falls short would need. */
export type TransferDraft = { to?: string; date?: string; amount?: number };

export function PlannedTransfers({
  transfers,
  draft,
  onDraft,
  onChanged,
}: {
  transfers: NonNullable<CashForecast['transfers']>;
  draft: TransferDraft | null;
  onDraft: (draft: TransferDraft | null) => void;
  onChanged: () => void;
}) {
  const { t } = useTranslation('forecast');
  const { workspace } = useData();
  const { format } = usePreferences();
  const [error, setError] = useState('');
  // Money can leave or reach anything that isn't a debt and still counts.
  const accounts = (workspace?.accounts ?? []).filter(a => a.kind !== 'Debt' && !a.status);
  if (accounts.length < 2 && !transfers.length) return null;
  async function remove(id: string) {
    setError('');
    try {
      await removePlannedTransfer(id);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const other = t('transfers.otherAccount');
  return (
    <section className="forecast-transfers" aria-label={t('transfers.title')}>
      <header>
        <h3>{t('transfers.title')}</h3>
        {accounts.length > 1 && (
          <button className="text-button" onClick={() => onDraft({})}>
            {t('transfers.plan')}
          </button>
        )}
      </header>
      {transfers.length > 0 ? (
        <ul>
          {transfers.map(item => (
            <li key={item.id} className={item.counted ? undefined : 'muted'}>
              <span className="num">{shortDate(item.waits ?? item.date)}</span>
              <span className="forecast-transfer-way">
                <strong className="num">
                  {item.value === null ? format(Number(item.amount), item.currency) : format(item.value)}
                </strong>
                <span>
                  {item.from?.name ?? other} <ArrowRight size={13} aria-label={t('transfers.to')} />{' '}
                  {item.to?.name ?? other}
                </span>
                {(item.note || !item.counted) && (
                  <small className="muted">
                    {[
                      item.note,
                      item.value === null
                        ? t('transfers.unvalued')
                        : item.locked
                          ? t('transfers.locked')
                          : !item.counted
                            ? t('transfers.later')
                            : '',
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  </small>
                )}
              </span>
              <ConfirmStep
                note={t('transfers.removeNote')}
                action={t('transfers.remove')}
                onConfirm={() => remove(item.id)}
                trigger={ask => (
                  <button
                    className="text-button"
                    aria-label={t('transfers.removeNamed', { date: shortDate(item.waits ?? item.date) })}
                    onClick={ask}
                  >
                    {t('transfers.remove')}
                  </button>
                )}
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="form-hint">{t('transfers.none')}</p>
      )}
      {error && <p role="alert">{error}</p>}
      {draft && accounts.length > 1 && (
        <TransferDialog
          accounts={accounts}
          draft={draft}
          onClose={() => onDraft(null)}
          onSaved={() => {
            onDraft(null);
            onChanged();
          }}
        />
      )}
    </section>
  );
}

/**
 * The smallest whole transfer, in minor units, whose owned part covers `gap`. The part of an amount is worked out as
 * `owned()` does (shared/core/domain.mjs): the share to two decimals, the result rounded half up.
 */
function covering(gap: number, share: number | undefined, places: number) {
  const missing = Math.round(gap * 10 ** places);
  if (share === undefined) return missing;
  const hundredths = Math.round(share * 100);
  return hundredths > 0 ? Math.ceil((missing * 10000 - 5000) / hundredths) : missing;
}

function TransferDialog({
  accounts,
  draft,
  onClose,
  onSaved,
}: {
  accounts: { id: string; name: string; currency: string; kind: string; share?: number }[];
  draft: TransferDraft;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation('forecast');
  const { currency: reporting } = usePreferences();
  const start = accounts.find(a => a.id === draft.to) ?? accounts[1];
  // A suggested amount is in the reporting currency, so it is offered only from an account that holds it.
  const sources = accounts.filter(a => a.id !== start.id);
  const [to, setTo] = useState(start.id);
  const [from, setFrom] = useState(
    (draft.amount ? sources.find(a => a.kind === 'Cash' && a.currency === reporting) : null)?.id ?? sources[0].id,
  );
  const leaving = accounts.find(a => a.id === from)!;
  // What is missing is the viewer's part of the account: on one owned in part, the whole transfer is larger, so
  // that their part of it covers the gap. Rounded up to the currency's smallest unit.
  const places = currencies[leaving.currency as keyof typeof currencies] ?? 2;
  const [amount, setAmount] = useState(
    draft.amount && leaving.currency === reporting
      ? editableText(plainDecimal(covering(draft.amount, start.share, places) / 10 ** places, places))
      : '',
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (from === to) return setError(t('transfers.sameAccount'));
    setSaving(true);
    setError('');
    try {
      await planTransfer({
        from,
        to,
        date: String(form.get('date') ?? ''),
        amount: amountText(amount),
        note: String(form.get('note') ?? ''),
      });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }
  // An amount in one currency is another sum in the next: it is asked again.
  const leaveFrom = (id: string) => {
    if (accounts.find(a => a.id === id)?.currency !== leaving.currency) setAmount('');
    setFrom(id);
  };
  const options = accounts.map(a => ({ value: a.id, label: a.name }));
  return (
    <Dialog guard title={t('transfers.plan')} onClose={onClose}>
      <p>{t('transfers.intro')}</p>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      <form className="form" onSubmit={event => void submit(event)}>
        <div className="form-row">
          <label>
            {t('transfers.from')}
            <SelectField label={t('transfers.from')} value={from} onChange={leaveFrom} options={options} />
          </label>
          <label>
            {t('transfers.toField')}
            <SelectField label={t('transfers.toField')} value={to} onChange={setTo} options={options} />
          </label>
        </div>
        <div className="form-row">
          <label>
            {t('transfers.date')}
            <input type="date" name="date" required min={localDate()} defaultValue={draft.date ?? localDate()} />
          </label>
          <label>
            {t('transfers.amount', { currency: leaving.currency })}
            <input
              name="amount"
              inputMode="decimal"
              required
              value={amount}
              onChange={e => setAmount(e.target.value)}
              placeholder="0.00"
              pattern="[0-9][0-9\s.,'’]*"
              title={t('transfers.amountTitle')}
            />
          </label>
        </div>
        <label>
          <span>
            {t('transfers.note')} <span className="optional">{t('transfers.optional')}</span>
          </span>
          <input name="note" maxLength={120} placeholder={t('transfers.notePlaceholder')} />
        </label>
        <div className="form-actions">
          <Button variant="secondary" type="button" onClick={onClose}>
            {t('transfers.cancel')}
          </Button>
          <Button variant="primary" disabled={saving}>
            {t('transfers.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
