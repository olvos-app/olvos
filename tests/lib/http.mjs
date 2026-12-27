// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { Readable } from 'node:stream';

/** Minimal request helper for the handler: JSON in, status/json/Set-Cookie out. */
export function client(handler) {
  return async (
    path,
    { host = 'olvos.example.com', body, cookie, ip = '10.0.0.2', headers: extra = {}, method } = {},
  ) => {
    const req = Readable.from(body === undefined ? [] : [JSON.stringify(body)]);
    Object.assign(req, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      url: path,
      headers: {
        host,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
        ...extra,
      },
      socket: { localPort: 5173, remoteAddress: ip },
    });
    let status = 200,
      text = '';
    const headers = {};
    await handler(req, {
      headersSent: false,
      setHeader(k, v) {
        headers[k.toLowerCase()] = v;
      },
      removeHeader(k) {
        delete headers[k.toLowerCase()];
      },
      writeHead(s, h) {
        status = s;
        Object.assign(headers, h || {});
      },
      end(chunk) {
        text = chunk ? String(chunk) : '';
      },
    });
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // not JSON
    }
    return {
      status,
      json,
      text,
      // The session's cookie; `cookies` has every one set (a known browser's too).
      cookie: [headers['set-cookie'] ?? []].flat().find(c => !c.startsWith('olvos_device=')),
      cookies: [headers['set-cookie'] ?? []].flat(),
      headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
    };
  };
}

/** The page asking the server on its own machine: `call('goals')` reads /api/goals, and a body makes it a POST. */
export const localClient = handler => (path, body, headers) =>
  client(handler)(`/api/${path}`, { body, headers, host: '127.0.0.1:5173', ip: '127.0.0.1' });
