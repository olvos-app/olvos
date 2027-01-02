// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Sign-in: opt-in password with optional TOTP; sessions are random tokens (HttpOnly cookie, or a bearer token for the
// phone app), only their hash stored. Without sign-in, Olvos is reachable only from this computer (config.mjs).
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import { DAY } from '../../shared/core/period.mjs';
import { signInConfigured } from '../config.mjs';
import { addressKey } from '../lib/address.mjs';
import { fail } from '../lib/errors.mjs';
import { ADMIN, createPeople } from './people.mjs';

const COOKIE = 'olvos_session';
// A browser that has signed in before: during a flood of wrong passwords it is still let in to try (OWASP's device
// cookie). Kept as a hash, for a year; five wrong tries from it and it is a stranger again.
const DEVICE = 'olvos_device';
const DEVICE_MS = 365 * DAY;
const MAX_DEVICES = 5;
/** What signs the admin in, sealed, to see when it changed. */
const ADMIN_SIGN_IN = 'admin-sign-in';
const PENDING_MS = 10 * 60_000; // password accepted, second factor not yet given
const RECOVERY_CODES = 10;
// Where the phone app's screens load from (iOS, Android). A request from one of these is the app.
const APP_ORIGINS = ['capacitor://localhost', 'https://localhost'];
const APP_TOKEN = /^Bearer olvos_app_([A-Za-z0-9_-]{43})$/;
// A phone stays signed in while it is used: this long after its last use, as phone apps commonly do.
const APP_SESSION_DAYS = 90;
const HOUR = 3_600_000;
const MAX_ADDRESSES = 10_000;
/** Bumped when the app and the server stop understanding each other; the app reads it before signing in. */
export const API_LEVEL = 2;
/** Is this request from the app's screens? (A server that is itself at one of those addresses is just a website.) */
const isApp = req => APP_ORIGINS.includes(req.headers.origin) && req.headers.origin !== `https://${req.headers.host}`;

/** A session's device in a few words ("Firefox on macOS"), never the whole user-agent line. */
function deviceOf(agent = '') {
  const system = /iPhone/.test(agent)
    ? 'iPhone'
    : /iPad/.test(agent)
      ? 'iPad'
      : /Android/.test(agent)
        ? 'Android'
        : /Windows/.test(agent)
          ? 'Windows'
          : /Mac OS X|Macintosh/.test(agent)
            ? 'macOS'
            : /Linux|X11/.test(agent)
              ? 'Linux'
              : null;
  const browser = /Firefox\//.test(agent)
    ? 'Firefox'
    : /Edg\//.test(agent)
      ? 'Edge'
      : /Chrome\//.test(agent)
        ? 'Chrome'
        : /Safari\//.test(agent)
          ? 'Safari'
          : null;
  return browser && system ? `${browser} on ${system}` : (browser ?? system ?? null);
}
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

const sha256 = value => createHash('sha256').update(String(value)).digest();
const hashId = token => sha256(token).toString('hex');
const same = (a, b) => timingSafeEqual(sha256(a), sha256(b));

export function base32(bytes) {
  let bits = 0,
    value = 0,
    out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}
function fromBase32(text) {
  let bits = 0,
    value = 0;
  const out = [];
  for (const char of text.replace(/=+$/, '').toUpperCase()) {
    const index = BASE32.indexOf(char);
    if (index < 0) throw new Error('Invalid base32');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** RFC 6238 time-based one-time code (SHA-1, 6 digits, 30-second steps), as authenticator apps use. */
export function totp(secret, counter) {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', fromBase32(secret)).update(message).digest();
  const offset = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      // Another app's cookie on the same host, written its own way: none of ours.
    }
  }
  return out;
}

export function createAuth(store, config, { now = () => Date.now() } = {}) {
  const enabled = signInConfigured(config);
  // The household's members (server/access/people.mjs): each signs in with their own password.
  const people = createPeople(store, { now, adminPassword: config.password || null });
  const twoFactor = Boolean(config.password) && !config.oidc?.only && config.twoFactor === 'totp';
  const sessionMs = (config.sessionDays || 30) * DAY;
  const appSessionMs = Math.max(config.sessionDays || 30, APP_SESSION_DAYS) * DAY;
  // The app is only ever let in where people sign in: without sign-in this server answers its own pages alone.
  const fromApp = req => enabled && isApp(req);
  const secure = String(config.appUrl || '').startsWith('https://');

  // Brute-force protection: per client, plus a global brake when many clients fail at once.
  const failures = new Map();
  let recent = [];
  const clientOf = req => {
    const forwarded = config.trustProxy
      ? String(req.headers[config.clientHeader || 'x-forwarded-for'] || '')
          .split(',')
          .pop()
          .trim()
      : '';
    return forwarded || req.socket?.remoteAddress || 'unknown';
  };
  // Wrong tries are counted per address and forgotten after an hour without another.
  const triesKey = req => addressKey(clientOf(req));
  const deviceId = req => {
    const value = parseCookies(req.headers.cookie)[DEVICE];
    return value && /^[\w-]{20,100}$/.test(value) ? `device:${hashId(value)}` : null;
  };
  // Known only while the person who signed in on it still may: a member removed or invited again leaves it a stranger.
  const knownDevice = req => {
    const id = deviceId(req);
    const device = id && store.auth.get(id);
    if (!device) return null;
    const person = device.person || ADMIN;
    if (person !== ADMIN && !people.get(person)?.password) return null;
    if ((device.gen ?? 0) !== genOf(person)) return null;
    return id;
  };
  const triesOf = req => {
    const record = failures.get(triesKey(req));
    if (record && now() - record.at > HOUR) {
      failures.delete(triesKey(req));
      return null;
    }
    return record ?? null;
  };
  function checkThrottle(req) {
    const record = triesOf(req);
    // A browser that signed in here before skips the pause after a flood from everywhere, so a flood can't keep the
    // household out. Its own address's limit still holds: signing in many times makes no free guesses.
    const waitMs = Math.max(record?.until || 0, knownDevice(req) ? 0 : globalUntil()) - now();
    if (waitMs > 0) throw fail(`Too many attempts. Try again in ${Math.ceil(waitMs / 60_000)} minute(s).`, 429);
  }
  function globalUntil() {
    recent = recent.filter(t => t > now() - 10 * 60_000);
    return recent.length >= 30 ? recent.at(-1) + 60_000 : 0;
  }
  // The activity record: what happened and from which address, never the password or code.
  const note = (req, kind, extra = {}) => store.activity?.record(kind, { from: clientOf(req), ...extra });
  const named = person =>
    person && person !== ADMIN ? { person: people.get(person)?.name ?? null, personId: person } : {};
  function recordFailure(req, step) {
    note(req, 'sign-in-failed', { step });
    const device = knownDevice(req);
    if (device) {
      const record = store.auth.get(device);
      const wrong = (record.wrong || 0) + 1;
      if (wrong >= 5) store.auth.delete(device);
      else store.auth.put(device, { ...record, wrong }, record.until);
    }
    const key = triesKey(req);
    const fails = (triesOf(req)?.fails || 0) + 1;
    // Moved to the end, so the oldest-touched address is the one let go when the list is full.
    failures.delete(key);
    if (failures.size >= MAX_ADDRESSES) failures.delete(failures.keys().next().value);
    failures.set(key, { fails, at: now(), until: fails >= 5 ? now() + 60_000 * Math.min(fails - 4, 15) : 0 });
    recent.push(now());
  }

  // Two-factor state per person: the sealed secret, whether confirmed, the last used step (no replays). The admin's
  // is under the 'totp' key; a member's with their record.
  const factorOf = person => (person === ADMIN ? store.auth.get('totp') : people.factor(person));
  const setFactorOf = (person, value) => {
    if (person !== ADMIN) return people.setFactor(person, value);
    if (value) store.auth.put('totp', value);
    else store.auth.delete('totp');
  };
  const secretOf = f => store.auth.open(f.secret, 'totp');
  const epoch = () => store.auth.get('epoch')?.value || 0;
  // The admin's generation, as a member's: it moves on when the password changed or an identity was taken off the
  // list, so a session opened with what no longer signs in ends. Read once, as the settings are.
  const adminGen = (() => {
    if (!enabled) return 0;
    const signsIn = {
      password: config.password ? hashId(config.password) : null,
      allowed: config.oidc?.allowed ?? [],
    };
    const saved = store.auth.get(ADMIN_SIGN_IN);
    let before = null;
    try {
      before = saved && JSON.parse(store.auth.open(saved.sealed, ADMIN_SIGN_IN));
    } catch {
      // The key it was sealed with is gone (deleted after a leak, or left behind in a move): taken as changed.
    }
    const ended =
      (saved && !before) ||
      (before &&
        ((before.password && before.password !== signsIn.password) ||
          before.allowed.some(identity => !signsIn.allowed.includes(identity))));
    const gen = (saved?.gen ?? 0) + (ended ? 1 : 0);
    if (!before || JSON.stringify(before) !== JSON.stringify(signsIn)) {
      store.auth.put(ADMIN_SIGN_IN, { gen, sealed: store.auth.seal(JSON.stringify(signsIn), ADMIN_SIGN_IN) });
    }
    return gen;
  })();
  const genOf = person => (person === ADMIN ? adminGen : (people.get(person)?.gen ?? 0));

  const typed = code => String(code || '').replace(/\s/g, '');
  /** The time step a code of this sealed secret belongs to, after the last one used; null when it isn't one. */
  function codeStep(secret, code, lastCounter = -1) {
    const step = Math.floor(now() / 30_000);
    const opened = secretOf({ secret });
    const at = [step - 1, step, step + 1].find(
      counter => counter > lastCounter && same(totp(opened, counter), typed(code)),
    );
    return at ?? null;
  }
  function checkCode(person, code) {
    const f = factorOf(person);
    const input = typed(code);
    if (/^\d{6}$/.test(input)) {
      const lastCounter = codeStep(f.secret, input, f.lastCounter);
      if (lastCounter === null) return false;
      setFactorOf(person, { ...f, lastCounter });
      return 'code';
    }
    // Recovery codes: single use.
    const hash = hashId(input.toLowerCase().replace(/[^a-z0-9]/g, ''));
    if (input.length >= 10 && f.recovery?.includes(hash)) {
      setFactorOf(person, { ...f, recovery: f.recovery.filter(h => h !== hash) });
      return 'recovery';
    }
    return false;
  }

  function newRecoveryCodes() {
    const codes = Array.from({ length: RECOVERY_CODES }, () => base32(randomBytes(7)).toLowerCase().slice(0, 10));
    return { codes: codes.map(c => `${c.slice(0, 5)}-${c.slice(5)}`), hashes: codes.map(hashId) };
  }

  function cookie(token, maxAgeMs) {
    return `${COOKIE}=${token ? encodeURIComponent(token) : ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(maxAgeMs / 1000)}${secure ? '; Secure' : ''}`;
  }
  /** Starts a session: a cookie in the browser, or `{ token }` returned for the app. `device` names the session. */
  function issue(req, res, step, person = ADMIN, device = null) {
    const app = fromApp(req);
    const token = randomBytes(32).toString('base64url');
    const ms = step === 'done' ? (app ? appSessionMs : sessionMs) : PENDING_MS;
    const usedOn = device ?? (app ? null : deviceOf(req.headers['user-agent']));
    store.auth.put(
      `session:${hashId(token)}`,
      {
        step,
        person,
        epoch: epoch(),
        // Sessions end when their person is invited again, or the admin's password changes: the generation moves on.
        gen: genOf(person),
        createdAt: now(),
        usedAt: now(),
        ...(app ? { app: true } : {}),
        ...(usedOn ? { device: usedOn } : {}),
      },
      now() + ms,
    );
    if (app) return { token: `olvos_app_${token}` };
    const cookies = [cookie(token, ms)];
    // Signed in: this browser is known from now on (or again, with its wrong tries forgotten).
    if (step === 'done') {
      const record = {
        person,
        gen: genOf(person),
        at: now(),
        until: now() + DEVICE_MS,
      };
      const known = knownDevice(req);
      if (known) {
        store.auth.put(known, record, record.until);
      } else {
        const value = randomBytes(24).toString('base64url');
        const id = `device:${hashId(value)}`;
        store.auth.put(id, record, record.until);
        // At most five browsers per person skip the pause, the newest: signing in over and over buys no more.
        const mine = [...(store.auth.get(`devices-of:${person}`)?.ids ?? []), id];
        for (const old of mine.splice(0, Math.max(0, mine.length - MAX_DEVICES))) store.auth.delete(old);
        store.auth.put(`devices-of:${person}`, { ids: mine }, record.until);
        cookies.push(
          `${DEVICE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(DEVICE_MS / 1000)}${secure ? '; Secure' : ''}`,
        );
      }
    }
    res.setHeader('Set-Cookie', cookies);
    return {};
  }
  /** The name the app gave its device when signing in: a short plain label, or nothing. */
  const deviceName = input => {
    const name =
      typeof input === 'string'
        ? input
            .replace(/[^\p{L}\p{N} ._'’()-]/gu, '')
            .trim()
            .slice(0, 60)
        : '';
    return name || null;
  };
  function current(req) {
    // The app's requests carry a bearer token and never a cookie; a browser's the cookie and never a token. Neither
    // kind of session is accepted the other way round.
    const app = isApp(req);
    if (app && !enabled) return null;
    const token = app ? APP_TOKEN.exec(req.headers.authorization || '')?.[1] : parseCookies(req.headers.cookie)[COOKIE];
    if (!token) return null;
    const id = `session:${hashId(token)}`;
    const session = store.auth.get(id);
    if (!session || session.epoch !== epoch() || Boolean(session.app) !== app) return null;
    // A session without a person is the admin's. A member removed or invited again is signed out, and stays signed out
    // after setting a new password: the session was from before.
    const person = session.person ?? ADMIN;
    if (person !== ADMIN && !people.get(person)?.password) return null;
    if ((session.gen ?? 0) !== genOf(person)) return null;
    // When it was last used, noted at most hourly. A phone's session lasts from its last use; a browser's from sign-in.
    if (session.step === 'done' && now() - (session.usedAt ?? 0) >= HOUR) {
      session.usedAt = now();
      store.auth.put(id, session, app ? now() + appSessionMs : session.createdAt + sessionMs);
    }
    return { id, ...session, person };
  }
  const nextStep = person => (!twoFactor ? 'done' : factorOf(person)?.confirmed ? 'code' : 'enroll');
  const whoIs = person =>
    person === ADMIN
      ? { id: ADMIN, role: 'admin', name: null }
      : { id: person, role: 'member', name: people.get(person)?.name ?? null };

  return {
    enabled,
    /** Is this request from the phone app, on a server that lets it in? */
    fromApp,
    /** Is this request from the phone app's screens at all (whether or not this server lets it in)? */
    appOrigin: isApp,
    /** Has this request a complete session? (Always true when sign-in is off.) */
    allowed(req) {
      return !enabled || current(req)?.step === 'done';
    },
    status(req) {
      if (!enabled) return { enabled: false, signedIn: true, apiLevel: API_LEVEL };
      const session = current(req);
      return {
        enabled: true,
        apiLevel: API_LEVEL,
        twoFactor,
        password: Boolean(config.password) && !config.oidc?.only,
        oidc: config.oidc
          ? {
              label: config.oidc.label,
              ...(session?.step === 'done'
                ? { issuerHost: new URL(config.oidc.issuer).host, allowed: config.oidc.allowed }
                : {}),
            }
          : null,
        signedIn: session?.step === 'done',
        step: session ? (session.step === 'done' ? null : session.step) : 'password',
        recoveryCodesLeft:
          session?.step === 'done' && twoFactor ? (factorOf(session.person)?.recovery?.length ?? 0) : undefined,
        ...(session?.step === 'done' ? { person: whoIs(session.person) } : {}),
      };
    },
    login(req, res, { password, device }) {
      if (!config.password || config.oidc?.only) throw fail('Password sign-in is not enabled.', 401);
      checkThrottle(req);
      // The admin's password, or a member's own.
      const member =
        typeof password === 'string' && !same(password, config.password) ? people.byPassword(password) : null;
      if (typeof password !== 'string' || (!same(password, config.password) && !member)) {
        recordFailure(req, 'password');
        throw fail('That password is not correct.', 401);
      }
      // Only the admin's own password clears this address's wrong tries: a member signing in with theirs proves nothing
      // about the guesses before it, so it can't buy more of them.
      // With a second factor, not before that is right too, or the password would buy more tries at the code.
      const person = member ? member.id : ADMIN;
      const step = nextStep(person);
      if (!member && step === 'done') failures.delete(triesKey(req));
      const session = issue(req, res, step, person, deviceName(device));
      if (step === 'done') note(req, 'sign-in', member ? { person: member.name, personId: member.id } : {});
      store.auth.prune();
      return { step: step === 'done' ? null : step, ...session };
    },
    verify(req, res, { code }) {
      const session = current(req);
      if (!session || session.step !== 'code') throw fail('Sign in with your password first.', 401);
      checkThrottle(req);
      const used = checkCode(session.person, code);
      if (!used) {
        recordFailure(req, 'code');
        throw fail(
          'That code is not correct. Use the current code from your authenticator app, or a recovery code.',
          401,
        );
      }
      if (session.person === ADMIN) failures.delete(triesKey(req));
      store.auth.delete(session.id);
      const next = issue(req, res, 'done', session.person, session.device);
      note(req, 'sign-in', { ...(used === 'recovery' ? { recoveryCode: true } : {}), ...named(session.person) });
      return { step: null, ...next };
    },
    /** First sign-in with two-factor on: create a secret to scan. */
    enrollStart(req) {
      const session = current(req);
      if (!session || session.step !== 'enroll') throw fail('Sign in with your password first.', 401);
      // Set up meanwhile from another sign-in: this one never puts another app in its place.
      if (factorOf(session.person)?.confirmed) throw fail('Sign in with your password first.', 401);
      // The secret is this sign-in's alone, gone with it: someone else with the password is never shown the same one.
      const { id, ...kept } = session;
      const sealed = kept.enrolling ?? store.auth.seal(base32(randomBytes(20)), 'totp');
      if (!kept.enrolling) store.auth.put(id, { ...kept, enrolling: sealed }, kept.createdAt + PENDING_MS);
      const secret = secretOf({ secret: sealed });
      const label = encodeURIComponent(config.appName || 'Olvos');
      return {
        secret,
        uri: `otpauth://totp/${label}?secret=${secret}&issuer=${label}&algorithm=SHA1&digits=6&period=30`,
      };
    },
    enrollConfirm(req, res, { code }) {
      const session = current(req);
      if (session?.step !== 'enroll' || !session.enrolling || factorOf(session.person)?.confirmed) {
        throw fail('Start the setup again.', 400);
      }
      checkThrottle(req);
      const lastCounter = codeStep(session.enrolling, code);
      if (lastCounter === null) {
        recordFailure(req, 'code');
        throw fail('That code is not correct. Check the time on your phone and try the newest code.', 401);
      }
      const { codes, hashes } = newRecoveryCodes();
      setFactorOf(session.person, {
        secret: session.enrolling,
        lastCounter,
        confirmed: true,
        recovery: hashes,
        confirmedAt: now(),
      });
      store.auth.delete(session.id);
      const next = issue(req, res, 'done', session.person, session.device);
      note(req, 'two-factor-on', named(session.person));
      note(req, 'sign-in', named(session.person));
      return { recoveryCodes: codes, ...next };
    },
    regenerateRecovery(req) {
      const session = current(req);
      if (!twoFactor || session?.step !== 'done') throw fail('Not available.', 400);
      const { codes, hashes } = newRecoveryCodes();
      setFactorOf(session.person, { ...factorOf(session.person), recovery: hashes });
      note(req, 'recovery-codes', named(session.person));
      return { recoveryCodes: codes };
    },
    logout(req, res) {
      const session = current(req);
      if (session) {
        store.auth.delete(session.id);
        if (session.step === 'done') note(req, 'sign-out', named(session.person));
      }
      if (!fromApp(req)) res.setHeader('Set-Cookie', cookie('', 0));
      return { ok: true };
    },
    /** Where this person is signed in: each browser and phone, newest use first, this one marked. */
    sessions(req) {
      const mine = current(req);
      if (mine?.step !== 'done') throw fail('Sign in to continue.', 401);
      return {
        sessions: store.auth
          .list('session:')
          .filter(
            ({ value }) => value.step === 'done' && value.epoch === epoch() && (value.person ?? ADMIN) === mine.person,
          )
          .map(({ id, value }) => ({
            id: hashId(id).slice(0, 24),
            device: value.device ?? null,
            app: Boolean(value.app),
            createdAt: new Date(value.createdAt).toISOString(),
            usedAt: new Date(value.usedAt ?? value.createdAt).toISOString(),
            current: id === mine.id,
          }))
          .sort((a, b) => Number(b.current) - Number(a.current) || b.usedAt.localeCompare(a.usedAt)),
      };
    },
    /** Signs one of this person's other browsers or phones out: a lost phone is cut off from here. */
    revokeSession(req, { id } = {}) {
      const mine = current(req);
      if (mine?.step !== 'done') throw fail('Sign in to continue.', 401);
      const found = store.auth
        .list('session:')
        .find(
          row =>
            hashId(row.id).slice(0, 24) === id &&
            row.value.step === 'done' &&
            (row.value.person ?? ADMIN) === mine.person,
        );
      if (!found) throw fail('That device is already signed out.', 404);
      store.auth.delete(found.id);
      note(req, 'session-revoked', {
        ...(found.value.device ? { device: found.value.device } : {}),
        ...named(mine.person),
      });
      return { ok: true };
    },
    /** Ends every session, on every device (including this one). */
    logoutEverywhere(req, res) {
      endEverySession(store);
      note(req, 'sign-out-everywhere');
      res.setHeader('Set-Cookie', cookie('', 0));
      return { ok: true };
    },
    /** Is this request the household's admin? (Always, when sign-in is off: one person, on this computer.) */
    isAdmin(req) {
      return !enabled || current(req)?.person === ADMIN;
    },
    /** The person behind a signed-in request: the admin, or a member's id. */
    personOf(req) {
      return enabled ? (current(req)?.person ?? null) : ADMIN;
    },
    people,
    /** Who an invite link is for, before they set a password. */
    invite(req, { token } = {}) {
      checkThrottle(req);
      const person = people.invited(token);
      if (!person) {
        recordFailure(req, 'invite');
        throw fail('This invite link has expired or was already used. Ask for a new one.', 410);
      }
      return { name: person.name };
    },
    /** A member sets their password from the invite, and is signed in (or led to two-factor setup). */
    acceptInvite(req, res, { token, password } = {}) {
      if (!config.password || config.oidc?.only) throw fail('Password sign-in is not enabled on this server.', 400);
      checkThrottle(req);
      let person;
      try {
        person = people.accept({ token, password });
      } catch (error) {
        // A password someone else uses is a guess that hit: it counts toward the sign-in limit like a wrong password.
        if (error.taken) recordFailure(req, 'password');
        throw error;
      }
      const step = nextStep(person.id);
      const session = issue(req, res, step, person.id);
      note(req, 'member-joined', { person: person.name, personId: person.id });
      if (step === 'done') note(req, 'sign-in', { person: person.name, personId: person.id });
      return { step: step === 'done' ? null : step, ...session };
    },
    /** The address a request comes from, as sign-in limits see it. */
    clientOf,
    /** The member an entry of the activity record is about; nothing for the admin. */
    named,
    checkThrottle,
    addressOf: triesKey,
    isKnown: req => Boolean(knownDevice(req)),
    oidcFailure(req) {
      recordFailure(req, 'oidc');
    },
    oidcSuccess(req, res) {
      failures.delete(triesKey(req));
      const session = current(req);
      if (session) store.auth.delete(session.id);
      issue(req, res, 'done');
      note(req, 'sign-in', { method: 'oidc' });
      store.auth.prune();
    },
  };
}

/** Signs everyone out everywhere. Every browser is a stranger again too: a lost one keeps no head start on the limits. */
export function endEverySession(store) {
  store.auth.put('epoch', { value: (store.auth.get('epoch')?.value || 0) + 1 });
  for (const prefix of ['session:', 'device:', 'devices-of:']) store.auth.deletePrefix(prefix);
}

/** Removes the admin's authenticator so the next sign-in sets it up again (lost phone), and signs everyone out. */
export function resetTwoFactor(store) {
  store.activity?.record('two-factor-reset', { from: 'command line' });
  store.auth.delete('totp');
  endEverySession(store);
}
