// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Structured logs say what happened to the system, never what's in the data: fields are redacted by name, and text is
// scrubbed of anything shaped like a secret, an account number or an email.
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, off: 100 };
const SENSITIVE =
  /pass|secret|token|key|auth|cookie|credential|session|iban|account|amount|balance|email|note|description|name$|body/i;
const SCRUBS = [
  [/\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,3})?\b/g, '[iban]'],
  [/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, '[email]'],
  [/\b\d{12,19}\b/g, '[number]'],
  [/\b(?:Bearer|Basic)\s+\S+/gi, '[credentials]'],
  [/([?&][\w-]*(?:token|key|secret|code|password)[\w-]*=)[^&\s]+/gi, '$1[redacted]'],
  [/\b[A-Za-z0-9+/_-]{32,}={0,2}/g, '[secret]'],
];
// Written by the server itself, never from request data: scrubbing would only hide a useful id.
const STRUCTURAL = new Set(['requestId', 'route', 'method']);
const ALLOWED = new Set([
  'event',
  'requestId',
  'method',
  'route',
  'status',
  'ms',
  'provider',
  'result',
  'version',
  'node',
  'url',
  'code',
  'source',
  'level',
]);

/** Text with anything sensitive-looking removed. */
export function scrub(text) {
  return SCRUBS.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), String(text)).slice(0, 2000);
}

/** Fields safe to write: sensitive names are dropped outright, the rest scrubbed. Errors keep name and message. */
export function clean(fields = {}) {
  const out = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (value instanceof Error) {
      out[key] = {
        name: value.name,
        message: scrub(value.message),
        ...(value.code ? { code: scrub(value.code) } : {}),
      };
      if (value.stack && key === 'error') out[key].stack = scrub(value.stack);
    } else if (SENSITIVE.test(key) && !ALLOWED.has(key)) {
      out[key] = '[redacted]';
    } else if (typeof value === 'string') {
      out[key] = STRUCTURAL.has(key) ? value.slice(0, 200) : scrub(value);
    } else if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
      out[key] = value;
    } else {
      out[key] = '[omitted]';
    }
  }
  return out;
}

const text = (level, event, fields, time) => {
  const { error, ...rest } = fields;
  const pairs = Object.entries(rest).map(([k, v]) => `${k}=${v}`);
  const clock = time.slice(11, 19);
  const line = `${clock} ${level.toUpperCase().padEnd(5)} ${event}${pairs.length ? ` ${pairs.join(' ')}` : ''}`;
  return error ? `${line}\n${error.stack ?? `${error.name}: ${error.message}`}` : line;
};

export function createLogger({
  level = 'info',
  format = 'text',
  write = line => process.stdout.write(`${line}\n`),
  now = () => new Date(),
} = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;
  const emit = (name, event, fields) => {
    if (LEVELS[name] < threshold) return;
    const safe = clean(fields);
    const time = now().toISOString();
    write(
      format === 'json'
        ? JSON.stringify({ time, level: name, event: scrub(event), ...safe })
        : text(name, scrub(event), safe, time),
    );
  };
  return {
    enabled: name => LEVELS[name] >= threshold,
    debug: (event, fields) => emit('debug', event, fields),
    info: (event, fields) => emit('info', event, fields),
    warn: (event, fields) => emit('warn', event, fields),
    error: (event, fields) => emit('error', event, fields),
  };
}
