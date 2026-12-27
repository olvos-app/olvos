// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings → Beneficiaries (everyone's own, docs/beneficiaries.md): who can read a summary if something happens to
// you, what they see, the letter they read, and how long the wait is. Each person's release code is shown once.
import '../../i18n/text/settings';

import { Check, Copy, KeyRound, Trash2, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useIsMember } from '../../app/auth';
import { useCopy } from '../../app/useCopy';
import {
  addBeneficiary,
  type Beneficiaries as Data,
  BENEFICIARY_PARTS,
  type BeneficiaryPart,
  changeBeneficiary,
  checkKit,
  getBeneficiaries,
  readFailure,
  removeBeneficiary,
  renewBeneficiary,
  saveBeneficiaries,
  stopRelease,
} from '../../lib/api';
import { shortDate } from '../../lib/model';
import { APP, serverAddress } from '../../lib/server';
import { LoadState } from '../ui/LoadState';
import { Button } from '../ui/primitives/button';
import { SectionHeading } from '../ui/SectionHeading';
import { SelectField } from '../ui/SelectField';
import { SetupGuide } from '../ui/SetupGuide';
import { ContinuityKit } from './ContinuityKit';

const WAITS = [7, 14, 30, 60, 90];
const IDLE = [null, 60, 90, 180, 365];

export function Beneficiaries() {
  // A member's notices go to the household's channels, which the admin set up.
  const member = useIsMember();
  const { t } = useTranslation('settings');
  const [data, setData] = useState<Data | null>(null);
  const [name, setName] = useState('');
  const [sees, setSees] = useState<BeneficiaryPart[]>(['accounts', 'debts', 'recurring', 'letter', 'kit']);
  const [letter, setLetter] = useState('');
  const [code, setCode] = useState<{ name: string; code: string } | null>(null);
  const { copied, failed: copyFailed, copy } = useCopy();
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    getBeneficiaries()
      .then(found => {
        setData(found);
        setLetter(found.letter);
      })
      .catch(e => setError(readFailure(e, t('beneficiaries.loadFailed'))));
  }, [attempt, t]);
  // Where they go with the code: this server's own address, which the phone app knows by the name you gave it.
  const address = APP ? serverAddress() : `${window.location.origin}${window.location.pathname}`;
  const release = code && `${address}#/release\n${code.code}`;
  async function run(action: () => Promise<Data | void>) {
    setBusy(true);
    setError('');
    try {
      const next = await action();
      if (next) setData(next);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const partBoxes = (chosen: BeneficiaryPart[], onChange: (next: BeneficiaryPart[]) => void, label: string) => (
    <fieldset className="beneficiary-parts">
      <legend>{label}</legend>
      {BENEFICIARY_PARTS.map(part => (
        <label key={part} className="check">
          <input
            type="checkbox"
            checked={chosen.includes(part)}
            disabled={busy || (chosen.length === 1 && chosen.includes(part))}
            onChange={e =>
              onChange(
                e.target.checked
                  ? BENEFICIARY_PARTS.filter(p => p === part || chosen.includes(p))
                  : chosen.filter(p => p !== part),
              )
            }
          />
          {t(`beneficiaries.parts.${part}`)}
        </label>
      ))}
    </fieldset>
  );
  return (
    <section className="card settings-card household beneficiaries">
      <SectionHeading>{t('beneficiaries.title')}</SectionHeading>
      <p className="settings-intro">{t('beneficiaries.intro')}</p>
      {data && !data.available ? (
        <p className="form-hint">
          {t('beneficiaries.unavailable')} <SetupGuide section="sign-in-and-two-factor" />
        </p>
      ) : (
        data && (
          <>
            <ul className="household-people">
              {data.people.map(person => (
                <li key={person.id} className="beneficiary">
                  <div>
                    <strong>{person.name}</strong>
                    <small className="muted">
                      {t('beneficiaries.added', { date: shortDate(person.createdAt.slice(0, 10)) })}
                    </small>
                    {person.request && (
                      <small className="beneficiary-stage">
                        {t(person.request.stage === 'open' ? 'beneficiaries.open' : 'beneficiaries.waiting', {
                          name: person.name,
                          date: shortDate(person.request.opensAt.slice(0, 10)),
                        })}{' '}
                        <button
                          type="button"
                          className="text-button"
                          disabled={busy}
                          onClick={() => void run(stopRelease)}
                        >
                          {t('beneficiaries.stop')}
                        </button>
                      </small>
                    )}
                    {partBoxes(
                      person.sees,
                      next => void run(() => changeBeneficiary(person.id, next)),
                      t('beneficiaries.seesFor', { name: person.name }),
                    )}
                  </div>
                  <span className="household-actions">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          const next = await renewBeneficiary(person.id);
                          setCode({ name: person.name, code: next.code });
                          return next;
                        })
                      }
                    >
                      <KeyRound size={14} /> {t('beneficiaries.newCode')}
                    </Button>
                    {confirm === person.id ? (
                      <Button
                        variant="danger"
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            const next = await removeBeneficiary(person.id);
                            setConfirm('');
                            if (code?.name === person.name) setCode(null);
                            return next;
                          })
                        }
                      >
                        {t('beneficiaries.confirmRemove', { name: person.name })}
                      </Button>
                    ) : (
                      <button
                        className="icon-btn"
                        aria-label={t('beneficiaries.remove', { name: person.name })}
                        title={t('beneficiaries.remove', { name: person.name })}
                        onClick={() => setConfirm(person.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            {code && release && (
              <div className="household-invite beneficiary-code" role="status">
                <strong>{t('beneficiaries.codeFor', { name: code.name })}</strong>
                <span className="household-link">
                  <code>{code.code}</code>
                  <Button variant="secondary" size="sm" onClick={() => void copy(release)}>
                    {copied(release) ? <Check size={14} /> : <Copy size={14} />}{' '}
                    {copied(release) ? t('beneficiaries.copied') : t('beneficiaries.copy')}
                  </Button>
                </span>
                {copyFailed && (
                  <small className="form-error" role="alert">
                    {copyFailed}
                  </small>
                )}
                <small className="muted">
                  {t('beneficiaries.codeNote', { name: code.name, address: `${address}#/release` })}
                </small>
              </div>
            )}
            <form
              className="household-add beneficiary-add"
              onSubmit={event => {
                event.preventDefault();
                void run(async () => {
                  const next = await addBeneficiary(name.trim(), sees);
                  setCode({ name: name.trim(), code: next.code });
                  setName('');
                  return next;
                });
              }}
            >
              <label>
                {t('beneficiaries.name')}
                <input
                  value={name}
                  maxLength={60}
                  placeholder={t('beneficiaries.namePlaceholder')}
                  onChange={e => setName(e.target.value)}
                />
              </label>
              {partBoxes(sees, setSees, t('beneficiaries.sees'))}
              <Button variant="primary" disabled={busy || !name.trim() || data.people.length >= 5}>
                <UserPlus size={15} /> {t('beneficiaries.add')}
              </Button>
            </form>
            <label className="form-field">
              {t('beneficiaries.letter')}
              <textarea
                value={letter}
                maxLength={8000}
                rows={5}
                placeholder={t('beneficiaries.letterPlaceholder')}
                onChange={e => setLetter(e.target.value)}
                onBlur={() => {
                  if (letter !== data.letter) void run(() => saveBeneficiaries({ letter }));
                }}
              />
            </label>
            <div className="beneficiary-times">
              <div>
                <span>{t('beneficiaries.wait')}</span>
                <SelectField
                  label={t('beneficiaries.wait')}
                  value={String(data.waitDays)}
                  disabled={busy}
                  onChange={value => void run(() => saveBeneficiaries({ waitDays: Number(value) }))}
                  options={WAITS.map(days => ({
                    value: String(days),
                    label: t('beneficiaries.days', { count: days }),
                  }))}
                />
              </div>
              <div>
                <span>{t('beneficiaries.idle')}</span>
                <SelectField
                  label={t('beneficiaries.idle')}
                  value={String(data.idleDays ?? 'off')}
                  disabled={busy}
                  onChange={value =>
                    void run(() => saveBeneficiaries({ idleDays: value === 'off' ? null : Number(value) }))
                  }
                  options={IDLE.map(days => ({
                    value: String(days ?? 'off'),
                    label: days ? t('beneficiaries.days', { count: days }) : t('beneficiaries.idleOff'),
                  }))}
                />
              </div>
            </div>
            <p className="form-hint">{t('beneficiaries.waitHint')}</p>
            <ContinuityKit
              kit={data.kit}
              busy={busy}
              address={`${address}#/release`}
              onSave={kit => void run(() => saveBeneficiaries({ kit }))}
              onChecked={() => void run(checkKit)}
            />
          </>
        )
      )}
      {!data && (
        <LoadState
          label={t('beneficiaries.title')}
          error={error}
          retry={() => {
            setError('');
            setAttempt(n => n + 1);
          }}
        />
      )}
      {data && error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
      <p className="form-hint">{t('beneficiaries.note')}</p>
      {member && <p className="form-hint">{t('beneficiaries.memberChannels')}</p>}
    </section>
  );
}
