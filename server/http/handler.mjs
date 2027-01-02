// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The HTTP pipeline: allowed hosts, sign-in, the household view, body limits, security headers and safe errors, then
// the endpoint the request names (server/endpoints/) or a file of the built app.
import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';

import { localDate } from '../../shared/core/period.mjs';
import { asViewer, viewerKey } from '../access/viewer.mjs';
import { hostAllowed } from '../config.mjs';
import { activityOf } from '../endpoints/activity.mjs';
import { endpointsFor } from '../endpoints/index.mjs';
import { fail } from '../lib/errors.mjs';
import { keptAs } from '../lib/kept.mjs';
import { answeredWithoutSignIn } from '../lib/nearby.mjs';
import { createFX } from '../markets/fx.mjs';
import { newsPicture } from '../markets/marketformats.mjs';
import { createLogger } from '../operations/log.mjs';
import { createMetrics, metricsAllowed } from '../operations/metrics.mjs';
import { createServices } from '../services.mjs';
import { createSources } from '../sources/sources.mjs';
import { readBody } from './body.mjs';
import { aboutKept, ADMIN_ONLY, CACHED_READS, CONNECTION_CHANGES, MEMBERS_READ_ONLY, ROUTES } from './routes.mjs';
import { serveFile } from './static.mjs';

const databaseBytes = dir => {
  try {
    return statSync(`${dir}/olvos.sqlite`).size;
  } catch {
    return 0;
  }
};
export const DEFAULT_CONFIG = {
  appUrl: null,
  password: '',
  logos: false,
  prices: false,
  allowedHosts: new Set(['127.0.0.1', 'localhost', '[::1]']),
};
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  // The microphone is for voice questions, on this page only and after consent; `()` would block it for good.
  'Permissions-Policy': 'camera=(), microphone=(self), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};
/** The failure codes the assistant sets for the page to put in words. */
const ASSISTANT_CODES = new Set(['refused', 'rate-limited', 'provider', 'unreachable', 'timeout', 'busy']);
// Programming errors (not user-facing validation messages) must not leak internals to the browser.
const isInternalError = error =>
  !error.status &&
  (error instanceof TypeError ||
    error instanceof ReferenceError ||
    error instanceof RangeError ||
    // A full disk or a damaged database is the server's trouble, not the person's.
    error.code === 'ERR_SQLITE_ERROR');
/** Sign-in routes that act on a complete session, and so belong to the person signed in. */
const SESSION_STEPS = new Set([
  '/api/auth/sessions',
  '/api/auth/sessions/revoke',
  '/api/auth/recovery-codes',
  '/api/auth/logout',
  '/api/auth/logout-everywhere',
  '/api/auth/invite',
]);
const bodyLimit = url =>
  url === '/api/backups/inspect' || url === '/api/backups/restore'
    ? 60_000_000
    : url.startsWith('/api/statements/') || url.startsWith('/api/import/') || url === '/api/receipts/read'
      ? 12_000_000
      : 4_000_000;

export function createHandler(
  store,
  vite = null,
  sources = createSources(store),
  fx = createFX(store),
  config = DEFAULT_CONFIG,
  {
    // eslint-disable-next-line no-console -- the default when no logger is given (tests watch it)
    logger = createLogger({ level: 'error', write: line => console.error(line) }),
    metrics: meter = createMetrics(),
    /** A request slower than this is logged at info with its route and duration, so slow routes show without debug logs. */
    slowMs = 250,
    /** Between two signs of life while the assistant is awaited: under the minute most proxies wait. */
    aliveMs = 20_000,
    ...options
  } = {},
) {
  const local = req => hostAllowed(config, req.headers.host);
  const services = createServices(store, { sources, fx, config, logger, meter, ...options });
  const { appUrl, assistant, auth, beneficiaries, household, live, logos, mcp, oidc, reads, rest, settings } = services;
  const { get, post } = endpointsFor(services);

  const signInActions = {
    '/api/auth/login': (req, res, input) => auth.login(req, res, input),
    '/api/auth/verify': (req, res, input) => auth.verify(req, res, input),
    '/api/auth/enroll': req => auth.enrollStart(req),
    '/api/auth/enroll/confirm': (req, res, input) => auth.enrollConfirm(req, res, input),
    '/api/auth/recovery-codes': req => auth.regenerateRecovery(req),
    '/api/auth/logout': (req, res) => auth.logout(req, res),
    '/api/auth/sessions/revoke': (req, _res, input) => auth.revokeSession(req, input),
    // Signing out every device ends everyone's sessions, so only the admin can; for anyone else it signs them out here.
    '/api/auth/logout-everywhere': (req, res) =>
      auth.allowed(req) && auth.isAdmin(req) ? auth.logoutEverywhere(req, res) : auth.logout(req, res),
    '/api/auth/invite': (req, _res, input) => auth.invite(req, input),
    '/api/auth/invite/accept': (req, res, input) => auth.acceptInvite(req, res, input),
  };
  const signInReads = ['status', 'sessions', 'oidc/start', 'oidc/callback'].map(name => `/api/auth/${name}`);
  // The route's fixed pattern, never a value from the request, so logs and metric labels hold no user data.
  const knownRoutes = new Set([
    ...Object.keys(ROUTES),
    ...Object.keys(post),
    ...Object.keys(signInActions),
    ...signInReads,
    '/api/release',
    '/healthz',
    '/readyz',
    '/metrics',
  ]);
  const routeOf = req => {
    const path = String(req.url).split('?')[0];
    if (knownRoutes.has(path)) return path;
    return path.startsWith('/api/') ? '/api/other' : 'static';
  };
  let toldWaitingAt = 0;
  const handle = async (req, res) => {
    const started = performance.now();
    const given = String(req.headers['x-request-id'] ?? '');
    const requestId = /^[\w-]{8,64}$/.test(given) ? given : randomUUID();
    res.setHeader('X-Request-Id', requestId);
    res.once?.('finish', () => {
      const route = routeOf(req);
      const ms = Math.round(performance.now() - started);
      meter.request({ method: req.method, route, status: res.statusCode, seconds: ms / 1000 });
      // A wrong password or code, each time; that someone is asked to wait, at most once a minute.
      let refused = route === '/api/auth/login' && [400, 401, 403].includes(res.statusCode);
      if (route === '/api/auth/login' && res.statusCode === 429 && Date.now() - toldWaitingAt > 60_000) {
        toldWaitingAt = Date.now();
        refused = true;
      }
      const fields = { requestId, method: req.method, route, status: res.statusCode, ms };
      if (res.statusCode >= 500) logger.error('request', fields);
      else if (refused) logger.warn('sign_in_refused', fields);
      else if (ms >= slowMs) logger.info('slow_request', fields);
      else logger.debug('request', fields);
    });
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    try {
      const url = new URL(req.url || '/', 'http://local');
      // The only route reachable through a public tunnel: the bank's redirect back after sign-in, by GET or (with
      // response_mode=form_post) POST.
      if ((req.method === 'GET' || req.method === 'POST') && url.pathname === '/api/sources/callback') {
        const configured = settings().redirectUrl ? new URL(settings().redirectUrl).host : null;
        if (!local(req) && req.headers.host !== configured) {
          res.writeHead(403);
          res.end('Not found');
          return;
        }
        const query = Object.fromEntries(url.searchParams);
        if (req.method === 'POST' && req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')) {
          const form = await readBody(req, 16_384);
          Object.assign(query, Object.fromEntries(new URLSearchParams(form)));
        }
        const result = await sources.callback(query);
        // Only that it failed: the reason is the connection's own, and an address is kept in browser history and logs.
        const params = new URLSearchParams(
          result.error ? { error: 'sign-in', connection: result.connectionId } : { connected: result.connectionId },
        );
        res.writeHead(302, { Location: `${appUrl(req)}/#/sources?${params}` });
        res.end();
        return;
      }
      // Liveness for Docker and hosting platforms, whose checks use internal addresses. Reveals nothing.
      if (url.pathname === '/healthz') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('ok');
        return;
      }
      // Readiness: can this server read its database? Reveals nothing beyond yes or no.
      if (url.pathname === '/readyz') {
        let ready = true;
        try {
          store.transactions.count();
        } catch (error) {
          ready = false;
          logger.error('not_ready', { error });
        }
        res.writeHead(ready ? 200 : 503, { 'Content-Type': 'text/plain' });
        res.end(ready ? 'ok' : 'unavailable');
        return;
      }
      // Off unless a token is set, and the token is checked here, so it works from a scraper on another host.
      if (url.pathname === '/metrics') {
        if (!config.metricsToken) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        if (!metricsAllowed(config.metricsToken, req.headers.authorization)) {
          res.writeHead(401, { 'WWW-Authenticate': 'Bearer' });
          res.end('Unauthorized');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(
          meter.render({
            olvos_database_bytes: { help: 'Size of the database file.', value: databaseBytes(config.dataDir) },
            olvos_memory_rss_bytes: { help: 'Memory held by the server.', value: process.memoryUsage().rss },
            olvos_sources_connected: { help: 'Connected sources.', value: store.sources.list().length },
          }),
        );
        return;
      }
      // With no sign-in, only this machine is answered. A name in the request proves nothing about where it is from.
      if (config.openToNetwork && !answeredWithoutSignIn(req.socket?.remoteAddress)) {
        logger.warn('refused_without_sign_in', { requestId });
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Olvos answers only the computer it runs on until you set OLVOS_URL and OLVOS_PASSWORD.');
        return;
      }
      // Anything addressed to another hostname (e.g. a public tunnel) is refused, including the app itself.
      if (!local(req)) {
        res.writeHead(403);
        res.end('Not found');
        return;
      }
      if (url.pathname === '/mcp') {
        await mcp.handle(req, res);
        return;
      }
      // The REST API passes the same hostname gate as MCP, then authenticates by bearer token only.
      if (url.pathname === '/api/v1' || url.pathname.startsWith('/api/v1/')) {
        rest.handle(req, res, url);
        return;
      }
      if (url.pathname.startsWith('/api/')) {
        const host = req.headers.host;
        const origin = req.headers.origin;
        // Pages from anywhere else are refused, but for the phone app's own screens where people sign in here: those
        // are answered by name, and only ever with a session token they send themselves, never a cookie.
        const app = Boolean(host) && auth.fromApp(req);
        // The phone app asking a server with sign-in off: it is told only that, so it can say what to change, and
        // nothing else is answered.
        if (
          host &&
          !app &&
          auth.appOrigin(req) &&
          url.pathname === '/api/auth/status' &&
          ['GET', 'OPTIONS'].includes(req.method)
        ) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
          if (req.method === 'OPTIONS') {
            res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '600' });
            res.end();
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ enabled: false, apiLevel: auth.status(req).apiLevel }));
          return;
        }
        if (!host || (origin && !app && ![`http://${host}`, `https://${host}`].includes(origin))) {
          res.writeHead(403);
          res.end('Local requests only');
          return;
        }
        // A page elsewhere can't read an answer, but could tell from a picture or script whether there was one. Following a
        // link, or coming back from a sign-in, is someone's own doing.
        if (
          !app &&
          ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']) &&
          req.headers['sec-fetch-mode'] !== 'navigate'
        ) {
          res.writeHead(403);
          res.end('Local requests only');
          return;
        }
        if (app) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
          if (req.method === 'OPTIONS') {
            res.writeHead(204, {
              'Access-Control-Allow-Methods': 'GET, POST',
              'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, X-Olvos-View',
              'Access-Control-Max-Age': '600',
            });
            res.end();
            return;
          }
        }
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        // A beneficiary's release code (docs/beneficiaries.md): the one other route reachable without a session. It
        // starts a wait the admin is told about, or reads the summary once that has passed; tries are rate limited.
        if (url.pathname === '/api/release') {
          if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json')) {
            res.writeHead(404);
            res.end('{}');
            return;
          }
          const body = await readBody(req, 1024);
          const input = body ? JSON.parse(body) : {};
          const asked = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
          res.end(JSON.stringify(await beneficiaries.request(asked, auth.clientOf(req))));
          return;
        }
        // A tab still open for someone who was signed in here before: nothing is read or changed for it.
        const otherPerson = () => {
          const meant = req.headers['x-olvos-person'];
          if (meant === undefined || !auth.enabled || meant === auth.personOf(req)) return false;
          res.writeHead(409);
          res.end(
            JSON.stringify({ error: 'Someone else is signed in now. Reload the page.', data: { reason: 'person' } }),
          );
          return true;
        };
        // Sign-in endpoints are the only other API reachable without a session.
        if (url.pathname.startsWith('/api/auth/')) {
          // What acts on a signed-in session (its devices, codes, invites, signing out) is the same person's or nothing.
          if (SESSION_STEPS.has(url.pathname) && auth.allowed(req) && otherPerson()) return;
          if (
            oidc &&
            req.method === 'GET' &&
            ['/api/auth/oidc/start', '/api/auth/oidc/callback'].includes(url.pathname)
          ) {
            await oidc.handle(req, res, url);
            return;
          }
          if (req.method === 'GET' && url.pathname === '/api/auth/status') {
            // Someone opening Olvos: an inactivity start for their beneficiaries counts from here.
            if (auth.enabled && auth.allowed(req)) beneficiaries.seen(auth.personOf(req));
            res.end(JSON.stringify(auth.status(req)));
            return;
          }
          if (req.method === 'GET' && url.pathname === '/api/auth/sessions') {
            res.end(JSON.stringify(auth.sessions(req)));
            return;
          }
          const action = signInActions[url.pathname];
          if (req.method !== 'POST' || !action || !req.headers['content-type']?.startsWith('application/json')) {
            res.writeHead(404);
            res.end('{}');
            return;
          }
          const body = await readBody(req, 4096);
          res.end(JSON.stringify(await action(req, res, body ? JSON.parse(body) : {})));
          return;
        }
        if (!auth.allowed(req)) {
          res.writeHead(401);
          res.end(JSON.stringify({ error: 'Sign in to continue.', signIn: true }));
          return;
        }
        if (otherPerson()) return;
        // Everything below answers for this person (server/access/viewer.mjs): a member sees their own and joint accounts; the
        // admin sees the whole household unless they ask for their own view.
        const viewer = {
          id: auth.personOf(req),
          role: auth.isAdmin(req) ? 'admin' : 'member',
          mode: req.headers['x-olvos-view'] === 'me' ? 'me' : 'household',
        };
        return await asViewer(viewer, async () => {
          // Admin-only routes and household-wide writes (server/http/routes.mjs) are refused plainly to members.
          if (
            !auth.isAdmin(req) &&
            (ADMIN_ONLY.has(url.pathname) || (req.method === 'POST' && MEMBERS_READ_ONLY.has(url.pathname)))
          ) {
            res.writeHead(403);
            res.end(JSON.stringify({ error: 'Only the household’s admin can do this.' }));
            return;
          }
          const about = aboutKept(url.pathname);
          if (about) (keptAs(about)?.apart ? store.auth : store.cache).mustRead(about);
          if (url.pathname === '/api/household' && req.method === 'GET') {
            res.end(JSON.stringify(household()));
            return;
          }
          if (['/api/mcp/tokens', '/api/access-tokens'].includes(url.pathname)) {
            if (req.method !== 'GET') {
              res.writeHead(405);
              res.end('{}');
              return;
            }
            res.end(
              JSON.stringify({
                enabled: config.mcp === true,
                apiEnabled: config.api === true,
                // The tokens read everything and are the admin's: a member sees none of them.
                tokens: auth.isAdmin(req) ? mcp.tokens.list() : [],
              }),
            );
            return;
          }
          if (
            [
              '/api/mcp/tokens/create',
              '/api/mcp/tokens/revoke',
              '/api/access-tokens/create',
              '/api/access-tokens/revoke',
            ].includes(url.pathname)
          ) {
            if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json')) {
              res.writeHead(405);
              res.end('{}');
              return;
            }
            const body = await readBody(req, 4096);
            const input = body ? JSON.parse(body) : {};
            res.end(
              JSON.stringify(url.pathname.endsWith('/create') ? mcp.tokens.create(input) : mcp.tokens.revoke(input)),
            );
            return;
          }
          // A long-lived stream of a coin's live price (server-sent events), not a JSON reply.
          if (req.method === 'GET' && url.pathname === '/api/markets/live') {
            live.stream(req, res, url.searchParams.get('symbol'), viewer.id);
            return;
          }
          if (req.method === 'GET') {
            if (url.pathname === '/api/logo') {
              // Image addresses are only fetched when this workspace's own records hold them (no open fetch proxy).
              const urlLogo = url.searchParams.get('type') === 'url';
              const known = !urlLogo || logos.given(url.searchParams.get('id'));
              // A story's picture: only from the price service's own image host, and never kept in the database.
              const story = url.searchParams.get('type') === 'story';
              const logo = story
                ? newsPicture(url.searchParams.get('id'))
                  ? await logos.picture(url.searchParams.get('id'))
                  : null
                : !known
                  ? null
                  : await logos.get(url.searchParams.get('type'), url.searchParams.get('id'), {
                      isin: url.searchParams.get('isin'),
                      exchange: url.searchParams.get('exchange'),
                    });
              res.removeHeader('Content-Type');
              if (!logo) {
                res.writeHead(404, { 'Cache-Control': 'no-store' }); // a logo may appear later; don't let the browser remember the miss
                res.end();
                return;
              }
              res.writeHead(200, {
                'Content-Type': logo.type,
                'Cache-Control': 'private, max-age=604800',
                'Content-Security-Policy': "default-src 'none'",
              });
              res.end(logo.bytes);
              return;
            }
            const route = get[url.pathname];
            if (!route) {
              res.writeHead(404);
              res.end('{}');
              return;
            }
            res.end(JSON.stringify(await route(url.searchParams, req)));
            return;
          }
          if (req.method !== 'POST') {
            res.writeHead(405);
            res.end('{}');
            return;
          }
          if (!req.headers['content-type']?.startsWith('application/json')) throw Error('JSON content type required.');
          // Nothing is read for an address that doesn't exist.
          const handler = post[url.pathname];
          if (!handler) {
            res.writeHead(404);
            res.end('{}');
            return;
          }
          const body = await readBody(req, bodyLimit(url.pathname));
          // A question to the assistant can be answered as it's written: one JSON object per line, progress first
          // ({ type: 'tool' | 'text' }), then { type: 'done', threadId, reply } or { type: 'error', error }.
          if (url.pathname === '/api/assistant/ask' && req.headers.accept?.includes('application/x-ndjson')) {
            const input = JSON.parse(body);
            res.writeHead(200, {
              'Content-Type': 'application/x-ndjson; charset=utf-8',
              'Cache-Control': 'no-store',
              'X-Accel-Buffering': 'no',
            });
            const write = event => {
              if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(event)}\n`);
            };
            // Stop pressed (the page cancels its request) or the page closed: the answer stops, what was written is kept.
            const stop = new AbortController();
            // An empty line now and then, which the page skips: a proxy closes a connection that says nothing while a slow
            // model thinks.
            const alive = setInterval(() => !res.writableEnded && !res.destroyed && res.write('\n'), aliveMs);
            res.on('close', () => {
              clearInterval(alive);
              if (!res.writableFinished) stop.abort();
            });
            try {
              write({ type: 'done', ...(await assistant.ask(input, event => write(event), stop.signal)) });
            } catch (error) {
              const internal = isInternalError(error);
              if (internal) {
                logger.error('request_failed', { requestId, method: req.method, route: routeOf(req), error });
              }
              write({
                type: 'error',
                error: internal ? `Something went wrong on the server. Reference: ${requestId}` : error.message,
                // Only the assistant's own codes, and the provider's (cleaned) words with its own, so the page can say
                // it in the person's language; a library's code or property never reaches it.
                ...(!internal && ASSISTANT_CODES.has(error.code) ? { code: error.code } : {}),
                ...(!internal && error.code === 'provider' && typeof error.detail === 'string'
                  ? { detail: error.detail }
                  : {}),
              });
            }
            res.end();
            return;
          }
          const respond = async () => {
            const input = JSON.parse(body);
            // A member changes only connections they made; a new one is always theirs.
            if (viewer.role === 'member' && CONNECTION_CHANGES.has(url.pathname) && input?.connectionId !== undefined) {
              if (store.sources.get(String(input.connectionId))?.person !== viewer.id) {
                throw fail('Only the person who connected this source can change it.', 403);
              }
            }
            // Read before the action: a removed source no longer has a name afterwards.
            const event = activityOf(store, url.pathname, input);
            const result = await handler(input, req);
            if (event) {
              store.activity.record(event.kind, {
                from: auth.clientOf(req),
                ...auth.named(viewer.id),
                ...event.detail,
              });
            }
            return JSON.stringify(result);
          };
          res.end(
            CACHED_READS.has(url.pathname)
              ? await reads.run(`${viewerKey()}\n${url.pathname}\n${localDate()}\n${body}`, respond)
              : await respond(),
          );
        });
      }
      if (vite) {
        vite.middlewares(req, res);
        return;
      }
      serveFile(req, res, url.pathname);
    } catch (error) {
      const internal = isInternalError(error);
      if (internal) logger.error('request_failed', { requestId, method: req.method, route: routeOf(req), error });
      if (!res.headersSent) res.writeHead(internal ? 500 : error.status || 400, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify(
          internal
            ? { error: `Something went wrong on the server. Reference: ${requestId}`, requestId }
            : { error: error.message, ...(error.data ? { data: error.data } : {}) },
        ),
      );
    }
  };
  // Background work started by server/index.mjs (not in tests): source syncs on a timer, describing held instruments
  // from market data providers, and the news and signals the alerts read.
  handle.scheduler = services.scheduler;
  handle.signalChat = services.signalChat;
  handle.describeHoldings = services.describeHoldings;
  handle.readNews = services.readNews;
  handle.readSignals = services.readSignals;
  return handle;
}
