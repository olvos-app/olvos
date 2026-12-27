// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Opt-in notification delivery; destinations and credentials stay in runtime configuration only.
import { createHmac } from 'node:crypto';

import nodemailer from 'nodemailer';

import { ALERT_DEFAULTS } from '../../shared/app/alerts.mjs';
import { alertText } from '../../shared/app/alerttext.mjs';
import { PREFERENCES_KEY } from '../../shared/app/preferences.mjs';
import { dateValid } from '../../shared/core/domain.mjs';
import { localDate } from '../../shared/core/period.mjs';
import { fail } from '../lib/errors.mjs';
import { isObject, isRecords, kept, orNone, putQuietly } from '../lib/kept.mjs';
import { hasWording, wording } from './wording.mjs';

export const NOTIFICATIONS_KEY = kept(
  'notifications-v1',
  'notifications',
  v => isObject(v) && orNone(v.attempts, isRecords) && orNone(v.status, isObject) && orNone(v.preferences, isObject),
);
const CHANNELS = ['ntfy', 'webhook', 'smtp', 'signal'];
const DEFAULTS = { enabled: false, includeAmounts: false, quietStart: '', quietEnd: '', kinds: {} };
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const timeValid = value => value === '' || (typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value));
const ERRORS = [
  'Notification timed out.',
  'Notification response exceeded 64 KB.',
  'Notification redirect refused.',
  'Notification service rejected the request.',
  'Notification could not be delivered.',
];

export function validateNotificationState(value) {
  if (!object(value) || Object.keys(value).some(key => !['preferences', 'attempts', 'status'].includes(key))) {
    throw fail('Invalid notification state.');
  }
  validateNotificationPreferences(value.preferences);
  if (
    !Array.isArray(value.attempts) ||
    value.attempts.length > 100000 ||
    value.attempts.some(
      attempt =>
        !object(attempt) ||
        Object.keys(attempt).some(
          key => !['id', 'channel', 'expiresOn', 'count', 'nextAt', 'delivered'].includes(key),
        ) ||
        typeof attempt.id !== 'string' ||
        !attempt.id ||
        attempt.id.length > 1000 ||
        !CHANNELS.includes(attempt.channel) ||
        !dateValid(attempt.expiresOn) ||
        !Number.isInteger(attempt.count) ||
        attempt.count < 1 ||
        attempt.count > 3 ||
        !Number.isFinite(attempt.nextAt) ||
        typeof attempt.delivered !== 'boolean',
    )
  ) {
    throw fail('Invalid notification attempts.');
  }
  if (
    !object(value.status) ||
    Object.entries(value.status).some(
      ([channel, status]) =>
        !CHANNELS.includes(channel) ||
        !object(status) ||
        Object.keys(status).some(key => !['lastDelivery', 'lastError'].includes(key)) ||
        (status.lastDelivery != null &&
          (typeof status.lastDelivery !== 'string' || !Number.isFinite(Date.parse(status.lastDelivery)))) ||
        (status.lastError != null && !ERRORS.includes(status.lastError)),
    )
  ) {
    throw fail('Invalid notification status.');
  }
}

export function validateNotificationPreferences(value) {
  if (
    !object(value) ||
    Object.keys(value).some(key => !Object.hasOwn(DEFAULTS, key)) ||
    typeof value.enabled !== 'boolean' ||
    typeof value.includeAmounts !== 'boolean' ||
    !timeValid(value.quietStart) ||
    !timeValid(value.quietEnd) ||
    Boolean(value.quietStart) !== Boolean(value.quietEnd) ||
    (value.quietStart && value.quietStart === value.quietEnd) ||
    !object(value.kinds) ||
    Object.entries(value.kinds).some(
      ([kind, enabled]) => !Object.hasOwn(ALERT_DEFAULTS, kind) || typeof enabled !== 'boolean',
    )
  ) {
    throw fail(
      'Choose notification switches and different quiet-hour start and end times (HH:MM), or leave both times empty.',
    );
  }
}

export function notificationQuiet(preferences, date) {
  if (!preferences.quietStart) return false;
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  return preferences.quietStart < preferences.quietEnd
    ? time >= preferences.quietStart && time < preferences.quietEnd
    : time >= preferences.quietStart || time < preferences.quietEnd;
}

export async function sendNotification(
  channel,
  payload,
  {
    fetchImpl = globalThis.fetch,
    now = Date.now(),
    createTransport = nodemailer.createTransport,
    timeout = 10_000,
  } = {},
) {
  const controller = new AbortController();
  let reader;
  let timer;
  let transport;
  let transportClosed = false;
  const closeTransport = () => {
    if (transport && !transportClosed) {
      transportClosed = true;
      transport.close();
    }
  };
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      closeTransport();
      void reader?.cancel().catch(() => {});
      reject(new Error('Notification timed out.'));
    }, timeout);
  });
  try {
    await Promise.race([
      deadline,
      (async () => {
        if (channel.host) {
          transport = createTransport({
            host: channel.host,
            port: channel.port,
            secure: channel.port === 465,
            requireTLS: channel.port !== 465,
            tls: { rejectUnauthorized: true },
            ...(channel.user ? { auth: { user: channel.user, pass: channel.password } } : {}),
            connectionTimeout: timeout,
            greetingTimeout: timeout,
            socketTimeout: timeout,
            disableFileAccess: true,
            disableUrlAccess: true,
          });
          const result = await transport.sendMail({
            from: channel.from,
            to: channel.to,
            subject: payload.title.replace(/[\r\n]+/g, ' '),
            text: payload.message + (payload.url ? `\n\n${payload.url}` : ''),
            disableFileAccess: true,
            disableUrlAccess: true,
          });
          if (!result?.accepted?.length || result.rejected?.length) {
            throw new Error('Notification service rejected the request.');
          }
          return;
        }
        const webhook = channel.secret !== undefined;
        // A Signal bridge (signal-cli-rest-api): one plain text message to the numbers allowed to ask.
        const signal = Array.isArray(channel.recipients);
        const body = signal
          ? JSON.stringify({
              message: [payload.title, payload.message, payload.url].filter(Boolean).join('\n\n'),
              number: channel.number,
              recipients: channel.recipients,
              text_mode: 'normal',
            })
          : webhook
            ? JSON.stringify(payload)
            : payload.message;
        const headers = { 'Content-Type': webhook || signal ? 'application/json' : 'text/plain; charset=utf-8' };
        if (webhook) {
          const timestamp = Math.floor(now / 1000);
          const signature = createHmac('sha256', channel.secret).update(`${timestamp}.${body}`).digest('hex');
          headers['Olvos-Signature'] = `t=${timestamp},v1=${signature}`;
        } else if (!signal) {
          headers.Title = `=?UTF-8?B?${Buffer.from(payload.title).toString('base64')}?=`;
          if (channel.token) headers.Authorization = `Bearer ${channel.token}`;
          if (payload.url) headers.Click = payload.url;
        }
        const response = await fetchImpl(signal ? `${channel.url}/v2/send` : channel.url, {
          method: 'POST',
          headers,
          body,
          redirect: 'error',
          signal: controller.signal,
        });
        if (controller.signal.aborted) {
          void response.body?.cancel().catch(() => {});
          throw new Error('Notification timed out.');
        }
        reader = response.body?.getReader();
        let size = 0;
        if (reader) {
          for (;;) {
            const part = await reader.read();
            if (part.done) break;
            size += part.value.byteLength;
            if (size > 65_536) {
              controller.abort();
              void reader.cancel().catch(() => {});
              throw new Error('Notification response exceeded 64 KB.');
            }
          }
        }
        if (response.status >= 300 && response.status < 400) throw new Error('Notification redirect refused.');
        if (!response.ok) throw new Error('Notification service rejected the request.');
      })(),
    ]);
  } catch (error) {
    // eslint-disable-next-line preserve-caught-error -- the cause can hold the webhook address; only known wording leaves.
    throw new Error(ERRORS.includes(error?.message) ? error.message : 'Notification could not be delivered.');
  } finally {
    clearTimeout(timer);
    closeTransport();
    reader?.releaseLock();
  }
}

export function createNotifications(
  store,
  {
    alerts,
    channels = {},
    appUrl = null,
    fetchImpl = globalThis.fetch,
    createTransport = nodemailer.createTransport,
    now = () => Date.now(),
    log = () => {},
  } = {},
) {
  let running = false;
  let lastEvaluation = null;
  let deferred = false;
  const testing = new Set();
  const testsAt = new Map();
  const state = () => {
    const saved = store.cache.get(NOTIFICATIONS_KEY);
    return {
      preferences: { ...DEFAULTS, ...saved?.preferences },
      attempts: saved?.attempts ?? [],
      status: saved?.status ?? {},
    };
  };
  // What was sent is noted while sending: a note that can't be kept never stops it.
  const put = value => putQuietly(store, NOTIFICATIONS_KEY, value);
  // Notifications are worded in the language the person chose in the app (kept with their synced preferences).
  const said = () => wording(store.cache.get(PREFERENCES_KEY)?.values?.['olvos-language'] ?? 'en', 'alerts');
  function settings() {
    const saved = state();
    return {
      ...saved.preferences,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      channels: Object.entries(channels).map(([id, channel]) => ({
        id,
        host: channel.host || new URL(channel.url).host,
        lastDelivery: saved.status[id]?.lastDelivery ?? null,
        lastError: saved.status[id]?.lastError ?? null,
      })),
    };
  }
  function record(channel, error, generation) {
    if (store.generation() !== generation) return;
    const saved = state();
    saved.status[channel] = {
      ...saved.status[channel],
      ...(error ? { lastError: error.message } : { lastDelivery: new Date(now()).toISOString(), lastError: null }),
    };
    put(saved);
    if (error) {
      store.activity.record('notification_failed', { channel });
      log('notification_failed', { channel });
    }
  }
  async function deliver(id, payload, generation) {
    try {
      await sendNotification(channels[id], payload, { fetchImpl, createTransport, now: now() });
      record(id, null, generation);
      return true;
    } catch (error) {
      record(id, error, generation);
      return false;
    }
  }
  async function tick({ force = false } = {}) {
    if (running || !Object.keys(channels).length) return;
    // What was sent already can't be read: sending could repeat it on every look.
    if (store.cache.unreadable?.(NOTIFICATIONS_KEY)) return;
    const saved = state();
    if (!saved.preferences.enabled) return;
    if (notificationQuiet(saved.preferences, new Date(now()))) {
      deferred = true;
      return;
    }
    const dueRetry = saved.attempts.some(attempt => !attempt.delivered && attempt.count < 3 && attempt.nextAt <= now());
    if (!force && !deferred && lastEvaluation !== null && now() - lastEvaluation < 3_600_000 && !dueRetry) return;
    deferred = false;
    running = true;
    lastEvaluation = now();
    const generation = store.generation();
    try {
      const today = localDate(new Date(now()));
      saved.attempts = saved.attempts.filter(attempt => attempt.expiresOn >= today);
      put(saved);
      const current = alerts.list({ enabled: saved.preferences.kinds });
      for (const alert of current.items) {
        for (const id of Object.keys(channels)) {
          const latest = state();
          if (store.generation() !== generation) return;
          if (
            !latest.preferences.enabled ||
            notificationQuiet(latest.preferences, new Date(now())) ||
            !(latest.preferences.kinds[alert.kind] ?? current.settings.enabled[alert.kind])
          ) {
            continue;
          }
          if (!alerts.list({ enabled: latest.preferences.kinds }).items.some(item => item.id === alert.id)) continue;
          let attempt = latest.attempts.find(item => item.id === alert.id && item.channel === id);
          if (attempt && (attempt.delivered || attempt.count >= 3 || attempt.nextAt > now())) continue;
          if (!attempt) {
            attempt = {
              id: alert.id,
              channel: id,
              expiresOn: alert.expiresOn,
              count: 0,
              nextAt: now(),
              delivered: false,
            };
            latest.attempts.push(attempt);
          }
          attempt.count++;
          attempt.nextAt = now() + (attempt.count === 1 ? 5 : 15) * 60_000;
          put(latest);
          const detailed = latest.preferences.includeAmounts;
          const t = said();
          // Without the catalogues (a server installed without them), the alert's own English is sent.
          const words = alertText(hasWording() ? alert : { ...alert, key: undefined }, t);
          const payload = {
            title: (detailed ? words.title : t(`kinds.${alert.kind}`, {}, alert.title)).replace(/[\r\n]+/g, ' '),
            message: (detailed ? words.notification : t('open', {}, 'Open Olvos to review this alert.')).replace(
              /[\r\n]+/g,
              ' ',
            ),
            ...(appUrl ? { url: `${appUrl}${alert.action.route}` } : {}),
          };
          const success = await deliver(id, payload, generation);
          if (store.generation() !== generation) return;
          const updated = state();
          const stored = updated.attempts.find(item => item.id === alert.id && item.channel === id);
          if (stored && success) stored.delivered = true;
          put(updated);
        }
      }
    } finally {
      running = false;
    }
  }
  return {
    settings,
    tick,
    /**
     * A notice that must reach the person whatever their alert settings and quiet hours (someone asked to read their
     * summary): every configured channel, at once. Returns how many took it.
     */
    async announce({ title, message, route = null }) {
      const generation = store.generation();
      const payload = {
        title: String(title).replace(/[\r\n]+/g, ' '),
        message: String(message).replace(/[\r\n]+/g, ' '),
        ...(appUrl && route ? { url: `${appUrl}${route}` } : {}),
      };
      let sent = 0;
      for (const id of Object.keys(channels)) if (await deliver(id, payload, generation)) sent++;
      return sent;
    },
    save(input) {
      if (!object(input)) throw fail('Invalid notification settings.');
      const saved = state();
      const preferences = { ...saved.preferences, ...input };
      validateNotificationPreferences(preferences);
      store.cache.put(NOTIFICATIONS_KEY, { ...saved, preferences });
      lastEvaluation = null;
      return settings();
    },
    async test(input) {
      if (!object(input) || Object.keys(input).length !== 1 || !Object.hasOwn(channels, input.channel)) {
        throw fail('Choose a configured notification channel.');
      }
      if (!state().preferences.enabled) throw fail('Turn notifications on before sending a test.');
      const id = input.channel;
      if (testing.has(id) || now() - (testsAt.get(id) ?? -Infinity) < 10_000) {
        throw fail('Wait ten seconds before another test.', 429);
      }
      testing.add(id);
      testsAt.set(id, now());
      const generation = store.generation();
      store.activity.record('notification_test', { channel: id });
      try {
        const t = said();
        await deliver(
          id,
          {
            title: t('test.title', {}, 'Olvos test notification'),
            message: t('test.message', {}, 'Notifications are connected.'),
          },
          generation,
        );
        return settings();
      } finally {
        testing.delete(id);
      }
    },
  };
}
