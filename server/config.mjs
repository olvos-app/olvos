// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Runtime configuration from environment variables (see docs/self-hosting.md).
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { resolve } from 'node:path';

import { onOwnNetwork } from './lib/nearby.mjs';
import { BACKUP_INTERVALS } from './storage/scheduledbackups.mjs';

const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]'];
const isLoopback = host => LOOPBACK.includes(host);

export function alertDeliveryUrl(value, name) {
  const invalid = () =>
    new Error(
      `${name} must use https (http is allowed on loopback or private LAN addresses), without credentials or fragment.`,
    );
  let url;
  try {
    url = new URL(value);
  } catch {
    throw invalid();
  }
  if (
    url.username ||
    url.password ||
    url.hash ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && onOwnNetwork(url.hostname)))
  ) {
    throw invalid();
  }
  return url.href;
}

export const signInConfigured = config => Boolean(config.password || config.oidc);

export function secureAuthUrl(value, name) {
  const url = new URL(value);
  if (
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback(url.hostname))) ||
    url.username ||
    url.password ||
    url.hash ||
    url.search
  ) {
    throw new Error(
      `${name} must use https (http is allowed only on loopback), without credentials, query or fragment.`,
    );
  }
  return url;
}

/** A secret from VAR or from the file named by VAR_FILE (Docker/Kubernetes secrets). */
function secret(env, name) {
  if (env[`${name}_FILE`]) {
    try {
      return readFileSync(env[`${name}_FILE`], 'utf8').trim();
    } catch {
      throw new Error(`${name}_FILE (${env[`${name}_FILE`]}) could not be read.`);
    }
  }
  return env[name] || '';
}

/** The public https address hosting platforms give an app, so OLVOS_URL is optional there. */
export function platformUrl(env) {
  if (env.RENDER_EXTERNAL_URL) return env.RENDER_EXTERNAL_URL;
  if (env.RAILWAY_PUBLIC_DOMAIN) return `https://${env.RAILWAY_PUBLIC_DOMAIN}`;
  if (env.FLY_APP_NAME) return `https://${env.FLY_APP_NAME}.fly.dev`;
  return '';
}

/** Single sign-on, or null when none of its settings are there. */
function oidcFrom(env) {
  const clientSecret = secret(env, 'OLVOS_OIDC_CLIENT_SECRET');
  const wanted =
    env.OLVOS_OIDC_ISSUER ||
    env.OLVOS_OIDC_CLIENT_ID ||
    clientSecret ||
    env.OLVOS_OIDC_ALLOWED ||
    env.OLVOS_OIDC_ONLY === 'true';
  if (!wanted) return null;
  if (!env.OLVOS_OIDC_ISSUER || !env.OLVOS_OIDC_CLIENT_ID || !clientSecret) {
    throw new Error('OIDC needs OLVOS_OIDC_ISSUER, OLVOS_OIDC_CLIENT_ID and OLVOS_OIDC_CLIENT_SECRET.');
  }
  const allowed = String(env.OLVOS_OIDC_ALLOWED || '')
    .split(',')
    .map(identity => identity.trim())
    .filter(Boolean);
  if (!allowed.length) throw new Error('OLVOS_OIDC_ALLOWED must list the emails or subjects allowed to sign in.');
  secureAuthUrl(env.OLVOS_OIDC_ISSUER, 'OLVOS_OIDC_ISSUER');
  if (!env.OLVOS_URL) throw new Error('OIDC needs an explicit OLVOS_URL.');
  secureAuthUrl(env.OLVOS_URL, 'OLVOS_URL');
  return {
    issuer: env.OLVOS_OIDC_ISSUER,
    clientId: env.OLVOS_OIDC_CLIENT_ID,
    clientSecret,
    allowed,
    label: env.OLVOS_OIDC_LABEL?.trim() || 'Sign in with SSO',
    only: env.OLVOS_OIDC_ONLY === 'true',
  };
}

/** Where alerts can be sent besides Signal: ntfy, a webhook and mail. */
function alertChannelsFrom(env) {
  const channels = {};
  const ntfyToken = secret(env, 'OLVOS_NTFY_TOKEN');
  const webhookSecret = secret(env, 'OLVOS_ALERT_WEBHOOK_SECRET');
  if (ntfyToken && !env.OLVOS_NTFY_URL) throw new Error('OLVOS_NTFY_TOKEN needs OLVOS_NTFY_URL.');
  if (/[\r\n]/.test(ntfyToken)) throw new Error('OLVOS_NTFY_TOKEN must be a single line.');
  if (env.OLVOS_NTFY_URL) {
    channels.ntfy = { url: alertDeliveryUrl(env.OLVOS_NTFY_URL, 'OLVOS_NTFY_URL'), token: ntfyToken };
  }
  if (webhookSecret && !env.OLVOS_ALERT_WEBHOOK) {
    throw new Error('OLVOS_ALERT_WEBHOOK_SECRET needs OLVOS_ALERT_WEBHOOK.');
  }
  if (env.OLVOS_ALERT_WEBHOOK) {
    if (webhookSecret.length < 16) throw new Error('OLVOS_ALERT_WEBHOOK_SECRET must be at least 16 characters.');
    channels.webhook = {
      url: alertDeliveryUrl(env.OLVOS_ALERT_WEBHOOK, 'OLVOS_ALERT_WEBHOOK'),
      secret: webhookSecret,
    };
  }
  const smtpPassword = secret(env, 'OLVOS_SMTP_PASSWORD');
  const smtp = {
    host: env.OLVOS_SMTP_HOST || '',
    port: Number(env.OLVOS_SMTP_PORT || 587),
    from: env.OLVOS_SMTP_FROM || '',
    to: env.OLVOS_SMTP_TO || '',
    user: env.OLVOS_SMTP_USER || '',
    password: smtpPassword,
  };
  if (Object.keys(env).some(key => key.startsWith('OLVOS_SMTP_') && env[key])) {
    if (!smtp.host || !smtp.from || !smtp.to) {
      throw new Error('SMTP needs OLVOS_SMTP_HOST, OLVOS_SMTP_FROM and OLVOS_SMTP_TO.');
    }
    if (!/^[a-zA-Z0-9.-]+$/.test(smtp.host) && !isIP(smtp.host)) {
      throw new Error('OLVOS_SMTP_HOST must be a hostname or IP address.');
    }
    if (!Number.isInteger(smtp.port) || smtp.port < 1 || smtp.port > 65535) {
      throw new Error('OLVOS_SMTP_PORT must be an integer from 1 to 65535.');
    }
    const mailbox = /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/;
    if (!mailbox.test(smtp.from) || !mailbox.test(smtp.to)) {
      throw new Error('SMTP FROM and TO must each contain one plain email address.');
    }
    if (Boolean(smtp.user) !== Boolean(smtp.password) || /[\r\n]/.test(smtp.user)) {
      throw new Error('SMTP requires both USER and PASSWORD, or neither.');
    }
    channels.smtp = smtp;
  }
  return channels;
}

const PHONE = /^\+[1-9]\d{6,14}$/;
/** The phone numbers a setting lists, each once; never the one Olvos answers as. */
function phoneNumbers(env, key, own) {
  const numbers = [
    ...new Set(
      String(env[key])
        .split(',')
        .map(n => n.trim())
        .filter(Boolean),
    ),
  ];
  if (!numbers.length || numbers.some(n => !PHONE.test(n))) {
    throw new Error(`${key} must list phone numbers like +4915112345678, separated by commas.`);
  }
  if (numbers.includes(own)) throw new Error(`${key} must not include OLVOS_SIGNAL_NUMBER itself.`);
  return numbers;
}
/**
 * Questions to the assistant from Signal, through a signal-cli-rest-api bridge the person runs (see signalchat.mjs), or
 * null. The bridge, the number it answers as and the numbers allowed to ask stay in the environment only.
 */
function signalFrom(env) {
  const signalVars = ['OLVOS_SIGNAL_URL', 'OLVOS_SIGNAL_NUMBER', 'OLVOS_SIGNAL_ALLOW'];
  if (env.OLVOS_SIGNAL_ALERTS && signalVars.every(key => !env[key])) {
    throw new Error('OLVOS_SIGNAL_ALERTS needs OLVOS_SIGNAL_URL, OLVOS_SIGNAL_NUMBER and OLVOS_SIGNAL_ALLOW too.');
  }
  if (!signalVars.some(key => env[key])) return null;
  if (signalVars.some(key => !env[key])) {
    throw new Error('Signal needs OLVOS_SIGNAL_URL, OLVOS_SIGNAL_NUMBER and OLVOS_SIGNAL_ALLOW.');
  }
  const number = String(env.OLVOS_SIGNAL_NUMBER).trim();
  if (!PHONE.test(number)) throw new Error('OLVOS_SIGNAL_NUMBER must be a phone number like +4915112345678.');
  const allow = phoneNumbers(env, 'OLVOS_SIGNAL_ALLOW', number);
  const signal = { url: alertDeliveryUrl(env.OLVOS_SIGNAL_URL, 'OLVOS_SIGNAL_URL').replace(/\/+$/, ''), number, allow };
  // The same bridge sends alerts once they are turned on in Settings: to OLVOS_SIGNAL_ALERTS when set, so a phone can
  // get alerts without being able to ask, otherwise to the numbers that may ask.
  const recipients = env.OLVOS_SIGNAL_ALERTS ? phoneNumbers(env, 'OLVOS_SIGNAL_ALERTS', number) : allow;
  return { ...signal, recipients };
}

export function loadConfig(env = process.env) {
  const port = Number(env.PORT || 5173);
  const bind = env.HOST || '127.0.0.1';
  const url = new URL(env.OLVOS_URL || platformUrl(env) || `http://127.0.0.1:${port}`);
  if (!['http:', 'https:'].includes(url.protocol) || url.pathname !== '/' || url.search) {
    throw new Error('OLVOS_URL must look like https://olvos.example.com or http://192.168.1.10:5173 (no path).');
  }
  const appUrl = url.origin;
  const password = secret(env, 'OLVOS_PASSWORD');
  const oidc = oidcFrom(env);
  const mcp = env.OLVOS_MCP === 'on';
  const api = env.OLVOS_API === 'on';
  if (
    (mcp || api) &&
    (!isLoopback(bind === '::1' ? '[::1]' : bind) || !isLoopback(url.hostname) || env.OLVOS_TRUST_PROXY === 'true') &&
    !password &&
    !oidc
  ) {
    throw new Error('OLVOS_MCP / OLVOS_API requires sign-in (OLVOS_PASSWORD or OIDC) when reachable beyond loopback.');
  }
  // Hostnames this server answers to: this machine, plus the address in OLVOS_URL.
  const allowedHosts = new Set([...LOOPBACK, url.hostname]);
  const shared = !isLoopback(url.hostname);
  if (shared && !signInConfigured({ password, oidc })) {
    throw new Error(
      `OLVOS_URL (${appUrl}) can be reached by other devices, so set OLVOS_PASSWORD (at least 12 characters) or configure OIDC. Olvos holds your financial data.`,
    );
  }
  if (['a-long-unique-passphrase', 'use-a-long-unique-passphrase'].includes(password)) {
    throw new Error('OLVOS_PASSWORD is still the example from the guide. Choose one of your own.');
  }
  if (password && password.length < 12) throw new Error('OLVOS_PASSWORD must be at least 12 characters.');
  // Opt-in second factor: an authenticator app code after the password.
  const twoFactor = String(env.OLVOS_2FA || 'off').toLowerCase();
  if (!['off', 'totp'].includes(twoFactor)) throw new Error('OLVOS_2FA must be "totp" (authenticator app) or "off".');
  if (twoFactor === 'totp' && !password) {
    throw new Error('OLVOS_2FA needs OLVOS_PASSWORD: two-factor is a second step after the password.');
  }
  const sessionDays = Number(env.OLVOS_SESSION_DAYS || 30);
  if (!(sessionDays >= 1 && sessionDays <= 365)) throw new Error('OLVOS_SESSION_DAYS must be between 1 and 365.');
  // Behind a reverse proxy or hosting platform, the client address comes from X-Forwarded-For.
  const trustProxy = env.OLVOS_TRUST_PROXY ? env.OLVOS_TRUST_PROXY === 'true' : Boolean(platformUrl(env));
  // Fly.io ends X-Forwarded-For with the app's own address, the same for everyone; its own header names the visitor.
  const clientHeader = env.FLY_APP_NAME ? 'fly-client-ip' : 'x-forwarded-for';
  // Logos come from public logo services (see server/markets/logos.mjs). OLVOS_LOGOS=off never contacts them.
  const logos = String(env.OLVOS_LOGOS || 'on').toLowerCase() !== 'off';
  // Market prices for statement-imported holdings (see server/markets/prices.mjs). OLVOS_PRICES=off never asks for them.
  const prices = String(env.OLVOS_PRICES || 'on').toLowerCase() !== 'off';
  // A daily look at the project's latest release (see server/operations/updates.mjs). Off unless OLVOS_UPDATE_CHECK=on.
  const updateCheck = String(env.OLVOS_UPDATE_CHECK || 'off').toLowerCase() === 'on';
  const logLevel = String(env.OLVOS_LOG_LEVEL || 'info').toLowerCase();
  if (!['debug', 'info', 'warn', 'error', 'off'].includes(logLevel)) {
    throw new Error('OLVOS_LOG_LEVEL must be debug, info, warn, error or off.');
  }
  const logFormat = String(env.OLVOS_LOG_FORMAT || 'text').toLowerCase();
  if (!['text', 'json'].includes(logFormat)) throw new Error('OLVOS_LOG_FORMAT must be text or json.');
  const backupPassword = secret(env, 'OLVOS_BACKUP_PASSWORD');
  if (backupPassword && backupPassword.length < 12) {
    throw new Error('OLVOS_BACKUP_PASSWORD must be at least 12 characters.');
  }
  const backupEvery = String(env.OLVOS_BACKUP_EVERY || 'daily').toLowerCase();
  if (!Object.hasOwn(BACKUP_INTERVALS, backupEvery)) throw new Error('OLVOS_BACKUP_EVERY must be daily or weekly.');
  const backupKeep = Number(env.OLVOS_BACKUP_KEEP || 30);
  if (!(Number.isInteger(backupKeep) && backupKeep >= 1 && backupKeep <= 365)) {
    throw new Error('OLVOS_BACKUP_KEEP must be a whole number from 1 to 365.');
  }
  const dataDir = resolve(env.DATA_DIR || 'data');
  const metricsToken = secret(env, 'OLVOS_METRICS_TOKEN');
  if (metricsToken && metricsToken.length < 16) throw new Error('OLVOS_METRICS_TOKEN must be at least 16 characters.');
  const notificationChannels = alertChannelsFrom(env);
  const bridge = signalFrom(env);
  if (bridge) {
    notificationChannels.signal = { url: bridge.url, number: bridge.number, recipients: bridge.recipients };
  }
  const signal = bridge && { url: bridge.url, number: bridge.number, allow: bridge.allow };
  // Only this computer can open it (run for development): sources may then reach addresses on this machine or a
  // private network; any server others can reach is refused them (see server/lib/netguard.mjs).
  const localOnly = isLoopback(bind === '::1' ? '[::1]' : bind) && isLoopback(url.hostname) && !trustProxy;
  return {
    localOnly,
    // Listening beyond this machine with no sign-in: only this machine is answered (server/lib/nearby.mjs). A container
    // always listens so and can't tell; its published port decides.
    openToNetwork: !isLoopback(bind === '::1' ? '[::1]' : bind) && !signInConfigured({ password, oidc }),
    updateCheck,
    notificationChannels,
    signal,
    notificationUrl: env.OLVOS_URL ? appUrl : null,
    mcp,
    api,
    logLevel,
    logFormat,
    metricsToken,
    port,
    bind,
    appUrl,
    password,
    oidc,
    twoFactor,
    sessionDays,
    trustProxy,
    clientHeader,
    logos,
    prices,
    allowedHosts,
    dataDir,
    // Known even with backups off: erasing must still find the ones saved while they were on.
    backupDir: resolve(env.OLVOS_BACKUP_DIR || resolve(dataDir, 'backups')),
    backup: backupPassword
      ? {
          password: backupPassword,
          every: backupEvery,
          keep: backupKeep,
          dir: resolve(env.OLVOS_BACKUP_DIR || resolve(dataDir, 'backups')),
        }
      : null,
  };
}

/** Is a Host header one this server answers to? (port is ignored; it may differ behind Docker or a proxy) */
export function hostAllowed(config, header) {
  if (!header) return false;
  const host = header.startsWith('[') ? header.slice(0, header.indexOf(']') + 1) : header.split(':')[0];
  return config.allowedHosts.has(host.toLowerCase());
}
