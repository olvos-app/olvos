// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings → Household (admin only): members, each with a one-time invite link; a new link or removal ends access.
import '../../i18n/text/settings';

import { Check, Copy, Link2, Trash2, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useCopy } from '../../app/useCopy';
import {
  addMember,
  getHousehold,
  type Household as HouseholdData,
  readFailure,
  reinviteMember,
  removeMember,
} from '../../lib/api';
import { shortDate } from '../../lib/model';
import { APP, serverAddress } from '../../lib/server';
import { ConfirmStep } from '../ui/ConfirmStep';
import { LoadState } from '../ui/LoadState';
import { Button } from '../ui/primitives/button';
import { SectionHeading } from '../ui/SectionHeading';
import { SetupGuide } from '../ui/SetupGuide';

export function Household() {
  const { t } = useTranslation('settings');
  const [data, setData] = useState<HouseholdData | null>(null);
  const [name, setName] = useState('');
  const [invite, setInvite] = useState<{ id: string; name: string; link: string } | null>(null);
  const { copied, failed: copyFailed, copy } = useCopy();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    getHousehold()
      .then(setData)
      .catch(e => setError(readFailure(e, t('household.loadFailed'))));
  }, [attempt, t]);
  // An invite opens the server's own page: in the phone app that is the server the person named, not the app itself.
  const linkFor = (token: string) =>
    `${APP ? `${serverAddress()}/` : `${window.location.origin}${window.location.pathname}`}#/invite/${token}`;
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
      setData(await getHousehold());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const newLink = (person: HouseholdData['people'][number]) =>
    run(async () => {
      const { token } = await reinviteMember(person.id);
      setInvite({ id: person.id, name: person.name ?? '', link: linkFor(token) });
    });
  return (
    <section className="card settings-card household">
      <SectionHeading>{t('household.title')}</SectionHeading>
      <p className="settings-intro">{t('household.intro')}</p>
      {data && !data.available ? (
        <p className="form-hint">
          {t('household.unavailable')} <SetupGuide section="a-household-members-with-their-own-sign-in" />
        </p>
      ) : (
        data && (
          <>
            <ul className="household-people">
              {data.people.map(person => (
                <li key={person.id}>
                  <div>
                    <strong>{person.role === 'admin' ? t('household.you') : person.name}</strong>
                    <small className="muted">
                      {person.role === 'admin'
                        ? t('household.admin')
                        : person.joined
                          ? t('household.member')
                          : t('household.invited', { date: shortDate((person.createdAt ?? '').slice(0, 10)) })}
                    </small>
                  </div>
                  {person.role !== 'admin' && (
                    <span className="household-actions">
                      {/* Someone who hasn't joined has nothing to lose: their unused link is only replaced. */}
                      <ConfirmStep
                        trigger={ask => (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={busy}
                            onClick={person.joined ? ask : () => void newLink(person)}
                          >
                            <Link2 size={14} /> {t('household.newLink')}
                          </Button>
                        )}
                        note={t('household.newLinkNote', { name: person.name })}
                        action={t('household.confirmNewLink')}
                        busy={busy}
                        onConfirm={() => newLink(person)}
                      />
                      <ConfirmStep
                        trigger={ask => (
                          <button
                            className="icon-btn"
                            aria-label={t('household.remove', { name: person.name })}
                            title={t('household.remove', { name: person.name })}
                            disabled={busy}
                            onClick={ask}
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                        note={t('household.removeNote')}
                        action={t('household.confirmRemove', { name: person.name })}
                        busy={busy}
                        onConfirm={() =>
                          run(async () => {
                            await removeMember(person.id);
                            if (invite?.id === person.id) setInvite(null);
                          })
                        }
                      />
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {invite && (
              <div className="household-invite" role="status">
                <strong>{t('household.linkFor', { name: invite.name })}</strong>
                <span className="household-link">
                  <code>{invite.link}</code>
                  <Button variant="secondary" size="sm" onClick={() => void copy(invite.link)}>
                    {copied(invite.link) ? <Check size={14} /> : <Copy size={14} />}{' '}
                    {copied(invite.link) ? t('household.copied') : t('household.copy')}
                  </Button>
                </span>
                {copyFailed && (
                  <small className="form-error" role="alert">
                    {copyFailed}
                  </small>
                )}
                <small className="muted">{t('household.linkNote', { name: invite.name })}</small>
              </div>
            )}
            <form
              className="household-add"
              onSubmit={event => {
                event.preventDefault();
                void run(async () => {
                  const { person, token } = await addMember(name);
                  setInvite({ id: person.id, name: person.name ?? name, link: linkFor(token) });
                  setName('');
                });
              }}
            >
              <label>
                {t('household.name')}
                <input
                  value={name}
                  maxLength={60}
                  placeholder={t('household.namePlaceholder')}
                  onChange={e => setName(e.target.value)}
                />
              </label>
              <Button variant="primary" disabled={busy || !name.trim()}>
                <UserPlus size={15} /> {t('household.invite')}
              </Button>
            </form>
          </>
        )
      )}
      {!data && (
        <LoadState
          label={t('household.title')}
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
      <p className="form-hint">{t('household.note')}</p>
    </section>
  );
}
