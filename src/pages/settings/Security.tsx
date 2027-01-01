// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings → Security: sign-in, two-step codes and the devices signed in.
import '../../i18n/text/settings';

import { KeyRound, LogOut, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { RecoveryCodes, useAuth } from '../../app/auth';
import { ConfirmStep } from '../../components/ui/ConfirmStep';
import { Button } from '../../components/ui/primitives/button';
import { SetupGuide } from '../../components/ui/SetupGuide';
import { ReadFailed, Switch } from '../../components/ui/ui';
import { api } from '../../lib/api';
import { askUnlock, type LockKind, lockKind, setAppLock, useAppLock } from '../../lib/applock';
import { APP } from '../../lib/server';
import { Row } from './Row';

export function Security() {
  const { t } = useTranslation('settings');
  const { status, signOut, refresh } = useAuth();
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState('');

  if (codes) {
    return (
      <section className="card settings-card">
        <RecoveryCodes
          codes={codes}
          onContinue={() => {
            setCodes(null);
            void refresh();
          }}
        />
      </section>
    );
  }
  return (
    <section className="card settings-card">
      <h2>{t('security.title')}</h2>
      {APP && <AppLockRow />}
      {!status.enabled ? (
        <>
          <div className="alert note">
            <ShieldCheck size={16} style={{ flex: 'none' }} />
            <span>{t('security.off')}</span>
          </div>
          <Row
            title={t('security.turnOn')}
            hint={
              <>
                {t('security.turnOnHint')} <SetupGuide section="sign-in-and-two-factor" />
              </>
            }
          />
        </>
      ) : (
        <>
          {status.oidc && (
            <Row
              title={t('security.sso')}
              hint={
                <span className="oidc-details">
                  {t('security.ssoHint', { host: status.oidc.issuerHost, allowed: status.oidc.allowed?.join(', ') })}
                </span>
              }
            >
              <span className="chip on">{t('security.on')}</span>
            </Row>
          )}
          {status.person?.role === 'member' && (
            <Row title={t('household.signedInAs', { name: status.person.name })} hint={t('household.memberHint')}>
              <span className="chip on">{t('household.member')}</span>
            </Row>
          )}
          <Row
            title={t('security.password')}
            hint={status.person?.role === 'member' ? t('household.memberPassword') : t('security.passwordHint')}
          >
            <span className={`chip${status.password ? ' on' : ''}`}>
              {status.password ? t('security.on') : t('security.offChip')}
            </span>
          </Row>
          <Row
            title={t('security.twoFactor')}
            hint={
              status.twoFactor ? (
                <>
                  {t(status.person?.role === 'member' ? 'security.codesLeftMember' : 'security.codesLeft', {
                    count: status.recoveryCodesLeft ?? 0,
                  })}{' '}
                  <SetupGuide section="sign-in-and-two-factor" />
                </>
              ) : status.password ? (
                <>
                  {t('security.addTotp')} <SetupGuide section="sign-in-and-two-factor" />
                </>
              ) : (
                t('security.providerMfa')
              )
            }
          >
            <span className={`chip${status.twoFactor ? ' on' : ''}`}>
              {status.twoFactor ? t('security.on') : t('security.offChip')}
            </span>
          </Row>
          <SignedInDevices />
          {error && <div className="alert error">{error}</div>}
          <div className="settings-actions">
            {status.twoFactor && (
              <ConfirmStep
                note={t('security.newCodesNote')}
                action={t('security.newCodesConfirm')}
                onConfirm={async () => {
                  try {
                    setCodes((await api<{ recoveryCodes: string[] }>('auth/recovery-codes', {})).recoveryCodes);
                  } catch (e) {
                    setError((e as Error).message);
                  }
                }}
                trigger={ask => (
                  <Button variant="secondary" onClick={ask}>
                    <KeyRound size={15} /> {t('security.newCodes')}
                  </Button>
                )}
              />
            )}
            <Button variant="secondary" onClick={() => void signOut()}>
              <LogOut size={15} /> {t('security.signOut')}
            </Button>
            {/* Signing out every device ends everyone's sessions, so it is the admin's to do. */}
            {(!status.person || status.person.role === 'admin') && (
              <Button variant="danger" onClick={() => void signOut(true)}>
                {t('security.signOutAll')}
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

type SignedIn = {
  id: string;
  device: string | null;
  app: boolean;
  createdAt: string;
  usedAt: string;
  current: boolean;
};

/** Each browser and phone this person is signed in on, with a way to sign another one out (a lost phone). */
function SignedInDevices() {
  const { t } = useTranslation('settings');
  const [sessions, setSessions] = useState<SignedIn[] | null>(null);
  const [unread, setUnread] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(
    () =>
      api<{ sessions: SignedIn[] }>('auth/sessions')
        .then(result => {
          setSessions(result.sessions);
          setUnread(false);
        })
        .catch(() => setUnread(true)),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const failed = unread && <ReadFailed what={t('security.devices.readWhat')} onRetry={() => void load()} />;
  if (!sessions?.length) return failed || null;
  const day = (at: string) =>
    new Date(at).toLocaleDateString(appLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <div className="signed-in" role="group" aria-label={t('security.devices.title')}>
      <h3>{t('security.devices.title')}</h3>
      {sessions.map(session => {
        const name = session.device ?? t(session.app ? 'security.devices.app' : 'security.devices.browser');
        return (
          <Row
            key={session.id}
            title={session.app && session.device ? t('security.devices.named', { name }) : name}
            hint={t('security.devices.used', { used: day(session.usedAt), since: day(session.createdAt) })}
          >
            {session.current ? (
              <span className="chip on">{t('security.devices.current')}</span>
            ) : (
              <Button
                variant="secondary"
                aria-label={t('security.devices.signOutLabel', { name })}
                onClick={async () => {
                  setError('');
                  try {
                    await api('auth/sessions/revoke', { id: session.id });
                  } catch (e) {
                    setError((e as Error).message);
                  }
                  void load();
                }}
              >
                {t('security.signOut')}
              </Button>
            )}
          </Row>
        );
      })}
      {failed}
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

/** The phone app's lock: on this phone only. Turning it on asks once, so a lock that can't be opened is never set. */
function AppLockRow() {
  const { t } = useTranslation('settings');
  const { t: tc } = useTranslation('common');
  const on = useAppLock();
  const [kind, setKind] = useState<LockKind | null>(null);
  // One ask at a time: a quick second press doesn't open a second sheet.
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    void lockKind().then(setKind);
  }, []);
  if (kind === null) return null;
  const hint = kind === 'face' || kind === 'optic' ? 'face' : kind === 'unknown' ? 'passcode' : kind;
  return (
    <Row title={t('security.appLock.title')} hint={t(`security.appLock.${hint}`)}>
      <Switch
        label={t('security.appLock.title')}
        checked={on}
        disabled={asking || (kind === 'none' && !on)}
        onChange={async next => {
          if (!next) return setAppLock(false);
          setAsking(true);
          try {
            if (await askUnlock(tc('appLock.reason'), tc('appLock.cancel'))) setAppLock(true);
          } finally {
            setAsking(false);
          }
        }}
      />
    </Row>
  );
}
