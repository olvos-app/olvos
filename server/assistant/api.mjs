// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Opt-in bearer-only REST transport over the same saved read projections as MCP.
import { createAccessTokens } from '../access/accesstokens.mjs';
import { hostAllowed, signInConfigured } from '../config.mjs';
import { createReadTools } from './readtools.mjs';

export const API_MAX_BYTES = 128 * 1024;

export function createApi(store, config, tools = createReadTools(store)) {
  const tokens = createAccessTokens(store);
  const routes = tools.list.map(tool => ({ path: `/api/v1/${tool.name.replaceAll('_', '-')}`, ...tool }));
  function handle(req, res, url = new URL(req.url, 'http://local')) {
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    const error = (status, code, message) => send(status, { error: { code, message } });
    if (!config.api) return error(404, 'disabled', 'REST API is disabled.');
    if (
      !signInConfigured(config) &&
      (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket?.remoteAddress) || config.trustProxy)
    ) {
      return error(403, 'forbidden', 'REST API requires sign-in outside loopback.');
    }
    if (!hostAllowed(config, req.headers.host)) return error(403, 'forbidden', 'Host refused.');
    if (
      req.headers.origin &&
      ![`http://${req.headers.host}`, `https://${req.headers.host}`].includes(req.headers.origin)
    ) {
      return error(403, 'forbidden', 'Origin refused.');
    }
    try {
      const token = tokens.authorize(req.headers.authorization, 'read');
      if (!token) {
        res.setHeader('WWW-Authenticate', 'Bearer realm="Olvos API"');
        return error(401, 'unauthorized', 'A valid bearer token with read scope is required.');
      }
      if (token.limited) {
        res.setHeader('Retry-After', '60');
        return error(429, 'rate_limited', 'Access token rate limit exceeded.');
      }
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        return error(405, 'method_not_allowed', 'Use GET; this API is read-only.');
      }
      const route = routes.find(route => route.path === url.pathname);
      if (!route) return error(404, 'not_found', 'Endpoint not found.');
      const input = {};
      for (const [key, value] of url.searchParams) {
        const field = route.inputSchema.properties[key];
        if (
          !Object.hasOwn(route.inputSchema.properties, key) ||
          Object.hasOwn(input, key) ||
          (field.type === 'integer' && !/^\d+$/.test(value))
        ) {
          return error(400, 'invalid_parameters', 'Invalid query parameters.');
        }
        input[key] = field.type === 'integer' ? Number(value) : value;
      }
      const { currency, unknown, ...data } = tools.call(route.name, input);
      const body = { data, unknown, meta: { currency, asOf: new Date().toISOString() } };
      if (Buffer.byteLength(JSON.stringify(body)) > API_MAX_BYTES) {
        return error(413, 'response_too_large', 'Response exceeds the size limit. Narrow the date range or limit.');
      }
      store.activity.record('api_read', { route: route.path, name: token.name });
      return send(200, body);
    } catch (failure) {
      return failure.status === 400
        ? error(400, 'invalid_parameters', 'Invalid query parameters.')
        : error(500, 'internal_error', 'Unable to answer this request.');
    }
  }
  return { routes, handle };
}
