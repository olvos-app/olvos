// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Add a payment by hand (cash, a receipt) to an account no bank feeds, or correct one added so. A receipt photo can fill the form: it is made
// smaller and stripped of its details (place, camera) in the browser, read by the AI provider only after a yes, and
// what comes back is a draft to check. Nothing is saved until Add.
import '../../i18n/text/cashflow';

import { Camera } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { SPENDING_CATEGORIES } from '../../../shared/cashflow/categories.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { useIsMember } from '../../app/auth';
import { useData } from '../../app/data';
import { clearFixedErrors } from '../../app/fieldErrors';
import {
  addPayment,
  allowReceipts,
  changePayment,
  getHandAccounts,
  getReceipts,
  type HandAccount,
  readReceipt,
  type ReceiptStatus,
  type Transaction,
} from '../../lib/api';
import { categoryOptions } from '../../lib/categoryName';
import { editableText } from '../../lib/numbers.mjs';
import { Button } from '../ui/primitives/button';
import { SampleRefusal } from '../ui/SampleRefusal';
import { SelectField } from '../ui/SelectField';
import { Dialog, Segmented, Switch } from '../ui/ui';

const SORT = 'sort';
const LONGEST = 1600;

/** The photo as a JPEG of at most 1600 px a side, drawn afresh, so nothing but the picture itself leaves. */
async function shrink(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, LONGEST / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const url = canvas.toDataURL('image/jpeg', 0.85);
  return url.slice(url.indexOf(',') + 1);
}

export function AddPayment({
  onClose,
  defaultAccount,
  editing,
}: {
  onClose: () => void;
  defaultAccount?: string;
  /** The payment to correct, as saved; its category, tags and note are changed where it is opened from. */
  editing?: Transaction;
}) {
  const { t } = useTranslation('cashflow');
  const { reload, workspace } = useData();
  const member = useIsMember();
  const [accounts, setAccounts] = useState<HandAccount[] | null>(null);
  const [receipts, setReceipts] = useState<ReceiptStatus | null>(null);
  const [accountId, setAccountId] = useState('');
  const [date, setDate] = useState(editing?.date ?? localDate());
  const [direction, setDirection] = useState<'Expense' | 'Income'>(
    editing && !editing.sourceEvidence?.amount.startsWith('-') ? 'Income' : 'Expense',
  );
  const [amount, setAmount] = useState(editing ? editableText(editing.amount) : '');
  const [description, setDescription] = useState(editing?.description ?? '');
  const [category, setCategory] = useState(SORT);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [read, setRead] = useState('');
  const [error, setError] = useState('');
  // The currency of an amount filled in from a receipt: another account in another currency must not take it.
  const [receiptCurrency, setReceiptCurrency] = useState<string | null>(null);
  const photo = useRef<HTMLInputElement>(null);
  // What a receipt put in the form, so the next photo takes back exactly that and leaves what the person typed.
  const fromPhoto = useRef({ description: '', amount: '', date: '', lines: [] as string[] });
  const noteLine = (line: string) => {
    fromPhoto.current.lines.push(line);
    setNote(before => (before.trim() ? `${before.trim()}\n${line}` : line));
  };
  useEffect(() => {
    let live = true;
    getHandAccounts()
      .then(found => {
        if (!live) return;
        setAccounts(found.accounts);
        const first = editing ? '' : (found.accounts[0]?.id ?? '');
        setAccountId(found.accounts.find(a => a.id === (editing?.accountId ?? defaultAccount))?.id ?? first);
      })
      .catch(e => live && setError((e as Error).message));
    if (!editing) {
      getReceipts()
        .then(status => live && setReceipts(status))
        .catch(() => live && setReceipts(null));
    }
    return () => {
      live = false;
    };
  }, [defaultAccount, editing]);
  const account = accounts?.find(a => a.id === accountId);

  // The fields as they are now: a receipt is read for a while, and what is typed meanwhile stays.
  const now = useRef({ amount, date, description, direction });
  useEffect(() => {
    now.current = { amount, date, description, direction };
  });

  async function readPhoto(file: File) {
    setReading(true);
    setError('');
    setRead('');
    const earlier = fromPhoto.current;
    fromPhoto.current = { description: '', amount: '', date: '', lines: [] };
    // What the person typed stays; what the last photo filled in goes.
    const typedAmount = earlier.amount && amount === earlier.amount ? '' : amount;
    const typedDate = date !== localDate() && date !== earlier.date;
    const typed = earlier.description && description === earlier.description ? '' : description;
    setDescription(typed);
    setNote(before =>
      before
        .split('\n')
        .filter(line => !earlier.lines.includes(line))
        .join('\n'),
    );
    setAmount(typedAmount);
    setReceiptCurrency(null);
    if (!typedDate) setDate(localDate());
    try {
      // The account is locked while the photo is read, so the answer is checked against the one it was read for.
      const target = account;
      const startDate = localDate();
      const draft = await readReceipt(await shrink(file));
      const filled: string[] = [];
      if (draft.merchant && !now.current.description.trim()) {
        setDescription(draft.merchant);
        fromPhoto.current.description = draft.merchant;
        filled.push(t('add.read.merchant'));
      }
      if (draft.date && !typedDate && now.current.date === startDate) {
        setDate(draft.date);
        fromPhoto.current.date = draft.date;
        filled.push(t('add.read.date'));
      }
      // An amount is filled in only in the account's own currency, as the receipt says it; any other is put in the
      // note for the person to convert.
      if (draft.total && target && draft.currency === target.currency) {
        if (!now.current.amount.trim()) {
          setAmount(draft.total);
          setReceiptCurrency(draft.currency);
          fromPhoto.current.amount = draft.total;
          filled.push(t('add.read.amount'));
        }
      } else if (draft.total) {
        noteLine(t('add.read.otherCurrency', { amount: `${draft.total} ${draft.currency ?? ''}`.trim() }));
      }
      if (now.current.direction === direction) setDirection('Expense');
      setRead(filled.length ? t('add.read.filled', { what: filled.join(', ') }) : t('add.read.nothing'));
      setReceipts(await getReceipts());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setReading(false);
      if (photo.current) photo.current.value = '';
    }
  }

  // A receipt fills fields without anyone typing in them.
  useEffect(clearFixedErrors, [read]);

  // A plain amount above zero (money out or in is chosen above it), checked here so the field says what is wrong.
  const amountValid = /^\d{1,12}([.,]\d{1,2})?$/.test(amount.trim()) && Number(amount.trim().replace(',', '.')) > 0;
  const [amountTried, setAmountTried] = useState(false);
  async function save() {
    if (!amountValid) {
      setAmountTried(true);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const payment = { accountId, date, amount: amount.trim().replace(',', '.'), kind: direction, description };
      await (editing
        ? changePayment({ id: editing.id, ...payment })
        : addPayment({
            ...payment,
            ...(category !== SORT ? { category } : {}),
            ...(note.trim() ? { note } : {}),
          }));
      await reload();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={t(editing ? 'add.changeTitle' : 'add.title')} onClose={onClose} guard>
      {workspace?.demo ? (
        <SampleRefusal text={t(member ? 'add.sampleMember' : 'add.sample')} member={member} onClose={onClose} />
      ) : accounts && accounts.length === 0 ? (
        <p className="form-hint">{t('add.noAccounts')}</p>
      ) : (
        <>
          <form
            className="add-payment"
            onSubmit={event => {
              event.preventDefault();
              void save();
            }}
          >
            {receipts?.available && (
              <div className="receipt-read">
                <div className="receipt-allow">
                  <div className="receipt-allow-text">
                    <span>{t('add.receipts.allow', { provider: receipts.provider?.name ?? '' })}</span>
                    <small className="muted">
                      {t(receipts.provider?.local ? 'add.receipts.local' : 'add.receipts.leaves', {
                        to: receipts.provider?.host ?? receipts.provider?.name ?? '',
                      })}
                    </small>
                  </div>
                  <Switch
                    checked={receipts.enabled}
                    label={t('add.receipts.allow', { provider: receipts.provider?.name ?? '' })}
                    onChange={on => {
                      setError('');
                      allowReceipts(on, receipts.provider?.key ?? '')
                        .then(setReceipts)
                        .catch(e => setError((e as Error).message));
                    }}
                  />
                </div>
                {receipts.enabled && (
                  <>
                    <input
                      ref={photo}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      hidden
                      onChange={e => {
                        const file = e.target.files?.[0];
                        if (file) void readPhoto(file);
                      }}
                    />
                    <Button
                      variant="secondary"
                      type="button"
                      disabled={reading || !receipts.left}
                      onClick={() => photo.current?.click()}
                    >
                      <Camera size={15} /> {reading ? t('add.receipts.reading') : t('add.receipts.read')}
                    </Button>
                    {read && (
                      <p className="form-hint" role="status">
                        {read}
                      </p>
                    )}
                  </>
                )}
              </div>
            )}
            <div className="form-field">
              <span aria-hidden="true">{t('add.account')}</span>
              <SelectField
                label={t('add.account')}
                value={accountId}
                disabled={reading}
                onChange={id => {
                  const next = accounts?.find(a => a.id === id);
                  // A receipt's amount stays only with an account in the receipt's currency.
                  if (receiptCurrency && next?.currency !== receiptCurrency) {
                    noteLine(t('add.read.otherCurrency', { amount: `${amount} ${receiptCurrency}` }));
                    setAmount('');
                    setReceiptCurrency(null);
                  }
                  setAccountId(id);
                }}
                options={(accounts ?? []).map(a => ({ value: a.id, label: `${a.name} (${a.currency})` }))}
              />
            </div>
            <Segmented
              label={t('add.direction')}
              value={direction}
              onChange={setDirection}
              options={[
                { value: 'Expense', label: t('add.out') },
                { value: 'Income', label: account?.kind === 'Debt' ? t('add.repaid') : t('add.in') },
              ]}
            />
            <div className="form-pair">
              <label>
                {t('add.amount', { currency: account?.currency ?? '' })}
                <input
                  inputMode="decimal"
                  required
                  value={amount}
                  aria-invalid={amountTried && !amountValid ? true : undefined}
                  aria-describedby={amountTried && !amountValid ? 'add-amount-error' : undefined}
                  onChange={e => {
                    setAmount(e.target.value);
                    setReceiptCurrency(null);
                  }}
                />
                {amountTried && !amountValid && (
                  <small className="form-error" id="add-amount-error" role="alert">
                    {t('add.amountInvalid')}
                  </small>
                )}
              </label>
              <label>
                {t('add.date')}
                <input type="date" required value={date} onChange={e => setDate(e.target.value)} />
              </label>
            </div>
            <label className="form-field">
              {t('add.description')}
              <input required maxLength={300} value={description} onChange={e => setDescription(e.target.value)} />
            </label>
            {!editing && (
              <>
                <div className="form-field">
                  <span aria-hidden="true">{t('add.category')}</span>
                  <SelectField
                    label={t('add.category')}
                    value={category}
                    onChange={setCategory}
                    options={[{ value: SORT, label: t('add.sortByRules') }, ...categoryOptions(SPENDING_CATEGORIES)]}
                  />
                </div>
                <label className="form-field">
                  {t('add.note')}
                  <textarea rows={2} maxLength={500} value={note} onChange={e => setNote(e.target.value)} />
                </label>
              </>
            )}
            <p className="form-hint">{t('add.balanceStays')}</p>
            {error && (
              <div className="alert error" role="alert">
                {error}
              </div>
            )}
            <div className="form-actions">
              <Button variant="primary" type="submit" disabled={busy || !accountId}>
                {t(editing ? 'add.saveChange' : 'add.save')}
              </Button>
            </div>
          </form>
        </>
      )}
    </Dialog>
  );
}
