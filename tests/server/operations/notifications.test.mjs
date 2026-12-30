// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Synthetic notification transport, privacy, scheduler integration and portable non-secret state.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { alertDeliveryUrl, loadConfig } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { createAlerts } from '../../../server/operations/alerts.mjs';
import {
  createNotifications,
  notificationQuiet,
  NOTIFICATIONS_KEY,
  sendNotification,
} from '../../../server/operations/notifications.mjs';
import { createBackups } from '../../../server/storage/backup.mjs';
import { fullExport } from '../../../server/storage/export.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { localClient } from '../../lib/http.mjs';

const channels = {
  ntfy: { url: 'https://ntfy.example/synthetic-topic', token: 'synthetic-ntfy-token' },
  webhook: { url: 'https://hook.example/synthetic-path', secret: 'synthetic-webhook-secret' },
};
const ok = async () => new Response('ok');
const notificationText = request =>
  request.body + (request.headers.Title ? Buffer.from(request.headers.Title.slice(10, -2), 'base64').toString() : '');

function fixture({ fetchImpl = ok, configured = channels, createTransport } = {}) {
  const cache = new Map();
  const activity = [];
  let clock = new Date(2026, 10, 5, 12).getTime();
  let generation = 0;
  const store = {
    cache: { get: key => structuredClone(cache.get(key)), put: (key, value) => cache.set(key, structuredClone(value)) },
    generation: () => generation,
    activity: { record: (kind, detail) => activity.push({ kind, ...detail }) },
  };
  const alerts = createAlerts(store, {
    today: () => localDate(new Date(clock)),
    inputs: () => ({
      budgets: {
        month: localDate(new Date(clock)).slice(0, 7),
        currency: 'EUR',
        items: [{ category: 'Synthetic merchant', state: 'over', spent: 987.65, limit: 800 }],
      },
      sources: [{ id: 'synthetic-source', label: 'Synthetic account', status: 'error' }],
    }),
  });
  const make = () =>
    createNotifications(store, {
      alerts,
      channels: configured,
      fetchImpl,
      createTransport,
      now: () => clock,
      appUrl: 'https://olvos.example',
    });
  const service = make();
  return {
    service,
    make,
    store,
    alerts,
    activity,
    advance: milliseconds => {
      clock += milliseconds;
    },
    time: (hour, minute = 0) => {
      clock = new Date(2026, 10, 5, hour, minute).getTime();
    },
    reset: () => {
      generation++;
      cache.clear();
    },
  };
}

test('webhooks sign exact UTF-8 JSON bytes and ntfy uses bearer and click without redirects', async () => {
  const payload = { title: 'Δοκιμή', message: 'Synthetic notification', url: 'https://olvos.example#/sources' };
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, ...options });
    return new Response('');
  };
  await sendNotification(channels.webhook, payload, { fetchImpl, now: 1_000_000 });
  const signed = calls[0];
  assert.equal(
    signed.headers['Olvos-Signature'],
    `t=1000,v1=${createHmac('sha256', channels.webhook.secret).update(`1000.${signed.body}`).digest('hex')}`,
  );
  assert.deepEqual(JSON.parse(signed.body), payload);
  assert.equal(signed.redirect, 'error');
  await sendNotification(channels.ntfy, payload, { fetchImpl });
  assert.equal(calls[1].headers.Authorization, `Bearer ${channels.ntfy.token}`);
  assert.equal(calls[1].headers.Click, payload.url);
  assert.equal(calls[1].headers.Title, `=?UTF-8?B?${Buffer.from(payload.title).toString('base64')}?=`);
  assert.equal(calls[1].body, payload.message);
  assert.equal(calls[1].redirect, 'error');
});

test('a Signal bridge gets one plain text message for the numbers allowed to ask, and nothing that signs or names it', async () => {
  const payload = { title: 'Δοκιμή', message: 'Synthetic notification', url: 'https://olvos.example#/sources' };
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, ...options });
    return new Response('{"timestamp":"1"}', { status: 201 });
  };
  const env = {
    OLVOS_SIGNAL_URL: 'http://127.0.0.1:8080/',
    OLVOS_SIGNAL_NUMBER: '+4915100000001',
    OLVOS_SIGNAL_ALLOW: '+4915100000002,+4915100000003',
  };
  const signal = loadConfig(env).notificationChannels.signal;
  assert.deepEqual(signal, {
    url: 'http://127.0.0.1:8080',
    number: '+4915100000001',
    recipients: ['+4915100000002', '+4915100000003'],
  });
  assert.equal(loadConfig({}).notificationChannels.signal, undefined);
  // Alerts can go to a phone that may not ask; the askers stay as they were.
  const split = loadConfig({ ...env, OLVOS_SIGNAL_ALERTS: '+4915100000004, +4915100000004' });
  assert.deepEqual(split.notificationChannels.signal.recipients, ['+4915100000004']);
  assert.deepEqual(split.signal.allow, ['+4915100000002', '+4915100000003']);
  assert.throws(() => loadConfig({ ...env, OLVOS_SIGNAL_ALERTS: 'someone' }), /OLVOS_SIGNAL_ALERTS/);
  assert.throws(() => loadConfig({ ...env, OLVOS_SIGNAL_ALERTS: '+4915100000001' }), /OLVOS_SIGNAL_ALERTS/);
  // On its own it would do nothing, so it is refused rather than ignored.
  assert.throws(() => loadConfig({ OLVOS_SIGNAL_ALERTS: '+4915100000004' }), /OLVOS_SIGNAL_ALERTS needs/);
  await sendNotification(signal, payload, { fetchImpl });
  assert.equal(calls[0].url, 'http://127.0.0.1:8080/v2/send');
  assert.equal(calls[0].redirect, 'error');
  assert.deepEqual(calls[0].headers, { 'Content-Type': 'application/json' });
  assert.deepEqual(JSON.parse(calls[0].body), {
    message: 'Δοκιμή\n\nSynthetic notification\n\nhttps://olvos.example#/sources',
    number: '+4915100000001',
    recipients: ['+4915100000002', '+4915100000003'],
    text_mode: 'normal',
  });
  // A bridge that refuses: only the known wording leaves, never its address.
  await assert.rejects(
    sendNotification(signal, payload, { fetchImpl: async () => new Response('', { status: 400 }) }),
    { message: 'Notification service rejected the request.' },
  );
  await assert.rejects(
    sendNotification(signal, payload, {
      fetchImpl: async () => {
        throw new TypeError('fetch failed: connect ECONNREFUSED 127.0.0.1:8080');
      },
    }),
    { message: 'Notification could not be delivered.' },
  );
});

test('delivery requires both opt-ins, hides amounts and names, and persists once per id/channel', async () => {
  const calls = [];
  const state = fixture({
    fetchImpl: async (_url, options) => {
      calls.push(options);
      return new Response('');
    },
  });
  await state.service.tick();
  assert.equal(calls.length, 0);
  state.service.save({ enabled: true });
  await state.service.tick();
  assert.equal(calls.length, 4);
  const bodies = calls.map(notificationText).join(' ');
  for (const privateValue of ['987', '800', 'Synthetic merchant', 'Synthetic account', 'synthetic-source']) {
    assert.ok(!bodies.includes(privateValue));
  }
  assert.ok(bodies.includes('A budget is over its limit'));
  await state.service.tick({ force: true });
  await state.make().tick({ force: true });
  assert.equal(calls.length, 4);
  state.advance(31 * 86_400_000);
  await state.service.tick();
  assert.equal(calls.length, 8, 'a new period gets new identities');
  const absent = fixture({
    configured: {},
    fetchImpl: () => {
      throw Error('No network allowed');
    },
  });
  absent.service.save({ enabled: true });
  await absent.service.tick();
  assert.deepEqual(absent.service.settings().channels, []);
});

test('amounts and names require the independent server preference; per-kind delivery can follow or override in-app', async () => {
  const calls = [];
  const state = fixture({
    fetchImpl: async (_url, options) => {
      calls.push(notificationText(options));
      return new Response('');
    },
  });
  state.alerts.save({ enabled: { budget: false } });
  state.service.save({ enabled: true, includeAmounts: true, kinds: { source: false, budget: true } });
  await state.service.tick();
  assert.equal(calls.length, 2);
  assert.ok(
    calls.every(
      body => body.includes('Synthetic merchant') && body.includes('987.65 EUR') && body.includes('800.00 EUR'),
    ),
  );
  assert.ok(calls.every(body => !body.includes('Synthetic account')));
});

test('notifications are worded in the language the person chose in the app', async () => {
  const calls = [];
  const state = fixture({
    fetchImpl: async (_url, options) => {
      calls.push(notificationText(options));
      return new Response('');
    },
  });
  state.store.cache.put('preferences-v1', { values: { 'olvos-language': 'de' } });
  state.service.save({ enabled: true, kinds: { source: false } });
  await state.service.tick();
  assert.ok(
    calls.length > 0 &&
      calls.every(body => body.includes('Ein Budget ist über seiner Grenze') && body.includes('Öffne Olvos')),
  );
  calls.length = 0;
  const detailed = fixture({
    fetchImpl: async (_url, options) => {
      calls.push(notificationText(options));
      return new Response('');
    },
  });
  detailed.store.cache.put('preferences-v1', { values: { 'olvos-language': 'de' } });
  detailed.service.save({ enabled: true, includeAmounts: true, kinds: { source: false } });
  await detailed.service.tick();
  assert.equal(calls.length, 2, 'both channels');
  assert.ok(
    calls.every(
      body => body.includes('Synthetic merchant ist über dem Budget') && body.includes('Ausgaben: 987.65 EUR'),
    ),
  );
});

test('dismissed and snoozed ids are not sent; an undelivered snooze becomes eligible tomorrow', async () => {
  let sent = 0;
  const state = fixture({
    fetchImpl: async () => {
      sent++;
      return new Response('');
    },
  });
  for (const alert of state.alerts.list().items) {
    state.alerts.respond({
      id: alert.id,
      mode: alert.kind === 'budget' ? 'dismiss' : 'snooze',
      ...(alert.kind === 'source' ? { days: 1 } : {}),
    });
  }
  state.service.save({ enabled: true });
  await state.service.tick();
  assert.equal(sent, 0);
  state.advance(86_400_000);
  await state.service.tick();
  assert.equal(sent, 2);
  await state.service.tick({ force: true });
  assert.equal(sent, 2);
});

test('quiet hours defer until the first tick after their end, including overnight and sub-hour boundaries', async () => {
  let sent = 0;
  const state = fixture({
    fetchImpl: async () => {
      sent++;
      return new Response('');
    },
  });
  state.service.save({ enabled: true, quietStart: '22:00', quietEnd: '07:00' });
  state.time(23);
  await state.service.tick();
  state.time(6, 59);
  await state.service.tick();
  assert.equal(sent, 0);
  state.time(7);
  await state.service.tick();
  assert.equal(sent, 4);
  const short = fixture();
  short.alerts.save({ enabled: { source: false, budget: false } });
  short.service.save({ enabled: true, quietStart: '12:05', quietEnd: '12:10' });
  await short.service.tick();
  short.time(12, 6);
  await short.service.tick();
  short.alerts.save({ enabled: { source: true, budget: true } });
  short.time(12, 10);
  await short.service.tick();
  const attempts = short.store.cache.get(NOTIFICATIONS_KEY).attempts;
  assert.equal(attempts.length, 4);
  assert.ok(attempts.every(attempt => attempt.delivered));
  assert.equal(notificationQuiet({ quietStart: '08:00', quietEnd: '09:00' }, new Date(2026, 10, 5, 8, 30)), true);
});

test('failures retry after five and fifteen minutes across ticks, stop at three, and expose only safe errors', async () => {
  let sent = 0;
  const state = fixture({
    fetchImpl: async () => {
      sent++;
      throw Error('synthetic-topic synthetic-webhook-secret financial response');
    },
  });
  state.service.save({ enabled: true, kinds: { source: false } });
  await state.service.tick();
  assert.equal(sent, 2);
  await state.make().tick({ force: true });
  assert.equal(sent, 2);
  state.advance(5 * 60_000);
  await state.service.tick();
  assert.equal(sent, 4);
  state.advance(14 * 60_000);
  await state.service.tick({ force: true });
  assert.equal(sent, 4);
  state.advance(60_000);
  await state.service.tick();
  state.advance(3_600_000);
  await state.service.tick();
  assert.equal(sent, 6);
  assert.ok(
    state.service.settings().channels.every(channel => channel.lastError === 'Notification could not be delivered.'),
  );
  assert.equal(state.activity.length, 6);
  assert.ok(state.activity.every(event => Object.keys(event).sort().join() === 'channel,kind'));
});

test('transport enforces total timeout, streaming cap, redirect refusal, and never returns response content', async () => {
  const payload = { title: 'Test', message: 'Test' };
  let signal;
  await assert.rejects(
    sendNotification(
      channels.ntfy,
      { title: 'Test', message: 'Test' },
      {
        timeout: 10,
        fetchImpl: async (_url, options) => {
          signal = options.signal;
          return new Promise(() => {});
        },
      },
    ),
    /timed out/,
  );
  assert.equal(signal.aborted, true);
  await assert.rejects(
    sendNotification(channels.ntfy, payload, {
      timeout: 10,
      fetchImpl: async () =>
        new Response(
          new ReadableStream({
            pull() {
              return new Promise(() => {});
            },
          }),
        ),
    }),
    /timed out/,
  );
  await assert.rejects(
    sendNotification(channels.ntfy, payload, { fetchImpl: async () => new Response(new Uint8Array(65_537)) }),
    /64 KB/,
  );
  await sendNotification(channels.ntfy, payload, { fetchImpl: async () => new Response(new Uint8Array(65_536)) });
  await assert.rejects(
    sendNotification(channels.ntfy, payload, {
      fetchImpl: async () => new Response('secret response', { status: 302 }),
    }),
    /redirect refused/,
  );
  await assert.rejects(
    sendNotification(channels.ntfy, payload, {
      fetchImpl: async () => new Response('secret response', { status: 503 }),
    }),
    /service rejected/,
  );
});

test('successful channels stay delivered while only failures retry, and dismissed retries stop', async () => {
  const sent = { ntfy: 0, webhook: 0 };
  const state = fixture({
    fetchImpl: async url => {
      const channel = url === channels.ntfy.url ? 'ntfy' : 'webhook';
      sent[channel]++;
      return new Response('', { status: channel === 'webhook' && sent.webhook === 1 ? 503 : 200 });
    },
  });
  state.service.save({ enabled: true, kinds: { source: false } });
  await Promise.all([state.service.tick(), state.service.tick({ force: true })]);
  assert.deepEqual(sent, { ntfy: 1, webhook: 1 });
  state.advance(5 * 60_000);
  await state.make().tick();
  assert.deepEqual(sent, { ntfy: 1, webhook: 2 });
  assert.equal(state.service.settings().channels[1].lastError, null);
  assert.ok(state.service.settings().channels.every(channel => channel.lastDelivery));
  await state.make().tick({ force: true });
  assert.deepEqual(sent, { ntfy: 1, webhook: 2 });

  let failures = 0;
  const dismissed = fixture({
    fetchImpl: async () => {
      failures++;
      return new Response('', { status: 503 });
    },
  });
  dismissed.service.save({ enabled: true, kinds: { source: false } });
  await dismissed.service.tick();
  const alert = dismissed.alerts.list().items.find(item => item.kind === 'budget');
  dismissed.alerts.respond({ id: alert.id, mode: 'dismiss' });
  dismissed.advance(5 * 60_000);
  await dismissed.service.tick();
  assert.equal(failures, 2);
});

test('test sends are opt-in and limited to one per ten seconds per channel, with content-free activity', async () => {
  const state = fixture();
  await assert.rejects(state.service.test({ channel: 'ntfy' }), /Turn notifications on/);
  state.service.save({ enabled: true, quietStart: '00:00', quietEnd: '23:59' });
  await state.service.test({ channel: 'ntfy' });
  assert.ok(state.service.settings().channels[0].lastDelivery);
  await assert.rejects(state.service.test({ channel: 'ntfy' }), error => error.status === 429);
  await state.service.test({ channel: 'webhook' });
  state.advance(10_000);
  await state.service.test({ channel: 'ntfy' });
  assert.equal(state.activity.filter(entry => entry.kind === 'notification_test').length, 3);
  await assert.rejects(state.service.test({ channel: 'other' }), /configured/);
  for (const input of [
    null,
    [],
    { secret: 'forbidden' },
    { enabled: 'true' },
    { quietStart: '25:00', quietEnd: '07:00' },
    { quietStart: '22:00', quietEnd: '' },
    { quietStart: '12:00', quietEnd: '12:00' },
    { kinds: { bogus: true } },
  ]) {
    assert.throws(() => state.service.save(input));
  }
});

test('delivery URLs require HTTPS or literal LAN/loopback HTTP and never permit embedded credentials', () => {
  for (const url of [
    'https://ntfy.example/topic',
    'http://localhost/topic',
    'http://127.2.3.4/topic',
    'http://10.0.0.1/topic',
    'http://172.16.1.2/topic',
    'http://192.168.0.2/topic',
    'http://[::1]/topic',
    'http://[fd00::1]/topic',
    'http://[fe80::1]/topic',
  ]) {
    assert.equal(alertDeliveryUrl(url, 'CHANNEL'), new URL(url).href);
  }
  for (const url of [
    'not-a-url',
    'ftp://localhost/topic',
    'http://ntfy.sh/topic',
    'http://8.8.8.8/topic',
    'http://172.32.0.1/topic',
    'https://user:secret@ntfy.example/topic',
    'https://ntfy.example/topic#secret',
    'http://localhost.evil/topic',
    'http://[2001:db8::1]/topic',
  ]) {
    assert.throws(() => alertDeliveryUrl(url, 'CHANNEL'), /CHANNEL must/);
  }
  assert.throws(() => loadConfig({ OLVOS_ALERT_WEBHOOK: channels.webhook.url }), /16 characters/);
  assert.throws(() => loadConfig({ OLVOS_NTFY_TOKEN: channels.ntfy.token }), /needs OLVOS_NTFY_URL/);
  assert.throws(
    () => loadConfig({ OLVOS_NTFY_URL: channels.ntfy.url, OLVOS_NTFY_TOKEN: 'bad\nheader' }),
    /single line/,
  );
});

const smtp = {
  host: 'mail.example',
  port: 587,
  from: 'olvos@example.test',
  to: 'me@example.test',
  user: 'synthetic-user',
  password: 'synthetic-pass',
};

test('smtp configuration needs host, from and to, a plain mailbox each, a sane port and paired credentials', () => {
  const base = { OLVOS_SMTP_HOST: smtp.host, OLVOS_SMTP_FROM: smtp.from, OLVOS_SMTP_TO: smtp.to };
  const loaded = loadConfig(base).notificationChannels.smtp;
  assert.deepEqual(loaded, { host: smtp.host, port: 587, from: smtp.from, to: smtp.to, user: '', password: '' });
  assert.equal(loadConfig({ ...base, OLVOS_SMTP_PORT: '465' }).notificationChannels.smtp.port, 465);
  assert.equal(loadConfig({ ...base, OLVOS_SMTP_HOST: '192.168.1.20' }).notificationChannels.smtp.host, '192.168.1.20');
  assert.equal(loadConfig({}).notificationChannels.smtp, undefined);
  assert.throws(
    () => loadConfig({ OLVOS_SMTP_HOST: smtp.host }),
    /needs OLVOS_SMTP_HOST, OLVOS_SMTP_FROM and OLVOS_SMTP_TO/,
  );
  assert.throws(() => loadConfig({ ...base, OLVOS_SMTP_HOST: 'mail.example/path' }), /hostname or IP/);
  assert.throws(() => loadConfig({ ...base, OLVOS_SMTP_PORT: '70000' }), /1 to 65535/);
  assert.throws(() => loadConfig({ ...base, OLVOS_SMTP_PORT: 'abc' }), /1 to 65535/);
  assert.throws(() => loadConfig({ ...base, OLVOS_SMTP_TO: 'Me <me@example.test>' }), /one plain email address/);
  assert.throws(
    () => loadConfig({ ...base, OLVOS_SMTP_TO: 'a@example.test, b@example.test' }),
    /one plain email address/,
  );
  assert.throws(() => loadConfig({ ...base, OLVOS_SMTP_USER: smtp.user }), /both USER and PASSWORD/);
  assert.throws(() => loadConfig({ ...base, OLVOS_SMTP_PASSWORD: smtp.password }), /both USER and PASSWORD/);
  assert.throws(
    () => loadConfig({ ...base, OLVOS_SMTP_USER: 'bad\nuser', OLVOS_SMTP_PASSWORD: smtp.password }),
    /both USER and PASSWORD/,
  );
});

test('smtp password can come from a mounted file and never reaches settings, export or activity', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'olvos-smtp-'));
  try {
    const file = join(directory, 'password');
    await writeFile(file, `${smtp.password}\n`);
    const config = loadConfig({
      OLVOS_SMTP_HOST: smtp.host,
      OLVOS_SMTP_FROM: smtp.from,
      OLVOS_SMTP_TO: smtp.to,
      OLVOS_SMTP_USER: smtp.user,
      OLVOS_SMTP_PASSWORD_FILE: file,
    });
    assert.equal(config.notificationChannels.smtp.password, smtp.password);
    const state = fixture({ configured: { smtp: config.notificationChannels.smtp } });
    const listed = state.service.settings().channels;
    assert.deepEqual(listed, [{ id: 'smtp', host: smtp.host, lastDelivery: null, lastError: null }]);
    assert.ok(!JSON.stringify(state.service.settings()).includes(smtp.password));
    assert.ok(!JSON.stringify(state.service.settings()).includes(smtp.to));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('smtp sends one plain-text message per alert over TLS, closes the transport, and surfaces only safe errors', async () => {
  const payload = {
    title: 'Budget\r\nalert',
    message: 'Synthetic notification',
    url: 'https://olvos.example#/cash-flow',
  };
  const made = [];
  const createTransport = options => {
    const transport = { options, closed: 0, sent: [], close: () => transport.closed++ };
    transport.sendMail = async mail => {
      transport.sent.push(mail);
      return transport.options.reject ? { accepted: [], rejected: [smtp.to] } : { accepted: [smtp.to], rejected: [] };
    };
    made.push(transport);
    return transport;
  };
  await sendNotification(smtp, payload, { createTransport });
  const [first] = made;
  assert.equal(first.options.host, smtp.host);
  assert.equal(first.options.port, 587);
  assert.equal(first.options.secure, false);
  assert.equal(first.options.requireTLS, true);
  assert.deepEqual(first.options.tls, { rejectUnauthorized: true });
  assert.deepEqual(first.options.auth, { user: smtp.user, pass: smtp.password });
  assert.equal(first.options.disableFileAccess, true);
  assert.equal(first.options.disableUrlAccess, true);
  assert.equal(first.sent.length, 1);
  assert.equal(first.sent[0].from, smtp.from);
  assert.equal(first.sent[0].to, smtp.to);
  assert.equal(first.sent[0].subject, 'Budget alert');
  assert.equal(first.sent[0].text, `${payload.message}\n\n${payload.url}`);
  assert.equal(first.sent[0].html, undefined);
  assert.equal(first.closed, 1);
  // Implicit TLS on 465, and no auth block without credentials.
  await sendNotification({ ...smtp, port: 465, user: '', password: '' }, payload, { createTransport });
  assert.equal(made[1].options.secure, true);
  assert.equal(made[1].options.requireTLS, false);
  assert.equal(made[1].options.auth, undefined);
  // A rejected recipient is a safe, generic error; the transport still closes.
  await assert.rejects(
    sendNotification(smtp, payload, { createTransport: options => createTransport({ ...options, reject: true }) }),
    /service rejected/,
  );
  assert.equal(made[2].closed, 1);
  // Provider errors never pass through; a hang hits the shared deadline and closes the transport.
  await assert.rejects(
    sendNotification(smtp, payload, {
      createTransport: () => ({
        close() {},
        sendMail: async () => {
          throw new Error('535 Authentication failed for synthetic-user');
        },
      }),
    }),
    /could not be delivered/,
  );
  let hung;
  await assert.rejects(
    sendNotification(smtp, payload, {
      timeout: 10,
      createTransport: () => {
        hung = { closed: 0, close: () => hung.closed++, sendMail: () => new Promise(() => {}) };
        return hung;
      },
    }),
    /timed out/,
  );
  assert.equal(hung.closed, 1);
});

test('smtp joins the other channels for delivery, test sends, retry state and status', async () => {
  const sent = [];
  const createTransport = () => ({
    close() {},
    sendMail: async mail => {
      sent.push(mail);
      return { accepted: [mail.to], rejected: [] };
    },
  });
  const { service, activity, store } = fixture({ configured: { ...channels, smtp }, createTransport });
  service.save({ enabled: true });
  await service.test({ channel: 'smtp' });
  assert.equal(sent.length, 1);
  assert.ok(!sent[0].text.includes('987'));
  assert.deepEqual(activity.at(-1), { kind: 'notification_test', channel: 'smtp' });
  await service.tick();
  assert.equal(sent.length, 3);
  assert.ok(!sent.slice(1).some(mail => /Synthetic merchant|987/.test(mail.text)));
  await service.tick();
  assert.equal(sent.length, 3, 'the same alert is not emailed twice');
  const status = service.settings().channels.find(channel => channel.id === 'smtp');
  assert.ok(status.lastDelivery);
  assert.equal(status.lastError, null);
  assert.ok(!JSON.stringify(store.cache.get(NOTIFICATIONS_KEY)).includes(smtp.to));
});

test('API, complete export, database and encrypted restore contain no channel URLs or secrets; prices off still delivers after sync', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'olvos-notifications-'));
  const restoreDirectory = await mkdtemp(join(tmpdir(), 'olvos-notifications-restore-'));
  const store = createStore(directory);
  const target = createStore(restoreDirectory);
  try {
    const tokenFile = join(directory, 'synthetic-token');
    const secretFile = join(directory, 'synthetic-secret');
    await writeFile(tokenFile, channels.ntfy.token);
    await writeFile(secretFile, channels.webhook.secret);
    const config = loadConfig({
      OLVOS_PRICES: 'off',
      OLVOS_NTFY_URL: channels.ntfy.url,
      OLVOS_NTFY_TOKEN_FILE: tokenFile,
      OLVOS_ALERT_WEBHOOK: channels.webhook.url,
      OLVOS_ALERT_WEBHOOK_SECRET_FILE: secretFile,
    });
    assert.deepEqual(config.notificationChannels, channels);
    store.cache.put('budgets', { currency: 'EUR', limits: { Housing: '1' } });
    store.save({
      version: 1,
      demo: false,
      accounts: [
        {
          id: 'cash',
          name: 'Synthetic account',
          institution: 'Example',
          currency: 'EUR',
          kind: 'Cash',
          amount: '1000',
          asOf: localDate(),
          fxDate: localDate(),
          fx: '1',
        },
      ],
      transactions: [
        {
          id: 'rent',
          accountId: 'cash',
          date: localDate(),
          amount: '10',
          kind: 'Expense',
          category: 'Housing',
          description: 'Synthetic merchant',
        },
      ],
    });
    let sent = 0;
    const sources = {
      list: () => ({ connections: [] }),
      reprice: async () => [],
      sync: async () => ({ status: 'synced' }),
    };
    const handler = createHandler(store, null, sources, { latest: async () => null }, config, {
      notifications: {
        fetchImpl: async () => {
          sent++;
          return new Response('');
        },
      },
    });
    const call = localClient(handler);
    assert.equal((await call('notifications/settings')).json.enabled, false);
    assert.equal((await call('notifications/settings', { enabled: true })).status, 200);
    assert.equal((await call('sources/sync', { connectionId: 'synthetic' })).status, 200);
    assert.equal(sent, 2);
    await handler.scheduler.tick();
    assert.equal(sent, 2);
    assert.equal((await call('notifications/test', { channel: 'ntfy' })).status, 200);
    assert.equal((await call('notifications/test', { channel: 'ntfy' })).status, 429);
    assert.equal((await call('notifications/settings', { channels })).status, 400);
    const settings = (await call('notifications/settings')).json;
    assert.equal(settings.channels[0].host, 'ntfy.example');
    const portable = JSON.stringify([settings, fullExport(store), store.backup.snapshot(true)]);
    for (const secret of ['synthetic-topic', 'synthetic-path', channels.ntfy.token, channels.webhook.secret]) {
      assert.ok(!portable.includes(secret));
    }
    const password = 'synthetic-notification-backup-password';
    const backup = await createBackups(store).export({ password });
    const restore = createBackups(target);
    const review = await restore.inspect({ backup, password });
    await restore.restore({ backup, password, ...review });
    assert.deepEqual(target.cache.get(NOTIFICATIONS_KEY), store.cache.get(NOTIFICATIONS_KEY));
    const restored = createNotifications(target, {
      channels,
      alerts: { list: () => ({ items: [], settings: { enabled: {} } }) },
      fetchImpl: () => {
        throw Error('Must not send');
      },
    });
    await restored.tick();
    store.cache.put(NOTIFICATIONS_KEY, { ...store.cache.get(NOTIFICATIONS_KEY), secret: 'forbidden' });
    const unreadable = await restore.inspect({ backup: await createBackups(store).export({ password }), password });
    assert.deepEqual(
      unreadable.summary.unread,
      [{ kind: 'notifications', member: false }],
      'one that breaks the rules is never restored, and stops nothing else',
    );
  } finally {
    store.close();
    target.close();
    await rm(directory, { recursive: true, force: true });
    await rm(restoreDirectory, { recursive: true, force: true });
  }
});

test('an erase during delivery cannot resurrect notification state', async () => {
  const state = fixture({
    fetchImpl: async () => {
      state.reset();
      return new Response('');
    },
  });
  state.service.save({ enabled: true });
  await state.service.tick();
  assert.equal(state.store.cache.get(NOTIFICATIONS_KEY), undefined);
});
