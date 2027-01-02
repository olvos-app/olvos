// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Optional OIDC sign-in; transient PKCE attempts stay in memory, never in exports or backups.
import { constants, createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';

import { secureAuthUrl } from '../config.mjs';
import { readText } from '../lib/http.mjs';

const LIFETIME = 10 * 60_000;
const CACHE_MS = 5 * 60_000;
const MAX_BYTES = 256 * 1024;
const COOKIE = 'olvos_oidc';
const digest = value => createHash('sha256').update(value).digest('base64url');
const random = () => randomBytes(32).toString('base64url');
const equal = (left, right) =>
  typeof left === 'string' &&
  typeof right === 'string' &&
  timingSafeEqual(Buffer.from(digest(left)), Buffer.from(digest(right)));
const reject = reason => {
  throw new Error(reason);
};
// What a person (or someone posing as one) can get wrong. A provider that is down or answers badly is nobody's failed
// try, so it never pauses signing in.
const PERSONS_FAULT = new Set([
  'state',
  'nonce',
  'invalid_id_token',
  'invalid_algorithm',
  'unadvertised_algorithm',
  'signing_key',
  'invalid_signature',
  'issuer',
  'audience',
  'token_time',
  'subject',
  'identity_not_allowed',
]);

export function createOidc(config, auth, logger, { fetch: fetcher = globalThis.fetch, now = () => Date.now() } = {}) {
  if (!config.oidc) return null;
  const options = config.oidc;
  const callback = `${config.appUrl}/api/auth/oidc/callback`;
  const pending = new Map();
  const attempts = new Map();
  let globalAttempts = [];
  let discoveryCache, keysCache;

  const cookie = (token, maxAge) =>
    `${COOKIE}=${token}; Path=/api/auth/oidc; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${config.appUrl.startsWith('https:') ? '; Secure' : ''}`;
  const endpoint = value => {
    const url = secureAuthUrl(value, 'OIDC endpoint');
    if (url.protocol !== 'https:' && new URL(options.issuer).protocol !== 'http:') reject('insecure_endpoint');
    return url.href;
  };
  async function json(url, init = {}) {
    try {
      const response = await fetcher(endpoint(url), {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) reject('http_status');
      return JSON.parse(await readText(response, MAX_BYTES, 'response_too_large'));
    } catch (error) {
      if (['http_status', 'response_too_large'].includes(error.message)) throw error;
      reject('provider_response');
    }
  }
  async function discovery() {
    if (discoveryCache?.until > now()) return discoveryCache.value;
    const value = await json(`${options.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`);
    if (value.issuer !== options.issuer) reject('discovery_issuer');
    for (const field of ['authorization_endpoint', 'token_endpoint', 'jwks_uri']) endpoint(value[field]);
    if (!value.response_types_supported?.includes('code')) reject('authorization_code_unsupported');
    if (value.code_challenge_methods_supported && !value.code_challenge_methods_supported.includes('S256')) {
      reject('pkce_unsupported');
    }
    discoveryCache = { value, until: now() + CACHE_MS };
    return value;
  }
  async function keys(metadata, refresh = false) {
    if (!refresh && keysCache?.until > now() && keysCache.uri === metadata.jwks_uri) return keysCache.value;
    const value = await json(metadata.jwks_uri);
    if (!Array.isArray(value.keys)) reject('invalid_jwks');
    keysCache = { value: value.keys, uri: metadata.jwks_uri, until: now() + CACHE_MS };
    return value.keys;
  }
  async function validate(token, metadata, transaction) {
    if (typeof token !== 'string' || token.length > MAX_BYTES) reject('invalid_id_token');
    const parts = token.split('.');
    if (parts.length !== 3 || parts.some(part => !/^[A-Za-z0-9_-]+$/.test(part))) reject('invalid_id_token');
    let header, claims;
    try {
      header = JSON.parse(Buffer.from(parts[0], 'base64url'));
      claims = JSON.parse(Buffer.from(parts[1], 'base64url'));
    } catch {
      reject('invalid_id_token');
    }
    if (!['RS256', 'ES256', 'PS256'].includes(header.alg) || header.crit || header.b64 === false) {
      reject('invalid_algorithm');
    }
    if (!metadata.id_token_signing_alg_values_supported?.includes(header.alg)) reject('unadvertised_algorithm');
    const matches = list =>
      list.filter(
        key =>
          (header.kid === undefined || key.kid === header.kid) &&
          (!key.alg || key.alg === header.alg) &&
          (!key.use || key.use === 'sig') &&
          (!key.key_ops || key.key_ops.includes('verify')) &&
          (header.alg === 'ES256' ? key.kty === 'EC' && key.crv === 'P-256' : key.kty === 'RSA'),
      );
    let candidates = matches(await keys(metadata));
    if (!candidates.length && typeof header.kid === 'string') candidates = matches(await keys(metadata, true));
    if (candidates.length !== 1) reject('signing_key');
    let valid = false;
    try {
      const key = createPublicKey({ key: candidates[0], format: 'jwk' });
      if (header.alg !== 'ES256' && key.asymmetricKeyDetails.modulusLength < 2048) reject('weak_key');
      valid = verify(
        'sha256',
        Buffer.from(`${parts[0]}.${parts[1]}`),
        {
          key,
          ...(header.alg === 'ES256'
            ? { dsaEncoding: 'ieee-p1363' }
            : {
                padding: header.alg === 'PS256' ? constants.RSA_PKCS1_PSS_PADDING : constants.RSA_PKCS1_PADDING,
                ...(header.alg === 'PS256' ? { saltLength: 32 } : {}),
              }),
        },
        Buffer.from(parts[2], 'base64url'),
      );
    } catch {
      reject('invalid_signature');
    }
    if (!valid) reject('invalid_signature');
    if (claims.iss !== options.issuer) reject('issuer');
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (
      !audiences.length ||
      audiences.some(value => typeof value !== 'string') ||
      !audiences.includes(options.clientId) ||
      (audiences.length > 1 && claims.azp !== options.clientId) ||
      (claims.azp !== undefined && claims.azp !== options.clientId)
    ) {
      reject('audience');
    }
    const seconds = now() / 1000;
    if (
      !Number.isFinite(claims.exp) ||
      !Number.isFinite(claims.iat) ||
      claims.exp <= seconds - 60 ||
      claims.iat > seconds + 60 ||
      claims.iat > claims.exp ||
      (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > seconds + 60))
    ) {
      reject('token_time');
    }
    if (typeof claims.nonce !== 'string' || !equal(digest(claims.nonce), transaction.nonce)) reject('nonce');
    if (typeof claims.sub !== 'string' || !claims.sub) reject('subject');
    if (
      !options.allowed.includes(claims.sub) &&
      !(claims.email_verified === true && typeof claims.email === 'string' && options.allowed.includes(claims.email))
    ) {
      reject('identity_not_allowed');
    }
  }
  /** The sign-in this browser began here, by the cookie it was given; none for anyone else's request. */
  const begun = req => {
    const binding = String(req.headers.cookie || '')
      .split(';')
      .map(part => part.trim())
      .find(part => part.startsWith(`${COOKIE}=`))
      ?.slice(COOKIE.length + 1);
    const id = binding ? digest(binding) : '';
    return { id, transaction: pending.get(id) };
  };
  // Strangers together are slowed down; a browser that signed in here before, or is coming back from the sign-in it
  // began, never waits for them.
  function throttle(req) {
    auth.checkThrottle(req);
    const known = auth.isKnown(req) || Boolean(begun(req).transaction);
    const cutoff = now() - 60_000;
    for (const [client, record] of attempts) if (record.at <= cutoff) attempts.delete(client);
    globalAttempts = globalAttempts.filter(at => at > cutoff);
    const client = auth.addressOf(req);
    const record = attempts.get(client) || { at: now(), count: 0 };
    if (record.count >= 10 || (!known && globalAttempts.length >= 60)) reject('rate_limited');
    record.count++;
    attempts.set(client, record);
    if (!known) globalAttempts.push(now());
  }
  return {
    async handle(req, res, url) {
      let phase = 'start';
      // Only who began a sign-in here can fail one: any page can send a browser to the return address.
      let began = false;
      try {
        throttle(req);
        for (const [id, transaction] of pending) if (transaction.until <= now()) pending.delete(id);
        if (url.pathname.endsWith('/start')) {
          if (pending.size >= 1000 && !auth.isKnown(req)) reject('pending_limit');
          const metadata = await discovery();
          const binding = random(),
            state = random(),
            nonce = random(),
            verifier = random();
          pending.set(digest(binding), {
            state: digest(state),
            nonce: digest(nonce),
            verifier,
            until: now() + LIFETIME,
          });
          const target = new URL(metadata.authorization_endpoint);
          for (const [name, value] of Object.entries({
            client_id: options.clientId,
            redirect_uri: callback,
            response_type: 'code',
            response_mode: 'query',
            scope: 'openid email',
            state,
            nonce,
            code_challenge: digest(verifier),
            code_challenge_method: 'S256',
          })) {
            target.searchParams.set(name, value);
          }
          res.setHeader('Set-Cookie', cookie(binding, LIFETIME / 1000));
          res.writeHead(302, { Location: target.href });
        } else {
          phase = 'callback';
          const { id, transaction } = begun(req);
          began = Boolean(transaction);
          pending.delete(id);
          res.setHeader('Set-Cookie', cookie('', 0));
          if (
            !transaction ||
            transaction.until <= now() ||
            !equal(digest(url.searchParams.get('state') || ''), transaction.state) ||
            url.searchParams.getAll('state').length !== 1
          ) {
            reject('state');
          }
          const code = url.searchParams.get('code');
          if (
            !code ||
            code.length > 4096 ||
            url.searchParams.getAll('code').length !== 1 ||
            url.searchParams.has('error')
          ) {
            reject('authorization_response');
          }
          if (url.searchParams.has('iss') && url.searchParams.get('iss') !== options.issuer) {
            reject('authorization_issuer');
          }
          const metadata = await discovery();
          const methods = metadata.token_endpoint_auth_methods_supported || ['client_secret_basic'];
          const body = new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            redirect_uri: callback,
            code_verifier: transaction.verifier,
          });
          const headers = { 'content-type': 'application/x-www-form-urlencoded' };
          if (methods.includes('client_secret_basic')) {
            const encode = value => new URLSearchParams({ value }).toString().slice(6);
            headers.authorization = `Basic ${Buffer.from(`${encode(options.clientId)}:${encode(options.clientSecret)}`).toString('base64')}`;
          } else if (methods.includes('client_secret_post')) {
            body.set('client_id', options.clientId);
            body.set('client_secret', options.clientSecret);
          } else {
            reject('client_authentication');
          }
          const tokens = await json(metadata.token_endpoint, { method: 'POST', headers, body });
          await validate(tokens.id_token, metadata, transaction);
          auth.oidcSuccess(req, res);
          const sessionCookie = res.getHeader('Set-Cookie');
          res.setHeader('Set-Cookie', [cookie('', 0), ...[sessionCookie].flat()]);
          logger.info('signed_in', { method: 'oidc' });
          res.writeHead(302, { Location: '/' });
        }
      } catch (error) {
        if (began && PERSONS_FAULT.has(error.message)) auth.oidcFailure(req);
        const reasons = new Set([
          ...PERSONS_FAULT,
          'http_status',
          'response_too_large',
          'provider_response',
          'discovery_issuer',
          'authorization_code_unsupported',
          'pkce_unsupported',
          'invalid_jwks',
          'rate_limited',
          'pending_limit',
          'authorization_response',
          'authorization_issuer',
          'client_authentication',
        ]);
        logger.warn('oidc_failed', {
          phase,
          reason: reasons.has(error.message) ? error.message : 'invalid_provider_configuration',
        });
        res.setHeader('Set-Cookie', cookie('', 0));
        res.writeHead(302, { Location: '/?oidc=failed' });
      }
      res.end();
    },
  };
}
