// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Connector SDK: a connector only reads one kind of source; Olvos does credentials, review, dedup and sync.
// The contract (methods, Snapshot, Details) is in docs/connectors.md.
import { randomUUID } from 'node:crypto';

import { currencies } from '../../shared/core/domain.mjs';
import { readText } from '../lib/http.mjs';

export const CATEGORIES = ['broker', 'bank', 'card', 'crypto', 'aggregator', 'file'];
// api-keys: pasted keys; redirect: sign-in at the provider; public: public identifiers only; none: file import.
export const AUTH_TYPES = ['api-keys', 'redirect', 'public', 'none'];
export const CAPABILITIES = ['balances', 'transactions', 'positions', 'trades', 'activity', 'history'];
export const ACCOUNT_KINDS = ['Cash', 'Investments', 'Crypto', 'Debt', 'Other'];
const FIELD_TYPES = ['text', 'secret', 'textarea'];

/** Faults that can clear by themselves, whichever connector meets them. */
const PASSING = new Set(['network', 'rate_limit']);
/** Errors shown to the user; `code` lets Olvos react (back off on rate_limit, reconnect on consent_expired). */
export class ConnectorError extends Error {
  constructor(code, message, data = undefined, { passing = PASSING.has(code) } = {}) {
    super(message);
    this.code = code;
    this.passing = passing; // may clear by itself, so the source is read again without a person
    if (data !== undefined) this.data = data; // safe, structured hints for the UI (never secrets)
  }
}

function check(condition, message) {
  if (!condition) throw new Error(`Invalid connector definition: ${message}`);
}

/** Validate a connector definition at load time, so mistakes fail fast in tests, not for users. */
export function defineConnector(spec) {
  const s = spec || {};
  check(/^[a-z][a-z0-9-]{1,39}$/.test(s.id || ''), 'id must be lowercase letters, digits or dashes');
  check(Number.isInteger(s.version) && s.version > 0, 'version must be a positive integer');
  check(typeof s.name === 'string' && s.name.length > 0, 'name is required');
  check(CATEGORIES.includes(s.category), `category must be one of ${CATEGORIES.join(', ')}`);
  check(typeof s.description === 'string' && s.description.length > 0, 'description is required');
  check(
    Array.isArray(s.provides) && s.provides.length > 0 && s.provides.every(p => CAPABILITIES.includes(p)),
    `provides must list capabilities from ${CAPABILITIES.join(', ')}`,
  );
  const auth = s.auth || {};
  check(AUTH_TYPES.includes(auth.type), `auth.type must be one of ${AUTH_TYPES.join(', ')}`);
  check(Array.isArray(auth.fields || []), 'auth.fields must be an array');
  for (const f of auth.fields || []) {
    check(
      /^[a-zA-Z][a-zA-Z0-9]*$/.test(f.name || '') && typeof f.label === 'string',
      'each field needs a name and label',
    );
    check(FIELD_TYPES.includes(f.type || 'text'), `field type must be one of ${FIELD_TYPES.join(', ')}`);
  }
  check(Array.isArray(auth.steps || []), 'auth.steps must be an array of strings');
  if (auth.type === 'redirect') {
    check(
      typeof s.authorize === 'function' && typeof s.complete === 'function',
      'redirect connectors need authorize() and complete()',
    );
  }
  if (auth.type !== 'none') check(typeof s.read === 'function', 'connected sources need read()');
  for (const imp of s.importers || []) {
    check(
      typeof imp.id === 'string' && typeof imp.label === 'string' && typeof imp.parse === 'function',
      'importers need id, label and parse()',
    );
    check(imp.deposits === undefined || typeof imp.deposits === 'boolean', 'an importer’s deposits is true or false');
    check(imp.confirm === undefined || typeof imp.confirm === 'string', 'an importer’s confirm is a sentence');
  }
  check(auth.type !== 'none' || (s.importers || []).length > 0, 'file-only sources need at least one importer');
  check(s.datesDeposits === undefined || typeof s.datesDeposits === 'boolean', 'datesDeposits is true or false');
  check(s.unnamedAccounts === undefined || typeof s.unnamedAccounts === 'boolean', 'unnamedAccounts is true or false');
  const reach = s.reach || {};
  const whole = n => n === undefined || (Number.isInteger(n) && n > 0);
  check(
    ['days', 'perSync', 'max', 'perDay'].every(key => whole(reach[key])),
    'reach days, perSync, max and perDay must be positive whole numbers',
  );
  check(
    [reach.days, reach.all, reach.perSync].filter(v => v !== undefined).length <= 1,
    'reach is one of days, all or perSync',
  );
  if (s.provides.some(p => ['positions', 'trades', 'history'].includes(p)) && auth.type !== 'none') {
    check(typeof s.details === 'function', 'sources that provide positions/trades/history need details()');
  }

  const manifest = {
    id: s.id,
    version: s.version,
    name: s.name,
    category: s.category,
    // 'stable' once verified with a real account; new connectors start as 'beta' (shown in the catalog).
    status: s.status === 'stable' ? 'stable' : 'beta',
    description: s.description,
    regions: s.regions || ['Global'],
    website: s.website || null,
    docs: s.docs || null,
    provides: s.provides,
    // How far back a source reads and how often it can, as its code does it: said before connecting. Null: not stated.
    reach: s.reach ? { ...s.reach } : null,
    // False when the connection reports cash movements but never dates deposits (the plan review says so).
    datesDeposits: s.datesDeposits !== false,
    readOnly: true,
    auth: {
      type: auth.type,
      fields: (auth.fields || []).map(f => ({ type: 'text', ...f })),
      steps: auth.steps || [],
      consentDays: auth.consentDays || null,
      // The provider doesn't hand our one-time state back on its return, so the only sign-in under way is taken.
      stateless: auth.stateless === true,
    },
    importers: (s.importers || []).map(({ parse: _parse, ...rest }) => rest),
  };
  return Object.freeze({
    manifest,
    validate: s.validate || defaultValidate(manifest),
    authorize: s.authorize,
    complete: s.complete,
    reconnect: s.reconnect,
    read: s.read,
    details: s.details,
    // Balances are a dated snapshot: a sync reads what the source last recorded, not the value of the moment.
    datedBalances: s.datedBalances === true,
    // Closed positions come with their open and close, not as separate trades.
    pairedTrades: s.pairedTrades === true,
    // Its provider gives accounts no name, so everyone's is called the same: `accountKey` tells a second person's apart.
    unnamedAccounts: s.unnamedAccounts === true,
    importers: s.importers || [],
    // File-only sources: rebuild positions and value from imported history.
    fromHistory: s.fromHistory,
  });
}

/** Default credential check: every non-optional field is a non-empty string; values are trimmed. */
function defaultValidate(manifest) {
  return input => {
    const result = {};
    for (const f of manifest.auth.fields) {
      const value = typeof input?.[f.name] === 'string' ? input[f.name].trim() : '';
      if (!value && !f.optional) throw new ConnectorError('credentials', `Enter ${f.label}.`);
      if (value.length > 8192) throw new ConnectorError('credentials', `${f.label} is too long.`);
      if (value) result[f.name] = value;
    }
    return result;
  };
}

/** HTTP helper: timeouts, size limits, no redirects, user-safe errors; provider bodies are never shown to users. */
export function createHttp({ provider, fetchImpl = fetch, maxBytes = 8_000_000, timeoutMs = 20_000, explain = null }) {
  const unreachable = () =>
    new ConnectorError('network', `Could not reach ${provider}. Check your connection and try again.`);
  async function request(url, { method = 'GET', headers = {}, body, form, query, as = 'json' } = {}) {
    const target = new URL(url);
    for (const [k, v] of Object.entries(query || {})) {
      if (v !== undefined && v !== null) target.searchParams.set(k, String(v));
    }
    let response;
    try {
      response = await fetchImpl(target.toString(), {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          Accept: 'application/json',
          'x-request-id': randomUUID(),
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(form !== undefined ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
          ...headers,
        },
        // `form` is a pre-encoded string, sent exactly as signed (some APIs sign the raw body).
        body:
          form !== undefined
            ? form
            : body === undefined
              ? undefined
              : typeof body === 'string'
                ? body
                : JSON.stringify(body),
      });
    } catch (error) {
      // A refused address says why; anything else is the network.
      if (error instanceof ConnectorError) throw error;
      throw unreachable();
    }
    const passing = response.status >= 500 || undefined; // the provider's own fault: may be gone in a while
    if (!response.ok) {
      // Connectors may map documented error codes to advice in their own wording; raw provider text is never shown.
      if (explain) {
        let body;
        try {
          body = JSON.parse(await readText(response, 20_000));
        } catch {
          body = null;
        }
        const advice = await explain(response.status, body);
        if (advice) throw new ConnectorError(advice[0], advice[1], undefined, { passing });
      }
      const known = {
        401: ['authentication', `${provider} rejected the credentials. Check them, or reconnect.`],
        403: ['permission', `${provider} denied access. Check the key's permissions, expiry or IP restrictions.`],
        429: ['rate_limit', `${provider} is limiting requests. Wait a minute before trying again.`],
      };
      const [code, message] = known[response.status] || [
        'provider',
        `${provider} could not return this data (HTTP ${response.status}). Try again later.`,
      ];
      throw new ConnectorError(code, message, undefined, { passing });
    }
    try {
      const text = await readText(response, maxBytes);
      if (as === 'text') return text;
      return text ? JSON.parse(text) : null;
    } catch (error) {
      if (error?.name === 'TimeoutError') throw unreachable();
      throw new ConnectorError(
        'invalid_response',
        `${provider} returned data Olvos could not read. Nothing was changed.`,
      );
    }
  }
  return { json: request, text: (url, options = {}) => request(url, { ...options, as: 'text' }) };
}

/** A provider number to an exact decimal string, rounded once at `currency` precision; throws on non-numbers. */
export function toAmount(value, currency = 'USD') {
  const precision = currencies[currency] ?? 2;
  const s = String(value).trim();
  const match = /^([+-]?)(\d{1,18})(?:\.(\d{1,18}))?(?:e([+-]?\d{1,2}))?$/i.exec(s);
  if (!match || Math.abs(Number(match[4] || 0)) > 18) {
    throw new ConnectorError('invalid_response', `Unexpected amount “${s.slice(0, 20)}”.`);
  }
  const negative = match[1] === '-';
  const fraction = match[3] || '';
  const digits = BigInt(match[2] + fraction);
  const shift = precision - fraction.length + Number(match[4] || 0);
  const divisor = shift < 0 ? 10n ** BigInt(-shift) : 1n;
  const units = shift >= 0 ? digits * 10n ** BigInt(shift) : (digits + divisor / 2n) / divisor;
  const scale = 10n ** BigInt(precision);
  return (
    (negative && units ? '-' : '') +
    (units / scale).toString() +
    (precision ? `.${(units % scale).toString().padStart(precision, '0')}` : '')
  );
}

/** Absolute value of a decimal string (e.g. a credit-card balance reported as negative). */
export const absAmount = amount => (amount.startsWith('-') ? amount.slice(1) : amount);
