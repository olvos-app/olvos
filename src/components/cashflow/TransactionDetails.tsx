// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One transaction's details: split, tags and note. A split saves only when its parts add up.
import '../../i18n/text/transaction';

import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import {
  api,
  getPayBackOptions,
  payBack,
  removePayBack,
  removePayment,
  saveTransactionDetails,
  type Transaction,
} from '../../lib/api';
import { categoryName, categoryOptions } from '../../lib/categoryName';
import { sentencesText } from '../../lib/listText';
import { shortDate } from '../../lib/model';
import { amountText, decimalText, editableText, plainDecimal } from '../../lib/numbers.mjs';
import { tagsIn } from '../../lib/tags';
import { ConfirmStep } from '../ui/ConfirmStep';
import { Button } from '../ui/primitives/button';
import { SelectField } from '../ui/SelectField';
import { Dialog, ReadFailed } from '../ui/ui';
import { AddPayment } from './AddPayment';

type Part = { category: string; amount: string };
type Lists = { spending: string[]; tags: string[] };

export function TransactionDetails({
  transaction: t,
  currency,
  account,
  onClose,
}: {
  transaction: Transaction;
  currency: string;
  account?: string;
  onClose: () => void;
}) {
  const { t: text } = useTranslation('transaction');
  const { t: common } = useTranslation();
  const { reload } = useData();
  const { format, detail } = usePreferences();
  const [lists, setLists] = useState<Lists>({ spending: [], tags: [] });
  const [parts, setParts] = useState<Part[]>(() =>
    (t.refundOf ? [] : (t.splits ?? [])).map(part => ({ ...part, amount: editableText(part.amount) })),
  );
  const [tags, setTags] = useState((t.tags ?? []).join(', '));
  const [note, setNote] = useState(t.note ?? '');
  // Money you expect back for a purchase (a shared bill, a work expense): its amount and, if you like, a day.
  const [expecting, setExpecting] = useState(Boolean(t.expectBack));
  const [backAmount, setBackAmount] = useState(editableText(t.expectBack?.amount ?? t.amount));
  const [backBy, setBackBy] = useState(t.expectBack?.by ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [listsFailed, setListsFailed] = useState(false);
  const readLists = () => {
    setListsFailed(false);
    api<Lists>('categories')
      .then(setLists)
      .catch(() => setListsFailed(true));
  };
  useEffect(readLists, []);
  // Money in can pay back a purchase (a shared dinner, a ticket bought for someone): what it could repay.
  const canPayBack = t.kind === 'Income' || Boolean(t.refundOf);
  const repay = useRead(() => (canPayBack ? getPayBackOptions(t.id) : Promise.resolve(null)), [t.id, canPayBack]).data;
  async function link(purchaseId: string | null) {
    setSaving(true);
    setError('');
    try {
      await (purchaseId ? payBack(t.id, purchaseId) : removePayBack(t.id));
      await reload();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }
  const total = Number(t.amount);
  // Parts keep their text as typed; it is read each time, so half-typed text ("-", ".5") is never rewritten.
  const used = parts.reduce((s, p) => s + (Number(decimalText(p.amount)) || 0), 0);
  const left = Math.round((total - used) * 100) / 100;
  const splitting = parts.length > 0;
  const change = (i: number, patch: Partial<Part>) => setParts(parts.map((p, n) => (n === i ? { ...p, ...patch } : p)));
  function startSplit() {
    setParts([
      { category: t.category === 'Uncategorized' ? '' : t.category, amount: editableText(t.amount) },
      { category: '', amount: '' },
    ]);
  }
  // Sent only when changed, so saving a tag never asks again about an expectation already kept.
  const expectChanged = () =>
    expecting !== Boolean(t.expectBack) ||
    (expecting && (amountText(backAmount) !== t.expectBack?.amount || backBy !== (t.expectBack?.by ?? '')));
  async function save() {
    setSaving(true);
    setError('');
    try {
      await saveTransactionDetails({
        id: t.id,
        splits: parts.map(p => ({ ...p, amount: decimalText(p.amount) })),
        tags: tagsIn(tags, t.tags),
        note,
        ...(t.kind === 'Expense' && !t.pending && expectChanged()
          ? { expectBack: expecting ? { amount: amountText(backAmount), by: backBy } : null }
          : {}),
      });
      await reload();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }
  // Typed here, so it can be corrected or deleted here; a source's or a file's row is its own record.
  const byHand = t.sourceEvidence?.origin === 'hand';
  const [changing, setChanging] = useState(false);
  async function remove() {
    setError('');
    try {
      await removePayment(t.id);
      await reload();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  if (changing) return <AddPayment editing={t} onClose={onClose} />;
  const options = categoryOptions(lists.spending);
  const blocked = splitting && (left !== 0 || parts.some(p => !p.category));
  return (
    <Dialog title={t.merchant ?? t.description} onClose={onClose} guard>
      <p className="muted">
        {shortDate(t.date)}, {format(total, currency)}
        {account && `, ${account}`}
      </p>
      {t.merchant && <p className="form-hint">{text('asWritten', { text: t.description })}</p>}
      {byHand && (
        <div className="page-actions">
          <Button variant="secondary" onClick={() => setChanging(true)}>
            {text('hand.change')}
          </Button>
          <ConfirmStep
            trigger={ask => (
              <Button variant="danger" onClick={ask}>
                {text('hand.delete')}
              </Button>
            )}
            note={text('hand.note')}
            action={text('hand.confirm')}
            onConfirm={remove}
          />
        </div>
      )}
      {detail === 'simple' || byHand ? null : t.sourceEvidence ? (
        <details className="advanced">
          <summary>{text('original')}</summary>
          <p className="form-hint">
            {shortDate(t.sourceEvidence.date)},{' '}
            {format(Number(t.sourceEvidence.amount), t.sourceEvidence.currency, { sign: true })},{' '}
            {t.sourceEvidence.dateBasis === 'booking' ? text('bookingDate') : text('reportedDate')}.{' '}
            {sentencesText([text('keptSeparately'), t.sourceEvidence.signFlipped && text('signFlipped')])}
          </p>
        </details>
      ) : (
        <p className="form-hint">{text('noOriginal')}</p>
      )}
      <div className="form">
        {t.kind === 'Expense' &&
          (splitting ? (
            <div className="split-parts">
              <strong>{text('split')}</strong>
              {listsFailed && <ReadFailed what={text('categoriesWhat')} onRetry={readLists} />}
              {parts.map((part, i) => (
                <div className="split-part" key={i}>
                  <SelectField
                    label={text('partCategory', { n: i + 1 })}
                    value={part.category}
                    placeholder={text('category')}
                    onChange={category => change(i, { category })}
                    options={options}
                  />
                  <input
                    aria-label={text('partAmount', { n: i + 1 })}
                    inputMode="decimal"
                    value={part.amount}
                    onChange={e => change(i, { amount: e.target.value })}
                  />
                  <button
                    className="icon-btn"
                    aria-label={text('removePart', { n: i + 1 })}
                    onClick={() => setParts(parts.length > 2 ? parts.filter((_, n) => n !== i) : [])}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
              <button
                className="text-button"
                onClick={() =>
                  setParts([...parts, { category: '', amount: left > 0 ? editableText(plainDecimal(left, 2)) : '' }])
                }
              >
                <Plus size={14} /> {text('addPart')}
              </button>
              <p className={left === 0 ? 'form-hint' : 'form-error'} role="status">
                {left === 0
                  ? text('addsUp')
                  : left > 0
                    ? text('leftToAssign', { amount: format(left, currency) })
                    : text('tooMuch', { amount: format(-left, currency) })}
              </p>
            </div>
          ) : (
            <Button variant="secondary" onClick={startSplit}>
              {text('splitAcross')}
            </Button>
          ))}
        {canPayBack && repay && (
          <div className="pay-back">
            <strong>{text('payBack.title')}</strong>
            {repay.linked ? (
              <p>
                {text('payBack.linked', {
                  description: repay.linked.description,
                  date: shortDate(repay.linked.date),
                  amount: format(Number(repay.linked.amount), repay.linked.currency ?? currency),
                })}{' '}
                <button className="text-button" disabled={saving} onClick={() => void link(null)}>
                  {text('payBack.remove')}
                </button>
              </p>
            ) : repay.items.length ? (
              <>
                <SelectField
                  label={text('payBack.choose')}
                  value=""
                  placeholder={text('payBack.placeholder')}
                  disabled={saving}
                  onChange={id => void link(id)}
                  options={repay.items.map(item => ({
                    value: item.id,
                    label: `${shortDate(item.date)}, ${item.description}`,
                    hint: [
                      Number(item.paidBack) > 0
                        ? text('payBack.optionPaid', {
                            amount: format(Number(item.amount), item.currency ?? currency),
                            paid: format(Number(item.paidBack), item.currency ?? currency),
                          })
                        : text('payBack.option', {
                            amount: format(Number(item.amount), item.currency ?? currency),
                            category: categoryName(item.category),
                          }),
                      // Pending money in linked to it, beside what's paid back.
                      Number(item.pendingBack) > 0
                        ? common('pending.plus', {
                            amount: format(Number(item.pendingBack), item.currency ?? currency),
                          })
                        : '',
                    ]
                      .filter(Boolean)
                      .join(', '),
                  }))}
                />
                <span className="form-hint">{text('payBack.hint')}</span>
              </>
            ) : (
              <p className="form-hint">{text('payBack.none')}</p>
            )}
          </div>
        )}
        {t.kind === 'Expense' && !t.pending && (
          <div className="expect-back">
            <label className="check">
              <input type="checkbox" checked={expecting} onChange={e => setExpecting(e.target.checked)} />
              <span>{text('expectBack.label')}</span>
            </label>
            {expecting && (
              <div className="expect-back-fields">
                <label>
                  {text('expectBack.amount')}
                  <input inputMode="decimal" value={backAmount} onChange={e => setBackAmount(e.target.value)} />
                </label>
                <label>
                  {text('expectBack.by')}
                  <input type="date" min={t.date} value={backBy} onChange={e => setBackBy(e.target.value)} />
                </label>
              </div>
            )}
            <span className="form-hint">{text('expectBack.hint')}</span>
          </div>
        )}
        <label>
          {text('tags')}
          <input
            aria-label={text('tags')}
            list="tag-list"
            value={tags}
            onChange={e => setTags(e.target.value)}
            placeholder={text('tagsPlaceholder')}
          />
          <datalist id="tag-list">
            {lists.tags.map(x => (
              <option key={x} value={x} />
            ))}
          </datalist>
          <span className="form-hint">{text('tagsHint')}</span>
          {!!t.ruleTags?.length && (
            <span className="form-hint">{text('ruleTags', { tags: t.ruleTags.join(', ') })}</span>
          )}
        </label>
        <label>
          {text('note')}
          <textarea
            aria-label={text('note')}
            rows={3}
            maxLength={500}
            value={note}
            onChange={e => setNote(e.target.value)}
          />
        </label>
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        <div className="form-actions">
          <Button variant="secondary" onClick={onClose}>
            {text('cancel')}
          </Button>
          <Button variant="primary" disabled={saving || blocked} onClick={() => void save()}>
            {saving ? text('saving') : text('save')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
