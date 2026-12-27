// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Planning allowances shared by accounts, with editable examples and explicit unknown room.
import '../../i18n/text/limits';

import { Pencil } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { currencies } from '../../../shared/core/domain.mjs';
import { appLocale } from '../../../shared/core/locale.mjs';
import { LIMIT_EXAMPLES } from '../../../shared/investments/limits.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import {
  type ContributionLimit,
  type ContributionLimitInput,
  getContributionLimits,
  type ReadFailure,
  readFailure,
  removeContributionLimit,
  saveContributionLimit,
} from '../../lib/api';
import { shortDate } from '../../lib/model';
import { amountText } from '../../lib/numbers.mjs';
import { ConfirmStep } from '../ui/ConfirmStep';
import { Button } from '../ui/primitives/button';
import { SelectField } from '../ui/SelectField';
import { Card, Dialog, InfoTip, ReadFailed, useBarWidth } from '../ui/ui';

/** The last day of a month a yearly start can fall on, as "28": 29 February isn't one. */
const daysIn = (month: string) => String(new Date(Date.UTC(2023, Number(month), 0)).getUTCDate());

export function ContributionLimits() {
  const barWidth = useBarWidth();
  const { t } = useTranslation('limits');
  const { workspace, revision } = useData();
  const { currency, amount, format, hidden } = usePreferences();
  const [limits, setLimits] = useState<ContributionLimit[]>([]);
  const [error, setError] = useState<ReadFailure>('');
  const [loaded, setLoaded] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [editing, setEditing] = useState<ContributionLimitInput | null>(null);
  useEffect(() => {
    let ignore = false;
    getContributionLimits()
      .then(data => {
        if (!ignore) {
          setLimits(data.limits);
          setError('');
          setLoaded(true);
        }
      })
      .catch(reason => {
        if (!ignore) setError(readFailure(reason));
      });
    return () => {
      ignore = true;
    };
  }, [workspace, revision, refresh]);
  const add = () =>
    setEditing({ name: '', amount: '', currency, yearStart: '01-01', accountIds: [], withdrawalsRestore: false });
  // While they are read the card stands as it does with none, with nothing to press yet.
  const none = !error && !limits.length;
  return (
    <>
      <Card
        className="contribution-limits"
        title={t('title')}
        // With none yet: the heading, one line and the button. What a limit is waits behind the info icon.
        subtitle={none ? t('emptyBody') : undefined}
        notes={[t('subtitle')]}
        bodyClass={none ? '' : undefined}
        action={
          limits.length ? (
            <button className="text-button" onClick={add}>
              {t('add')}
            </button>
          ) : none ? (
            <Button variant="secondary" disabled={!loaded} onClick={add}>
              {t('add')}
            </Button>
          ) : undefined
        }
      >
        {error ? (
          <ReadFailed what={t('readWhat')} failed={error} onRetry={() => setRefresh(value => value + 1)} />
        ) : limits.length ? (
          <div className="budget-grid goal-grid">
            {limits.map(limit => (
              <div className="goal-row contribution-limit" key={limit.id}>
                <div className="goal-head">
                  <strong>{limit.name}</strong>
                  <button
                    className="icon-btn"
                    aria-label={t('edit', { name: limit.name })}
                    onClick={() => setEditing(limit)}
                  >
                    <Pencil size={14} />
                  </button>
                </div>
                <span className="limit-room">
                  <strong>
                    {limit.remaining === null
                      ? t('roomUnknown')
                      : t(limit.remaining.startsWith('-') ? 'over' : 'remaining', {
                          room: amount(limit.remaining.replace(/^-/, ''), limit.currency),
                        })}
                  </strong>
                  {/* Why the room can't be told, then what counts towards it: a sentence each, behind the tip. */}
                  <InfoTip label={limit.name}>
                    {[
                      limit.incompleteAccounts.length > 0 && t('incomplete'),
                      limit.unknown > 0 && t('unvalued', { count: limit.unknown }),
                      t(limit.withdrawalsRestore ? 'restores' : 'noRestore'),
                      t('notCounted'),
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  </InfoTip>
                </span>
                <span
                  className="usual-bars"
                  role="progressbar"
                  aria-label={t('used', { name: limit.name })}
                  aria-valuemin={hidden ? undefined : 0}
                  aria-valuemax={hidden ? undefined : 100}
                  aria-valuenow={hidden || limit.percent === null ? undefined : Math.min(100, limit.percent)}
                  aria-valuetext={
                    hidden
                      ? t('hidden')
                      : limit.percent === null
                        ? t('unknownValue')
                        : t('usedOf', {
                            used: format(Number(limit.used), limit.currency),
                            limit: format(Number(limit.amount), limit.currency),
                          })
                  }
                >
                  <span style={{ width: hidden || limit.percent === null ? '0%' : barWidth(limit.percent, 100) }} />
                </span>
                <small className="muted">
                  {t(limit.remaining === null ? 'limitLineKnown' : 'limitLine', {
                    used: amount(limit.used, limit.currency),
                    amount: format(Number(limit.amount), limit.currency),
                    to: shortDate(limit.yearTo),
                  })}
                </small>
                <small className="muted">
                  {limit.accountIds
                    .map(id => workspace?.accounts.find(account => account.id === id)?.name ?? t('missingAccount'))
                    .join(', ')}
                </small>
              </div>
            ))}
          </div>
        ) : null}
      </Card>
      {editing && (
        <LimitDialog
          limit={editing}
          onClose={changed => {
            setEditing(null);
            if (changed) setRefresh(value => value + 1);
          }}
        />
      )}
    </>
  );
}

function LimitDialog({ limit, onClose }: { limit: ContributionLimitInput; onClose: (changed: boolean) => void }) {
  const { t } = useTranslation('limits');
  const { workspace } = useData();
  const [draft, setDraft] = useState(limit);
  const [example, setExample] = useState('custom');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await action();
      onClose(true);
    } catch (reason) {
      setError((reason as Error).message);
      setBusy(false);
    }
  }
  const [month, day] = draft.yearStart.split('-');
  function submit(event: FormEvent) {
    event.preventDefault();
    void run(() => saveContributionLimit({ ...draft, amount: amountText(draft.amount) }));
  }
  return (
    <Dialog title={limit.id ? t('dialog.edit') : t('dialog.add')} onClose={() => onClose(false)} guard>
      <form className="form" onSubmit={submit}>
        <SelectField
          label={t('dialog.example')}
          value={example}
          options={[
            { value: 'custom', label: t('dialog.custom') },
            ...LIMIT_EXAMPLES.map((example, index) => ({ value: String(index), label: example.name })),
          ]}
          onChange={value => {
            setExample(value);
            const example = LIMIT_EXAMPLES[Number(value)];
            if (example) setDraft({ ...draft, ...example });
          }}
        />
        <small className="muted">{t('dialog.exampleNote')}</small>
        <label>
          {t('dialog.name')}
          <input
            required
            maxLength={80}
            value={draft.name}
            onChange={event => setDraft({ ...draft, name: event.target.value })}
          />
        </label>
        <div className="form-row">
          <label>
            {t('dialog.amount')}
            <input
              required
              inputMode="decimal"
              value={draft.amount}
              onChange={event => setDraft({ ...draft, amount: event.target.value })}
            />
          </label>
          <label>
            {t('dialog.currency')}
            <SelectField
              label={t('dialog.currencyLabel')}
              value={draft.currency}
              options={Object.keys(currencies).map(code => ({ value: code, label: code }))}
              onChange={currency => setDraft({ ...draft, currency })}
            />
          </label>
        </div>
        <div className="form-row">
          <label>
            {t('dialog.yearStartMonth')}
            <SelectField
              label={t('dialog.yearStartMonth')}
              value={month}
              options={Array.from({ length: 12 }, (_, i) => ({
                value: String(i + 1).padStart(2, '0'),
                label: new Date(Date.UTC(2023, i, 1)).toLocaleDateString(appLocale(), {
                  month: 'long',
                  timeZone: 'UTC',
                }),
              }))}
              // A day the new month doesn't have becomes its last one.
              onChange={value =>
                setDraft({ ...draft, yearStart: `${value}-${day > daysIn(value) ? daysIn(value) : day}` })
              }
            />
          </label>
          <label>
            {t('dialog.yearStartDay')}
            <SelectField
              label={t('dialog.yearStartDay')}
              value={day}
              options={Array.from({ length: Number(daysIn(month)) }, (_, i) => ({
                value: String(i + 1).padStart(2, '0'),
                label: String(i + 1),
              }))}
              onChange={value => setDraft({ ...draft, yearStart: `${month}-${value}` })}
            />
          </label>
        </div>
        <fieldset className="goal-accounts">
          <legend>{t('dialog.accounts')}</legend>
          {workspace?.accounts
            .filter(account => account.kind !== 'Debt')
            .map(account => (
              <label className="check" key={account.id}>
                <input
                  type="checkbox"
                  checked={draft.accountIds.includes(account.id)}
                  onChange={event =>
                    setDraft({
                      ...draft,
                      accountIds: event.target.checked
                        ? [...draft.accountIds, account.id]
                        : draft.accountIds.filter(id => id !== account.id),
                    })
                  }
                />
                {account.name}
              </label>
            ))}
        </fieldset>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.withdrawalsRestore}
            onChange={event => setDraft({ ...draft, withdrawalsRestore: event.target.checked })}
          />
          {t('dialog.restores')}
        </label>
        <small className="muted">{t('dialog.restoresNote')}</small>
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        <div className="form-actions">
          {limit.id && (
            <ConfirmStep
              note={t('dialog.removeConfirm')}
              action={t('dialog.confirmRemoval')}
              busy={busy}
              onConfirm={() => run(() => removeContributionLimit(limit.id!))}
              trigger={ask => (
                <button type="button" className="text-button" disabled={busy} onClick={ask}>
                  {t('dialog.remove')}
                </button>
              )}
            />
          )}
          <Button variant="secondary" type="button" disabled={busy} onClick={() => onClose(false)}>
            {t('dialog.cancel')}
          </Button>
          <Button variant="primary" disabled={busy}>
            {t('dialog.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
