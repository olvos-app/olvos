// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings → Alerts: which alerts are raised, and where notifications are sent.
import '../../i18n/text/settings';

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { useIsMember } from '../../app/auth';
import { Button } from '../../components/ui/primitives/button';
import { SectionHeading } from '../../components/ui/SectionHeading';
import { SelectField } from '../../components/ui/SelectField';
import { SetupGuide } from '../../components/ui/SetupGuide';
import { Switch } from '../../components/ui/ui';
import {
  type AlertKind,
  type AlertSettings,
  getAlertSettings,
  getNotificationSettings,
  type NotificationPreferences,
  type NotificationSettings,
  saveAlertSettings,
  saveNotificationSettings,
  testNotification,
} from '../../lib/api';
import { Row } from './Row';

// Channels named as themselves in every language; mail and webhooks are worded.
const CHANNEL_NAMES: Partial<Record<string, string>> = { ntfy: 'ntfy', signal: 'Signal' };

/** How many days ahead a bill reminder can come. */
const BILL_DAYS = [1, 2, 3, 5, 7, 10, 14, 21, 30];
export function AlertPreferences() {
  const { t } = useTranslation('settings');
  const [settings, setSettings] = useState<AlertSettings | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const member = useIsMember();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void getAlertSettings()
      .then(value => {
        if (live) setSettings(value);
      })
      .catch((failure: Error) => {
        if (live) setError(failure.message);
      });
    return () => {
      live = false;
    };
  }, [attempt]);
  const retry = () => {
    setError('');
    setAttempt(n => n + 1);
  };
  async function save(next: Partial<AlertSettings>) {
    setBusy(true);
    try {
      setSettings(await saveAlertSettings(next));
      setError('');
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const kinds: { kind: AlertKind; title: string; hint: string }[] = (
    ['budget', 'source', 'bill', 'price', 'contribution', 'news', 'signal'] as const
  ).map(kind => ({ kind, title: t(`alerts.kinds.${kind}.title`), hint: t(`alerts.kinds.${kind}.hint`) }));
  return (
    <section className="card settings-card">
      <SectionHeading>{t('alerts.title')}</SectionHeading>
      <p className="muted">{t('alerts.intro')}</p>
      {error && <p role="alert">{error}</p>}
      {!settings && !error && <p role="status">{t('alerts.loading')}</p>}
      {!settings && error && (
        <Button variant="secondary" onClick={retry}>
          {t('alerts.retry')}
        </Button>
      )}
      {settings && (
        <>
          {kinds.map(({ kind, title, hint }) => (
            <Row key={kind} title={title} hint={hint}>
              <Switch
                label={title}
                checked={settings.enabled[kind]}
                disabled={busy}
                onChange={on => void save({ enabled: { ...settings.enabled, [kind]: on } })}
              />
            </Row>
          ))}
          <Row title={t('alerts.billWindow')} hint={t('alerts.billWindowHint')}>
            <SelectField
              label={t('alerts.billWindow')}
              value={String(settings.billDays)}
              disabled={busy}
              onChange={value => void save({ billDays: Number(value) })}
              // A short list, no search to type into: the common windows, and the saved one if it isn't among them.
              options={[...new Set([...BILL_DAYS, settings.billDays])]
                .sort((a, b) => a - b)
                .map(days => ({ value: String(days), label: t('alerts.days', { count: days }) }))}
            />
          </Row>
          {/* Where alerts are sent (mail, ntfy, Signal, webhooks) is set up for the whole server, by the household's admin. */}
          {member ? (
            <div className="notification-settings">
              <h3>{t('notifications.title')}</h3>
              <p className="muted">{t('notifications.memberNote')}</p>
            </div>
          ) : (
            <NotificationPreferencesBlock kinds={kinds} />
          )}
        </>
      )}
    </section>
  );
}

function NotificationPreferencesBlock({ kinds }: { kinds: { kind: AlertKind; title: string }[] }) {
  const { t } = useTranslation('settings');
  const [settings, setSettings] = useState<NotificationSettings | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [quietStart, setQuietStart] = useState('22:00');
  const [quietEnd, setQuietEnd] = useState('07:00');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void getNotificationSettings()
      .then(value => {
        if (!live) return;
        setSettings(value);
        setQuietStart(value.quietStart || '22:00');
        setQuietEnd(value.quietEnd || '07:00');
      })
      .catch((failure: Error) => {
        if (live) setError(failure.message);
      });
    return () => {
      live = false;
    };
  }, [attempt]);
  const retry = () => {
    setError('');
    setAttempt(n => n + 1);
  };
  async function change(input: Partial<NotificationPreferences> | 'ntfy' | 'webhook' | 'smtp' | 'signal') {
    setBusy(true);
    setNotice('');
    try {
      const result = await (typeof input === 'string' ? testNotification(input) : saveNotificationSettings(input));
      setSettings(result);
      setError('');
      if (typeof input === 'string') {
        const channel = result.channels.find(channel => channel.id === input);
        if (!channel?.lastError) setNotice(t('notifications.sent'));
      }
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="notification-settings">
      <h3>{t('notifications.title')}</h3>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!settings && !error && <p role="status">{t('notifications.loading')}</p>}
      {!settings && error && (
        <Button variant="secondary" onClick={retry}>
          {t('alerts.retry')}
        </Button>
      )}
      {settings?.channels.length === 0 && (
        <p className="muted">
          {t('notifications.none')} <SetupGuide section="alert-delivery-optional" />
        </p>
      )}
      {settings && settings.channels.length > 0 && (
        <>
          <Row title={t('notifications.send')} hint={t('notifications.sendHint')}>
            <Switch
              label={t('notifications.send')}
              checked={settings.enabled}
              disabled={busy}
              onChange={enabled => void change({ enabled })}
            />
          </Row>
          <Row title={t('notifications.amounts')} hint={t('notifications.amountsHint')}>
            <Switch
              label={t('notifications.amounts')}
              checked={settings.includeAmounts}
              disabled={busy}
              onChange={includeAmounts => void change({ includeAmounts })}
            />
          </Row>
          <Row title={t('notifications.quiet')} hint={t('notifications.quietHint', { zone: settings.timeZone })}>
            <Switch
              label={t('notifications.quiet')}
              checked={Boolean(settings.quietStart)}
              disabled={busy}
              onChange={enabled =>
                void change({ quietStart: enabled ? quietStart : '', quietEnd: enabled ? quietEnd : '' })
              }
            />
          </Row>
          {settings.quietStart && (
            <div className="notification-quiet">
              <label>
                {t('notifications.from')}
                <input
                  aria-label={t('notifications.quietStart')}
                  type="time"
                  value={quietStart}
                  disabled={busy}
                  onChange={event => setQuietStart(event.target.value)}
                />
              </label>
              <label>
                {t('notifications.until')}
                <input
                  aria-label={t('notifications.quietEnd')}
                  type="time"
                  value={quietEnd}
                  disabled={busy}
                  onChange={event => setQuietEnd(event.target.value)}
                />
              </label>
              <Button variant="secondary" disabled={busy} onClick={() => void change({ quietStart, quietEnd })}>
                {t('notifications.saveQuiet')}
              </Button>
            </div>
          )}
          {kinds.map(({ kind, title }) => (
            <Row key={kind} title={title}>
              <SelectField
                label={t('notifications.kindLabel', { title })}
                value={settings.kinds[kind] === undefined ? 'default' : String(settings.kinds[kind])}
                disabled={busy}
                options={[
                  { value: 'default', label: t('notifications.follow') },
                  { value: 'true', label: t('notifications.on') },
                  { value: 'false', label: t('notifications.off') },
                ]}
                onChange={value => {
                  const next = { ...settings.kinds };
                  if (value === 'default') delete next[kind];
                  else next[kind] = value === 'true';
                  void change({ kinds: next });
                }}
              />
            </Row>
          ))}
          {settings.channels.map(channel => (
            <Row
              key={channel.id}
              title={`${CHANNEL_NAMES[channel.id] ?? t(`notifications.${channel.id === 'smtp' ? 'email' : 'webhook'}`)}, ${channel.host}`}
              hint={
                <>
                  <span>
                    {t('notifications.lastDelivery', {
                      when: channel.lastDelivery
                        ? new Date(channel.lastDelivery).toLocaleString(appLocale())
                        : t('notifications.notSent'),
                    })}
                  </span>
                  {channel.lastError && (
                    <span className="notification-error" role="alert">
                      {t('notifications.checkServer', { error: channel.lastError })}
                    </span>
                  )}
                </>
              }
            >
              <Button
                variant="secondary"

                aria-label={t('notifications.testLabel', { channel: channel.id })}
                disabled={busy || !settings.enabled}
                onClick={() => void change(channel.id)}
              >
                {t('notifications.test')}
              </Button>
            </Row>
          ))}
        </>
      )}
    </div>
  );
}
