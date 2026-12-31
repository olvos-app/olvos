// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings → Household agreement: what the household shares and how it splits, a shared reserve, and who reviews
// which open questions. Any change is a proposal the others accept; the figures come only from joint accounts.
import '../../i18n/text/settings';

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { SPENDING_CATEGORIES, TRANSFER_CATEGORIES } from '../../../shared/cashflow/categories.mjs';
import { currencies } from '../../../shared/core/domain.mjs';
import { appLocale } from '../../../shared/core/locale.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { usePreferences } from '../../app/preferences';
import {
  type Agreement,
  type AgreementTerms,
  answerAgreement,
  getAgreement,
  proposeAgreement,
  type ReadFailure,
  readFailure,
  REVIEW_GROUPS,
} from '../../lib/api';
import { categoryName } from '../../lib/categoryName';
import { listText } from '../../lib/listText';
import { shortDate } from '../../lib/model';
import { amountText, decimalText, editableText } from '../../lib/numbers.mjs';
import { LoadState } from '../ui/LoadState';
import { Button } from '../ui/primitives/button';
import { SectionHeading } from '../ui/SectionHeading';
import { SelectField } from '../ui/SelectField';
import { Bar, ReadFailed } from '../ui/ui';

// A select can't hold an empty value; this stands for nobody in particular.
const EVERYONE = 'everyone';
const CHOICES = SPENDING_CATEGORIES.filter(c => c !== 'Uncategorized' && !TRANSFER_CATEGORIES.has(c));

export function HouseholdAgreement() {
  const { t } = useTranslation('settings');
  const { currency, format } = usePreferences();
  const [data, setData] = useState<Agreement | null>(null);
  const [failed, setFailed] = useState<ReadFailure>(false);
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    getAgreement(currency)
      .then(next => {
        if (!live) return;
        setFailed(false);
        setData(next);
      })
      .catch(error => live && setFailed(readFailure(error)));
    return () => {
      live = false;
    };
  }, [currency, attempt]);
  async function run(action: () => Promise<Agreement>) {
    setBusy(true);
    setError('');
    try {
      setData(await action());
      setEditing(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card settings-card agreement" aria-labelledby="agreement-title">
      <SectionHeading id="agreement-title">{t('agreement.title')}</SectionHeading>
      {data && failed && (
        <ReadFailed
          failed={failed}
          what={t('agreement.readWhat')}
          onRetry={() => {
            setFailed(false);
            setAttempt(n => n + 1);
          }}
        />
      )}
      {!data && (
        <LoadState
          label={t('agreement.title')}
          error={typeof failed === 'string' ? failed : failed ? t('agreement.loadFailed') : ''}
          retry={() => {
            setFailed(false);
            setAttempt(n => n + 1);
          }}
        />
      )}
      {data && !data.available && <p className="settings-intro">{t('agreement.noHousehold')}</p>}
      {data?.available && (
        <AgreementBody data={data} busy={busy} editing={editing} format={format} onEdit={setEditing} run={run} />
      )}
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
    </section>
  );
}

type Available = Extract<Agreement, { available: true }>;

function AgreementBody({
  data,
  busy,
  editing,
  format,
  onEdit,
  run,
}: {
  data: Available;
  busy: boolean;
  editing: boolean;
  format: (n: number, code?: string) => string;
  onEdit: (on: boolean) => void;
  run: (action: () => Promise<Agreement>) => Promise<void>;
}) {
  const { t } = useTranslation('settings');
  const { currency } = usePreferences();
  const nameOf = (id: string) =>
    id === data.me
      ? t('agreement.you')
      : (data.people.find(p => p.id === id)?.name ?? (id === 'admin' ? t('agreement.admin') : t('agreement.someone')));
  const agreed = data.agreedAt !== null;
  const proposal = data.proposal;
  const f = data.figures;
  const money = (amount: string | null, code = f.currency) =>
    amount === null ? t('agreement.unknown') : format(Number(amount), code);
  return (
    <>
      <p className="settings-intro">{t('agreement.intro')}</p>
      {proposal && (
        <div className="agreement-proposal" role="region" aria-label={t('agreement.proposalTitle')}>
          <strong>
            {t('agreement.proposedBy', {
              name: nameOf(proposal.by),
              date: shortDate(localDate(new Date(proposal.at))),
            })}
          </strong>
          <Terms terms={proposal.terms} nameOf={nameOf} money={money} />
          {proposal.accepted.includes(data.me) ? (
            <p className="form-hint">
              {t('agreement.waitingFor', {
                names: listText(data.people.filter(p => !proposal.accepted.includes(p.id)).map(p => nameOf(p.id))),
              })}
            </p>
          ) : (
            <div className="kit-actions">
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => void run(() => answerAgreement({ accept: true, at: proposal.at, currency }))}
              >
                {t('agreement.accept')}
              </Button>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => void run(() => answerAgreement({ accept: false, at: proposal.at, currency }))}
              >
                {t('agreement.decline')}
              </Button>
            </div>
          )}
        </div>
      )}
      {agreed && !data.partsFit && (
        <p className="alert note" role="status">
          {t('agreement.partsOff')}
        </p>
      )}
      {agreed ? (
        <>
          <p className="form-hint">
            {t('agreement.agreedOn', { date: shortDate(localDate(new Date(data.agreedAt!))) })}
          </p>
          <Terms terms={data} nameOf={nameOf} money={money} />
          {data.shared.categories.length > 0 && (
            <dl className="agreement-figures">
              <div>
                <dt>{t('agreement.spent')}</dt>
                <dd>{money(f.spent)}</dd>
              </div>
              <div>
                <dt>{t('agreement.yourPart', { percent: Math.round(f.share * 10) / 10 })}</dt>
                <dd>{money(f.yourPart)}</dd>
              </div>
              <div>
                <dt>{t('agreement.youPaid')}</dt>
                <dd>{money(f.youPaid)}</dd>
              </div>
            </dl>
          )}
          {f.yourPart !== null && f.youPaid !== null && data.shared.categories.length > 0 && (
            <p className="form-hint">
              {Number(f.youPaid) === Number(f.yourPart)
                ? t('agreement.even')
                : t(Number(f.youPaid) > Number(f.yourPart) ? 'agreement.more' : 'agreement.less', {
                    amount: format(Math.abs(Number(f.youPaid) - Number(f.yourPart)), f.currency),
                  })}{' '}
              {t('agreement.jointOnly')}
            </p>
          )}
          {f.reserve && (
            <div className="agreement-reserve">
              <span>{t('agreement.reserve')}</span>
              {f.reserve.held !== null && (
                <Bar
                  value={Math.min(Number(f.reserve.held), Number(f.reserve.target))}
                  max={Number(f.reserve.target)}
                />
              )}
              <span className="muted">
                {f.reserve.held === null
                  ? t('agreement.reserveUnknown', {
                      target: money(f.reserve.target, f.reserve.currency),
                    })
                  : t('agreement.reserveHeld', {
                      held: money(f.reserve.held, f.reserve.currency),
                      target: money(f.reserve.target, f.reserve.currency),
                    })}
              </span>
            </div>
          )}
        </>
      ) : (
        !proposal && <p className="form-hint">{t('agreement.none')}</p>
      )}
      {editing ? (
        <Propose data={data} busy={busy} nameOf={nameOf} onCancel={() => onEdit(false)} run={run} />
      ) : (
        <div className="kit-actions">
          <Button variant="secondary" onClick={() => onEdit(true)}>
            {agreed || proposal ? t('agreement.change') : t('agreement.start')}
          </Button>
        </div>
      )}
    </>
  );
}

/** The terms in a few lines: what is shared and how, the reserve, and who reviews what. */
function Terms({
  terms,
  nameOf,
  money,
}: {
  terms: AgreementTerms;
  nameOf: (id: string) => string;
  money: (amount: string | null, code?: string) => string;
}) {
  const { t } = useTranslation('settings');
  const reviews = REVIEW_GROUPS.filter(group => terms.reviews[group]);
  return (
    <ul className="agreement-terms">
      <li>
        {terms.shared.categories.length
          ? t(terms.shared.split === 'custom' ? 'agreement.sharedCustom' : 'agreement.sharedEqual', {
              categories: listText(terms.shared.categories.map(categoryName)),
              parts: listText(
                Object.entries(terms.shared.parts).map(([id, part]) =>
                  t('agreement.partOf', { name: nameOf(id), percent: part }),
                ),
              ),
            })
          : t('agreement.nothingShared')}
      </li>
      {terms.reserve && (
        <li>{t('agreement.reserveTerm', { amount: money(terms.reserve.amount, terms.reserve.currency) })}</li>
      )}
      {reviews.map(group => (
        <li key={group}>
          {t('agreement.reviews', { name: nameOf(terms.reviews[group]!), what: t(`agreement.groups.${group}`) })}
        </li>
      ))}
    </ul>
  );
}

function Propose({
  data,
  busy,
  nameOf,
  onCancel,
  run,
}: {
  data: Available;
  busy: boolean;
  nameOf: (id: string) => string;
  onCancel: () => void;
  run: (action: () => Promise<Agreement>) => Promise<void>;
}) {
  const { t } = useTranslation('settings');
  const { currency } = usePreferences();
  const start = data.proposal?.terms ?? data;
  const [categories, setCategories] = useState<string[]>(start.shared.categories);
  const [split, setSplit] = useState(start.shared.split);
  const [parts, setParts] = useState<Record<string, string>>(() => {
    // Equal parts in hundredths of a percent that add up to exactly 100: the first ones take the remainder.
    const each = Math.floor(10000 / data.people.length);
    const rest = 10000 - each * data.people.length;
    return Object.fromEntries(
      data.people.map((p, i) => [p.id, editableText(start.shared.parts[p.id] ?? (each + (i < rest ? 1 : 0)) / 100)]),
    );
  });
  const [reserveOn, setReserveOn] = useState(Boolean(start.reserve));
  const [amount, setAmount] = useState(editableText(start.reserve?.amount ?? ''));
  const [reserveCurrency, setReserveCurrency] = useState(start.reserve?.currency ?? currency);
  const [accounts, setAccounts] = useState<string[]>(start.reserve?.accountIds ?? []);
  const [reviews, setReviews] = useState<Record<string, string>>({ ...start.reviews } as Record<string, string>);
  const options = [...new Set([...CHOICES, ...categories])];
  // What the typed parts add up to, in hundredths of a percent; a part that isn't a number counts as nothing.
  const partsTotal = Object.values(parts).reduce((sum, v) => {
    const n = Number(decimalText(v));
    return sum + (Number.isFinite(n) ? Math.round(n * 100) : 0);
  }, 0);
  const percentText = (hundredths: number) =>
    (hundredths / 100).toLocaleString(appLocale(), { maximumFractionDigits: 2 });
  const toggle = (list: string[], value: string, on: boolean) =>
    on ? [...list, value] : list.filter(item => item !== value);
  function submit() {
    void run(() =>
      proposeAgreement({
        currency,
        shared: {
          categories,
          split,
          parts:
            split === 'custom'
              ? Object.fromEntries(Object.entries(parts).map(([id, v]) => [id, Number(decimalText(v))]))
              : {},
        },
        reserve: reserveOn ? { amount: amountText(amount), currency: reserveCurrency, accountIds: accounts } : null,
        reviews: Object.fromEntries(Object.entries(reviews).filter(([, who]) => who !== EVERYONE)),
      }),
    );
  }
  return (
    <form
      className="agreement-form"
      onSubmit={event => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="agreement-group">
        <h3 className="kit-title">{t('agreement.groupShared')}</h3>
        <fieldset className="pack-parts agreement-cats">
          <legend>
            {t('agreement.shareWhich')} ({t('agreement.chosen', { count: categories.length })})
          </legend>
          {options.map(category => (
            <label key={category} className="check">
              <input
                type="checkbox"
                checked={categories.includes(category)}
                onChange={e => setCategories(list => toggle(list, category, e.target.checked))}
              />
              {categoryName(category)}
            </label>
          ))}
        </fieldset>
        <fieldset className="pack-parts">
          <legend>{t('agreement.howSplit')}</legend>
          <label className="check">
            <input type="radio" name="split" checked={split === 'equal'} onChange={() => setSplit('equal')} />
            {t('agreement.equal')}
          </label>
          <label className="check">
            <input type="radio" name="split" checked={split === 'custom'} onChange={() => setSplit('custom')} />
            {t('agreement.custom')}
          </label>
        </fieldset>
        {split === 'custom' && (
          <div className="form-pair">
            {data.people.map(p => (
              <label key={p.id}>
                {t('agreement.partFor', { name: nameOf(p.id) })}
                <input
                  inputMode="decimal"
                  value={parts[p.id] ?? ''}
                  onChange={e => setParts(all => ({ ...all, [p.id]: e.target.value }))}
                />
              </label>
            ))}
            <p className={partsTotal === 10000 ? 'form-hint' : 'form-hint warn'} role="status">
              {partsTotal === 10000
                ? t('agreement.partsTotal', { total: percentText(partsTotal) })
                : t('agreement.partsShort', { total: percentText(partsTotal) })}
            </p>
          </div>
        )}
      </div>
      <div className="agreement-group">
        <h3 className="kit-title">{t('agreement.groupReserve')}</h3>
        <label className="check pack-option">
          <input type="checkbox" checked={reserveOn} onChange={e => setReserveOn(e.target.checked)} />
          {t('agreement.reserveOn')}
        </label>
        {reserveOn && (
          <>
            <div className="form-pair">
              <label>
                {t('agreement.reserveAmount')}
                <input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
              </label>
              <div className="agreement-select">
                <span aria-hidden="true">{t('agreement.reserveCurrency')}</span>
                <SelectField
                  label={t('agreement.reserveCurrency')}
                  value={reserveCurrency}
                  onChange={setReserveCurrency}
                  options={Object.keys(currencies).map(code => ({ value: code, label: code }))}
                />
              </div>
            </div>
            {data.jointAccounts.length ? (
              <fieldset className="pack-parts">
                <legend>{t('agreement.heldIn')}</legend>
                {data.jointAccounts.map(account => (
                  <label key={account.id} className="check">
                    <input
                      type="checkbox"
                      checked={accounts.includes(account.id)}
                      onChange={e => setAccounts(list => toggle(list, account.id, e.target.checked))}
                    />
                    {account.name}
                  </label>
                ))}
              </fieldset>
            ) : (
              <p className="form-hint">{t('agreement.noJoint')}</p>
            )}
          </>
        )}
      </div>
      <div className="agreement-group">
        <h3 className="kit-title">{t('agreement.groupReviews')}</h3>
        <div className="form-pair agreement-reviews">
          {REVIEW_GROUPS.map(group => (
            <div className="agreement-select" key={group}>
              <span aria-hidden="true">{t('agreement.whoReviews', { what: t(`agreement.groups.${group}`) })}</span>
              <SelectField
                label={t('agreement.whoReviews', { what: t(`agreement.groups.${group}`) })}
                value={reviews[group] ?? EVERYONE}
                onChange={who => setReviews(all => ({ ...all, [group]: who }))}
                options={[
                  { value: EVERYONE, label: t('agreement.everyone') },
                  ...data.people.map(p => ({ value: p.id, label: nameOf(p.id) })),
                ]}
              />
            </div>
          ))}
        </div>
        <p className="form-hint">{t('agreement.reviewHint')}</p>
      </div>
      <div className="kit-actions">
        <Button variant="primary" type="submit" disabled={busy}>
          {t('agreement.propose')}
        </Button>
        <Button variant="secondary" type="button" onClick={onCancel}>
          {t('agreement.cancel')}
        </Button>
      </div>
      <p className="form-hint">{t('agreement.proposeHint')}</p>
    </form>
  );
}
