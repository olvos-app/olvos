// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings → About: the version, updates and where to read more.
import '../../i18n/text/settings';

import { Trans, useTranslation } from 'react-i18next';

import { useIsMember } from '../../app/auth';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { LogoMark } from '../../components/identity/Logo';
import { SetupGuide } from '../../components/ui/SetupGuide';
import { api, peek } from '../../lib/api';
import { shortDate } from '../../lib/model';
import { Row } from './Row';

type VersionStatus = {
  current: string;
  enabled: boolean;
  checkedAt: string | null;
  failed?: boolean;
  latest?: string;
  url?: string;
};

export function About() {
  const { t } = useTranslation('settings');
  const { fx, currency } = usePreferences();
  // Update checks are the server's settings, which only the household's admin reads.
  const member = useIsMember();
  const version = useRead(
    () => (member ? Promise.resolve(null) : api<{ version?: VersionStatus }>('settings').then(s => s.version ?? null)),
    [member],
    () => (member ? null : (peek<{ version?: VersionStatus }>('settings')?.version ?? null)),
  ).data;
  return (
    <section className="card settings-card about">
      <div className="about-head">
        <LogoMark size={44} />
        <div>
          <h2>{t('about.name')}</h2>
          <p>{t('about.tagline')}</p>
        </div>
      </div>
      <Row title={t('about.data')} hint={t('about.dataHint')} />
      <Row
        title={t('about.rates')}
        hint={
          fx
            ? t(fx.stale ? 'about.ratesStale' : 'about.ratesHint', {
                provider: fx.provider,
                date: shortDate(fx.date),
                currency,
              })
            : t('about.ratesNone')
        }
      />
      {/* Keys for a keyboard: a touch screen without one doesn't show them. */}
      <Row
        className="keyboard-only"
        title={t('about.shortcuts')}
        hint={
          <Trans
            t={t}
            i18nKey="about.shortcutsHint"
            components={[0, 1, 2, 3, 4, 5, 6, 7].map(key => (
              <kbd key={key} />
            ))}
          />
        }
      />
      <Row
        title={t('about.advice')}
        hint={
          <>
            {t('about.adviceHint')}{' '}
            <a href={`${APP_REPOSITORY}/blob/main/docs/legal.md`} target="_blank" rel="noreferrer">
              {t('about.readNotice')}
            </a>
          </>
        }
      />
      <Row
        title={t('about.license')}
        hint={
          <Trans
            t={t}
            i18nKey="about.licenseHint"
            components={[
              <a key="license" href={`${APP_REPOSITORY}/blob/main/LICENSE`} target="_blank" rel="noreferrer" />,
              <a
                key="notices"
                href={`${APP_REPOSITORY}/blob/main/THIRD_PARTY_NOTICES.md`}
                target="_blank"
                rel="noreferrer"
              />,
            ]}
          />
        }
      />
      <Row
        title={t('about.versionTitle', { version: APP_VERSION })}
        hint={
          <span className="about-links">
            {version &&
              (version.latest ? (
                <span>
                  <strong>{t('about.newer', { version: version.latest })}</strong>{' '}
                  {version.url && (
                    <a href={version.url} target="_blank" rel="noreferrer">
                      {t('about.notes')}
                    </a>
                  )}
                </span>
              ) : (
                <span>
                  {version.enabled ? (
                    version.checkedAt &&
                    t(version.failed ? 'about.failed' : 'about.upToDate', {
                      date: shortDate(version.checkedAt),
                    })
                  ) : (
                    <>
                      {t('about.checkOff')} <SetupGuide section="settings" />
                    </>
                  )}
                </span>
              ))}
            <a href={`${APP_REPOSITORY}#readme`} target="_blank" rel="noreferrer">
              {t('about.docs')}
            </a>
            <a href={`${APP_REPOSITORY}/blob/main/CHANGELOG.md`} target="_blank" rel="noreferrer">
              {t('about.whatsNew')}
            </a>
            <a href={`${APP_REPOSITORY}`} target="_blank" rel="noreferrer">
              {t('about.source')}
            </a>
            <a href={`${APP_REPOSITORY}/issues`} target="_blank" rel="noreferrer">
              {t('about.report')}
            </a>
            <a href={`${APP_REPOSITORY}/blob/main/SECURITY.md`} target="_blank" rel="noreferrer">
              {t('about.securityLink')}
            </a>
          </span>
        }
      />
    </section>
  );
}
