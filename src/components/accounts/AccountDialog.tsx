// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Add or edit an account by hand; for a connected one, everything but what its source reports.
import '../../i18n/text/accounts';

import { ArrowLeft, Banknote, Bitcoin, ChartNoAxesCombined, CreditCard, Gem, Home, Package } from 'lucide-react';
import { type ComponentType, type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { redone } from '../../../shared/accounts/accountchanges.mjs';
import { SPENDING_CATEGORIES, TRANSFER_CATEGORIES } from '../../../shared/cashflow/categories.mjs';
import { UNRATED } from '../../../shared/core/domain.mjs';
import { ownersOf } from '../../../shared/core/ownership.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { useIsMember } from '../../app/auth';
import { type Refused, useData, useRows } from '../../app/data';
import { useHouseholdPeople } from '../../app/household';
import { usePreferences } from '../../app/preferences';
import { api } from '../../lib/api';
import { categoryOptions } from '../../lib/categoryName';
import { currencyOptions } from '../../lib/currencies';
import { amountText, decimalText, editableText } from '../../lib/numbers.mjs';
import type { Account } from '../../types';
import { OptionRow } from '../ui/OptionRow';
import { Button } from '../ui/primitives/button';
import { SampleRefusal } from '../ui/SampleRefusal';
import { SelectField } from '../ui/SelectField';
import { Dialog } from '../ui/ui';
import { FXFields } from './FXFields';
import { LoanTerms } from './LoanTerms';

/** The kinds of things people track by hand; their words are under `types` in the accounts catalogue. */
const TYPES = [
  { kind: 'Cash', icon: Banknote },
  { kind: 'Investments', icon: ChartNoAxesCombined },
  { kind: 'Crypto', icon: Bitcoin },
  { kind: 'Property', icon: Home },
  { kind: 'Metals', icon: Gem },
  { kind: 'Other', icon: Package },
  { kind: 'Debt', icon: CreditCard },
] as const satisfies readonly { kind: string; icon: ComponentType<{ size?: number }> }[];

/** Add or edit an account, asset or debt. A connected account's balance, currency and date come from its source. */
export function AccountDialog({
  account: opened,
  onClose,
  defaultKind,
  terms = false,
}: {
  account: Account | null;
  onClose: () => void;
  /** Opened from a loan's terms: they start ticked and focused, the balance left alone. */
  terms?: boolean;
  /** Skip the type step for new entries and start with this type. */
  defaultKind?: string;
}) {
  const { workspace, change, reload, refused } = useData();
  // The account as this page read it (what a save is checked against) and what the form starts from: the same, until a
  // save is refused over a change elsewhere and the form starts again from that change with what was typed on it.
  const [read, setRead] = useState(opened);
  const [account, setAccount] = useState(opened);
  const [attempt, setAttempt] = useState(0);
  const [manualRate, setManualRate] = useState(false);
  // What a delete is checked against, read again when one is refused; the form keeps its own.
  const toDelete = useRef(opened);
  const gone = useRef(false);
  const { currency: reporting } = usePreferences();
  const [kind, setKind] = useState<string | null>(account?.kind ?? defaultKind ?? null);
  const [currency, setCurrency] = useState(account?.currency || reporting);
  const [costBasisMethod, setCostBasisMethod] = useState<Account['costBasisMethod']>(
    account?.costBasisMethod ?? 'fifo',
  );
  // The account this shows was removed elsewhere, or the sample was: the page learns it once what was typed here is done with.
  const close = () => {
    if (gone.current) void reload();
    onClose();
  };
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Its rows as this page reads them when deleting is asked: they go with it, and one arriving meanwhile stops it.
  const { rows, again: readRows, failed: rowsFailed } = useRows(confirmDelete && opened ? [opened.id] : null);
  const [status, setStatus] = useState<'active' | 'hidden' | 'archived'>(account?.status ?? 'active');
  const moreSet = Boolean(
    account &&
    (account.lockedUntil ||
      account.availableOn ||
      account.reserve ||
      account.repaymentDay ||
      account.creditLimit ||
      account.paidFrom ||
      account.unnamedCategory ||
      account.purchasesAsCredits ||
      account.owners ||
      (account.share !== undefined && account.share !== 100) ||
      (account.costBasisMethod && account.costBasisMethod !== 'fifo')),
  );
  const { t } = useTranslation('accounts');
  const connected = Boolean(account?.source);
  // In a household the admin says who owns it (each person's share) instead of a single "your share".
  const people = useHouseholdPeople();
  // A member: shares of an account are the admin's to set, and they remove only what is wholly theirs (no share).
  const member = useIsMember();
  const fixedShare = member && Boolean(account);
  /** Starts the form again from how the account is now, with what was typed (`next`) still in it. */
  function again(next: Account, fresh: Account, manual: boolean) {
    // A daily rate fetched on saving isn't something typed.
    const { fx, fxDate, fxProvider } = manual || next.currency !== read!.currency ? next : read!;
    const draft = redone(read!, { ...next, fx, fxDate, fxProvider }, fresh);
    setRead(fresh);
    toDelete.current = fresh;
    setAccount(draft);
    setKind(draft.kind);
    setCurrency(draft.currency);
    setCostBasisMethod(draft.costBasisMethod ?? 'fifo');
    setStatus(draft.status ?? 'active');
    setManualRate(manual);
    setAttempt(n => n + 1);
  }
  if (!workspace) return null;
  const type = TYPES.find(item => item.kind === kind);
  const debt = kind === 'Debt';
  // What a card or loan can be told and an overdraft can't: when, how and from where it is repaid.
  const repayable = debt && account?.type !== 'overdraft';
  // Accounts that can pay a card: cash that counts today, and the one already chosen even when it has since been
  // hidden or closed, so saving something else never drops the choice.
  const cashAccounts = workspace.accounts.filter(
    a => a.id !== account?.id && (a.id === account?.paidFrom || (a.kind === 'Cash' && !a.status)),
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? '').trim();
    const next: Account = connected
      ? { ...account!, name: field('name') }
      : {
          ...(account || {}),
          id: account?.id || crypto.randomUUID(),
          name: field('name'),
          institution: field('institution') || 'Manual',
          kind: kind!,
          currency,
          // Left empty, a balance no statement has said stays unknown; anything typed is the balance.
          amount: account?.balanceUnknown && !field('amount') ? account.amount : amountText(field('amount')),
          asOf: field('asOf'),
          fx: currency === 'EUR' ? '1' : field('fx'),
          fxDate: field('fxDate') || localDate(),
        };
    if (!connected && field('amount')) delete next.balanceUnknown;
    setSaving(true);
    // A source's type name stops applying once the kind changes.
    if (!connected && account && account.kind !== kind) delete next.type;
    if (
      (kind === 'Investments' || kind === 'Crypto') &&
      (!account || costBasisMethod !== 'fifo' || account.costBasisMethod)
    ) {
      next.costBasisMethod = costBasisMethod;
    }
    setError('');
    try {
      if (debt && form.has('loanEnabled')) {
        next.loan = {};
        if (field('loanRate')) next.loan.annualRate = Number(field('loanRate'));
        if (field('loanMonths')) next.loan.termMonths = Number(field('loanMonths'));
        if (field('loanEnd')) next.loan.endDate = field('loanEnd');
        if (field('loanStart')) next.loan.startDate = field('loanStart');
        if (field('loanPrincipal')) {
          next.loan.originalPrincipal = amountText(field('loanPrincipal'));
        }
        const frequency = field('loanFrequency');
        if (
          frequency === 'monthly' ||
          frequency === 'weekly' ||
          frequency === 'fortnightly' ||
          frequency === 'quarterly' ||
          frequency === 'annually'
        ) {
          next.loan.frequency = frequency;
        }
        if (field('loanAsset') && field('loanAsset') !== 'none') next.loan.linkedAssetId = field('loanAsset');
      } else {
        delete next.loan;
      }
      const repaymentDay = Number(form.get('repaymentDay') || 0);
      if (debt && Number.isInteger(repaymentDay) && repaymentDay >= 1 && repaymentDay <= 31) {
        next.repaymentDay = repaymentDay;
      } else {
        delete next.repaymentDay;
      }
      // A card's credit limit: text that isn't an amount is refused, never taken for a cleared field.
      const creditLimit = amountText(field('creditLimit'));
      if (debt && creditLimit && !Number.isFinite(Number(creditLimit))) throw Error(t('dialog.creditLimitUnreadable'));
      if (debt && !next.loan && creditLimit && Number(creditLimit) > 0) next.creditLimit = creditLimit;
      else delete next.creditLimit;
      // A synced account's category for spending its bank sends with no merchant; elsewhere what is set stays.
      if ((connected || account?.unnamedCategory) && !member) {
        const unnamed = field('unnamedCategory');
        if (unnamed && unnamed !== 'none') next.unnamedCategory = unnamed;
        else delete next.unnamedCategory;
      }
      const paidFrom = field('paidFrom');
      if (debt && !next.loan && paidFrom && paidFrom !== 'none') next.paidFrom = paidFrom;
      else delete next.paidFrom;
      // Shown only on a synced card; elsewhere the value stays (a disconnected card still reads its synced rows),
      // unless it is no longer a card.
      if (debt && connected) {
        if (form.has('purchasesAsCredits')) next.purchasesAsCredits = true;
        else delete next.purchasesAsCredits;
      } else if (!debt) {
        delete next.purchasesAsCredits;
      }
      // An amount to keep belongs to cash; cleared, or on anything else, it goes.
      const reserve = amountText(field('reserve'));
      // Text that isn't an amount is refused, never taken for a cleared field.
      if (kind === 'Cash' && reserve && !Number.isFinite(Number(reserve))) throw Error(t('dialog.reserveUnreadable'));
      if (kind === 'Cash' && reserve && Number(reserve) > 0) next.reserve = reserve;
      else delete next.reserve;
      // The exact day, when given, names the year too; a year alone stays a year.
      const day = String(form.get('availableOn') || '');
      const lock = day ? Number(day.slice(0, 4)) : Number(form.get('lockedUntil') || 0);
      if (lock) next.lockedUntil = lock;
      else delete next.lockedUntil;
      if (day) next.availableOn = day;
      else delete next.availableOn;
      if (people) {
        const owners: Record<string, number> = {};
        for (const person of people) {
          const typed = String(form.get(`share:${person.id}`) || '').trim();
          const part = Number(decimalText(typed));
          // A share that can't be read is refused, never left out: leaving it out gives the others the account.
          if (typed && !(Number.isFinite(part) && part >= 0)) {
            throw Error(t('owners.unreadable', { name: person.name ?? t('owners.admin') }));
          }
          if (part > 0) owners[person.id] = part;
        }
        const total = Object.values(owners).reduce((sum, part) => sum + part, 0);
        if (!total) throw Error(t('owners.none'));
        if (total > 100) throw Error(t('owners.tooMuch'));
        delete next.share;
        // The admin's own, whole: no owners to record.
        if (Object.keys(owners).length === 1 && owners.admin === 100) delete next.owners;
        else next.owners = owners;
      } else {
        const typed = String(form.get('share') || '').trim();
        const share = Number(decimalText(typed));
        if (typed && !(Number.isFinite(share) && share > 0 && share <= 100)) throw Error(t('dialog.shareUnreadable'));
        if (typed && share < 100) next.share = share;
        else delete next.share;
      }
      if (status === 'active') {
        delete next.status;
        delete next.archivedOn;
      } else if (status === 'hidden') {
        next.status = 'hidden';
        delete next.archivedOn;
      } else {
        next.status = 'archived';
        next.archivedOn = field('archivedOn') || localDate();
      }
      // Exchange rates default to the daily reference rate; the advanced section allows a manual one.
      if (!connected && next.currency !== 'EUR' && form.get('fxMode') !== 'manual') {
        Object.assign(next, await api('fx/quote', { currency: next.currency }));
      }
      await change(read ? { change: [{ was: read, now: next }] } : { add: [next] }, true);
      onClose();
    } catch (e) {
      const { reason, fresh } = e as Refused;
      const now = read && fresh?.accounts.find(a => a.id === read.id);
      gone.current = reason === 'gone' || reason === 'switched';
      if (reason === 'changed' && now) again(next, now, form.get('fxMode') === 'manual');
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!account) return;
    setSaving(true);
    try {
      if (connected) {
        // The source keeps syncing its other accounts and won't add this one back.
        await api('sources/forget-account', { accountId: account.id, rows: rows![account.id] });
        await reload();
      } else {
        await change({ remove: [toDelete.current!], rows: rows! }, true);
      }
      onClose();
    } catch (thrown) {
      // Dropping a connected account asks the source directly: a refusal there is put in words here.
      const e = connected ? await refused(thrown, true) : thrown;
      const { reason, fresh } = e as Refused;
      gone.current = reason === 'switched';
      toDelete.current = fresh?.accounts.find(a => a.id === account.id) ?? toDelete.current;
      readRows();
      setError((e as Error).message);
      setSaving(false);
    }
  }

  // The sample holds no real entries (the server refuses them too): the way on is Start with my own data.
  if (!account && workspace.demo) {
    return (
      <Dialog title={t('dialog.addAccount')} onClose={onClose}>
        <SampleRefusal text={t(member ? 'dialog.demoMember' : 'dialog.demo')} member={member} onClose={onClose} />
      </Dialog>
    );
  }
  // Step 1 (new entries): what is it?
  if (!account && !type) {
    return (
      <Dialog title={t('dialog.whatToAdd')} wide onClose={onClose}>
        <p>{t('dialog.whatToAddIntro')}</p>
        <div className="type-grid">
          {TYPES.map(({ kind: k, icon: Icon }) => (
            <button key={k} className={`type-tile${k === 'Debt' ? ' debt' : ''}`} onClick={() => setKind(k)}>
              <span className="type-icon">
                <Icon size={20} />
              </span>
              <strong>{t(`types.${k}.title`)}</strong>
              <small>{t(`types.${k}.text`)}</small>
            </button>
          ))}
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      guard
      title={account ? account.name : type ? t(`types.${type.kind}.add`) : t('dialog.addAccount')}
      onClose={close}
    >
      {!account && (
        <button className="text-button" onClick={() => setKind(null)} style={{ marginBottom: 8 }}>
          <ArrowLeft size={14} /> {t('dialog.chooseAnother')}
        </button>
      )}
      <p>
        {connected
          ? debt
            ? t('dialog.connectedDebtIntro')
            : t('dialog.connectedIntro')
          : debt
            ? t('dialog.debtIntro')
            : t('dialog.intro')}
      </p>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      <form className="form" key={attempt} onSubmit={submit}>
        <label>
          {t('dialog.name')}
          <input
            name="name"
            required
            maxLength={120}
            defaultValue={account?.name}
            placeholder={type ? t(`types.${type.kind}.name`) : undefined}
            autoFocus={!account}
          />
        </label>
        {!connected && (
          <>
            <div className="form-row">
              <label>
                {debt ? t('dialog.owed') : t('dialog.value')}
                <input
                  name="amount"
                  inputMode="decimal"
                  required={!account?.balanceUnknown}
                  defaultValue={account?.balanceUnknown ? '' : editableText(account?.amount ?? '')}
                  placeholder={account?.balanceUnknown ? t('dialog.unknown') : '0.00'}
                  autoFocus={Boolean(account) && !terms}
                  pattern="[0-9][0-9\s.,'’]*"
                  title={debt ? t('dialog.numberTitle') : t('dialog.amountTitle')}
                />
              </label>
              <label>
                {t('dialog.currency')}
                <SelectField
                  label={t('dialog.currency')}
                  value={currency}
                  onChange={setCurrency}
                  options={currencyOptions()}
                />
              </label>
            </div>
            <div className="form-row">
              <label>
                {t('dialog.valueDate')}
                <input type="date" name="asOf" required defaultValue={account?.asOf || localDate()} max={localDate()} />
              </label>
              <label>
                <span>
                  {t('dialog.where')} <span className="optional">{t('dialog.optional')}</span>
                </span>
                <input
                  name="institution"
                  maxLength={120}
                  defaultValue={account?.institution === 'Manual' ? '' : account?.institution}
                  placeholder={type ? t(`types.${type.kind}.where`) : undefined}
                />
              </label>
            </div>
            {currency !== 'EUR' && (
              <details className="advanced" open={UNRATED.has(currency) || manualRate ? true : undefined}>
                <summary>{t('dialog.fx')}</summary>
                <FXFields
                  currency={currency}
                  manualRate={account?.fx}
                  manualDate={account?.fxDate}
                  manual={manualRate}
                />
              </details>
            )}
          </>
        )}
        {repayable && <LoanTerms account={account} accounts={workspace.accounts} focus={terms} />}
        {/* What few accounts need sits folded away, and opens by itself when one of them is already set. */}
        {/* In a household a new account's owners are chosen as it is added, so they are in view. */}
        <details className="advanced" open={moreSet || (!account && people) ? true : undefined}>
          <summary>
            <span>{t('dialog.more')}</span>
          </summary>
          {(kind === 'Investments' || kind === 'Crypto') && (
            <OptionRow label={t('dialog.costBasis')} hint={t('dialog.costBasisHint')} labelled={false}>
              {() => (
                <SelectField
                  label={t('dialog.costBasis')}
                  value={costBasisMethod ?? 'fifo'}
                  onChange={value => setCostBasisMethod(value as Account['costBasisMethod'])}
                  options={(['fifo', 'lifo', 'hifo', 'average'] as const).map(value => ({
                    value,
                    label: t(`dialog.${value}`),
                  }))}
                />
              )}
            </OptionRow>
          )}
          {repayable && (
            <OptionRow label={t('dialog.repaymentDay')} hint={t('dialog.repaymentDayHint')}>
              {({ id, describedBy }) => (
                <input
                  id={id}
                  aria-describedby={describedBy}
                  name="repaymentDay"
                  inputMode="numeric"
                  pattern="([1-9]|[12][0-9]|3[01])"
                  title={t('dialog.repaymentDayTitle')}
                  defaultValue={account?.repaymentDay}
                  placeholder={t('dialog.repaymentDayPlaceholder')}
                />
              )}
            </OptionRow>
          )}
          {repayable && (
            <OptionRow label={t('dialog.creditLimit', { currency })} hint={t('dialog.creditLimitHint')}>
              {({ id, describedBy }) => (
                <input
                  id={id}
                  aria-describedby={describedBy}
                  name="creditLimit"
                  inputMode="decimal"
                  defaultValue={editableText(account?.creditLimit ?? '')}
                  placeholder="0.00"
                  pattern="[0-9][0-9\s.,'’]*"
                  title={t('dialog.numberTitle')}
                />
              )}
            </OptionRow>
          )}
          {repayable && (
            <OptionRow label={t('dialog.paidFrom')} hint={t('dialog.paidFromHint')} labelled={false}>
              {() => (
                <SelectField
                  label={t('dialog.paidFrom')}
                  name="paidFrom"
                  defaultValue={
                    account?.paidFrom && cashAccounts.some(a => a.id === account.paidFrom) ? account.paidFrom : 'none'
                  }
                  options={[
                    { value: 'none', label: t('dialog.paidFromNone') },
                    ...cashAccounts.map(a => ({ value: a.id, label: a.name })),
                  ]}
                />
              )}
            </OptionRow>
          )}
          {/* The household's to set, like a rule; shown too where one was set from the sorting dialog. */}
          {(connected || account?.unnamedCategory) && !member && (
            <OptionRow label={t('dialog.unnamed')} hint={t('dialog.unnamedHint')} labelled={false}>
              {() => (
                <SelectField
                  label={t('dialog.unnamed')}
                  name="unnamedCategory"
                  defaultValue={account?.unnamedCategory ?? 'none'}
                  options={[
                    { value: 'none', label: t('dialog.unnamedNone') },
                    ...categoryOptions(
                      SPENDING_CATEGORIES.filter(c => c !== 'Uncategorized' && !TRANSFER_CATEGORIES.has(c)),
                    ),
                  ]}
                />
              )}
            </OptionRow>
          )}
          {repayable && connected && (
            <OptionRow label={t('dialog.purchasesAsCredits')} hint={t('dialog.purchasesAsCreditsHint')}>
              {({ id, describedBy }) => (
                <input
                  id={id}
                  aria-describedby={describedBy}
                  type="checkbox"
                  role="switch"
                  className="field-option-switch"
                  name="purchasesAsCredits"
                  defaultChecked={account?.purchasesAsCredits === true}
                />
              )}
            </OptionRow>
          )}
          {!debt && (
            <OptionRow label={t('dialog.lockedUntil')} hint={t('dialog.lockedUntilHint')}>
              {({ id, describedBy }) => (
                <input
                  id={id}
                  aria-describedby={describedBy}
                  name="lockedUntil"
                  inputMode="numeric"
                  pattern="[0-9]{4}"
                  title={t('dialog.lockedUntilTitle')}
                  defaultValue={account?.lockedUntil}
                  placeholder={t('dialog.lockedUntilPlaceholder', { year: new Date().getFullYear() + 25 })}
                />
              )}
            </OptionRow>
          )}
          {!debt && (
            <OptionRow label={t('dialog.availableOn')} hint={t('dialog.availableOnHint')}>
              {({ id, describedBy }) => (
                <input
                  id={id}
                  aria-describedby={describedBy}
                  name="availableOn"
                  type="date"
                  defaultValue={account?.availableOn}
                />
              )}
            </OptionRow>
          )}
          {kind === 'Cash' && (
            <OptionRow label={t('dialog.reserve', { currency })} hint={t('dialog.reserveHint')}>
              {({ id, describedBy }) => (
                <input
                  id={id}
                  aria-describedby={describedBy}
                  name="reserve"
                  inputMode="decimal"
                  defaultValue={editableText(account?.reserve ?? '')}
                  placeholder="0.00"
                  pattern="[0-9][0-9\s.,'’]*"
                  title={t('dialog.amountTitle')}
                />
              )}
            </OptionRow>
          )}
          {people ? (
            <fieldset className="owners-field">
              <legend>{t('owners.title')}</legend>
              <div className="owners-grid">
                {people.map(person => {
                  const name = person.name ?? t('owners.admin');
                  // An account from before the household is the admin's, at its old share.
                  const part = account ? ownersOf(account)[person.id] : person.id === 'admin' ? 100 : undefined;
                  return (
                    <label key={person.id}>
                      <span>{t('owners.share', { name })}</span>
                      <input name={`share:${person.id}`} inputMode="decimal" defaultValue={part} placeholder="0" />
                    </label>
                  );
                })}
              </div>
              <span className="form-hint">{t('owners.hint')}</span>
            </fieldset>
          ) : fixedShare ? (
            read?.share !== undefined && <p className="form-hint">{t('owners.setByAdmin', { share: read.share })}</p>
          ) : (
            <OptionRow label={t('dialog.share')} hint={t('dialog.shareHint')}>
              {({ id, describedBy }) => (
                <input
                  id={id}
                  aria-describedby={describedBy}
                  name="share"
                  inputMode="decimal"
                  defaultValue={account?.share}
                  placeholder="100"
                />
              )}
            </OptionRow>
          )}
        </details>
        {account && (
          <>
            <OptionRow label={t('dialog.status')} hint={t('dialog.hint')} labelled={false}>
              {() => (
                <SelectField
                  label={t('dialog.status')}
                  value={status}
                  onChange={value => setStatus(value as typeof status)}
                  options={(['active', 'hidden', 'archived'] as const).map(value => ({
                    value,
                    label: t(`dialog.${value}`),
                  }))}
                />
              )}
            </OptionRow>
            {status === 'archived' && (
              <label>
                {t('dialog.closedOn')}
                <input
                  type="date"
                  name="archivedOn"
                  required
                  defaultValue={account.archivedOn || localDate()}
                  max={localDate()}
                />
              </label>
            )}
          </>
        )}
        {confirmDelete ? (
          <>
            {rowsFailed}
            <div className="confirm-row" role="alert">
              {/* An admin's delete can be undone for five minutes (the banner after it); a member's can't. */}
              <span>
                {connected
                  ? t('dialog.removeConnected', {
                      name: account!.name,
                      source: account!.institution || t('dialog.theSource'),
                    })
                  : t(member ? 'dialog.deleteConfirmFinal' : 'dialog.deleteConfirm', { name: account!.name })}
              </span>
              <Button variant="secondary" type="button" onClick={() => setConfirmDelete(false)}>
                {t('dialog.keep')}
              </Button>
              <Button variant="danger" type="button" disabled={saving || !rows} onClick={() => void remove()}>
                {t('dialog.delete')}
              </Button>
            </div>
          </>
        ) : (
          <div className="form-actions">
            {account && !(member && read?.share !== undefined) && (
              <Button
                variant="danger"
                type="button"
                disabled={saving}
                onClick={() => setConfirmDelete(true)}
                style={{ marginInlineEnd: 'auto' }}
              >
                {connected ? t('dialog.removeFromOlvos') : t('dialog.deleteEllipsis')}
              </Button>
            )}
            <Button variant="secondary" type="button" onClick={close}>
              {t('dialog.cancel')}
            </Button>
            <Button variant="primary" disabled={saving}>
              {saving ? t('dialog.saving') : account ? t('dialog.save') : t('dialog.add')}
            </Button>
          </div>
        )}
      </form>
    </Dialog>
  );
}
