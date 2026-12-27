// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Builds a fake provider `fetch` for connector fixtures: routes by "METHOD host/path" (or path only),
// rejects requests that fail `authorized`, and records calls for assertions. Synthetic data only.
import { createHash, createHmac } from 'node:crypto';

export function fakeApi(routes, authorized = () => true) {
  const calls = [];
  async function fetch(url, options = {}) {
    const u = new URL(url);
    const method = (options.method || 'GET').toUpperCase();
    calls.push({ method, url: u, headers: options.headers || {}, body: options.body });
    const route = routes[`${method} ${u.host}${u.pathname}`] ?? routes[`${method} ${u.pathname}`] ?? routes[u.pathname];
    if (route === undefined) return new Response(JSON.stringify({ error: 'not found' }), { status: 404 });
    if (route.public !== true && !authorized(options.headers || {}, u, options)) {
      return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
    }
    const body = typeof route === 'function' ? await route(u, options) : route.public === true ? route.body : route;
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
  return { fetch, calls };
}
// Fixtures work a signature out from the request they were sent, by the provider's documented rule. They don't use the
// connectors' own signing helpers, which would share a mistake with the code under test.
export const mac = (algorithm, secret, message, encoding = 'hex') =>
  createHmac(algorithm, secret).update(message).digest(encoding);
export const digest = (algorithm, data, encoding) => createHash(algorithm).update(data).digest(encoding);
export const pub = body => ({ public: true, body });
/** The same provider with one text of its answers changed. */
export const altered = (fetch, from, to) => async (url, options) => {
  const answer = await fetch(url, options);
  return new Response((await answer.text()).replaceAll(from, to), { status: answer.status });
};
