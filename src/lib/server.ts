// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Where this app's server is and how a request says who is asking: relative requests and a cookie in the browser; in
// the phone app (VITE_APP=1), the typed server address and a kept session token, since a cookie can't reach it.

export { tidyAddress } from '../../shared/app/address.mjs';

/** Is this the build that runs inside the phone app? */
export const APP = import.meta.env.VITE_APP === '1';
/** Is this the website's live demo, whose server runs in the page (demo/)? */
export const DEMO = import.meta.env.VITE_DEMO === '1';
/** The API level this app understands; the server says its own before sign-in (server/access/auth.mjs). */
export const APP_API_LEVEL = 2;

// Not under the `olvos-` prefix: those keys go into backups, and these never may.
const ADDRESS = 'phone-app:server';
const SESSION = 'phone-app:session';

// The server address and session belong to this phone: never in a backup or on another device.
function kept(key: string) {
  try {
    return localStorage.getItem(key); // convention: allow storage
  } catch {
    return null;
  }
}
function keep(key: string, value: string | null) {
  try {
    if (value === null) {
      localStorage.removeItem(key); // convention: allow storage
    } else {
      localStorage.setItem(key, value); // convention: allow storage
    }
  } catch {
    // Storage refused: the app asks again next time.
  }
}

/** The server's address without a trailing slash; empty when the page and the server share one. */
export const serverAddress = () => (APP ? (kept(ADDRESS) ?? '') : '');
/** The full address of a path on the server, for example `/api/workspace`. */
export const serverUrl = (path: string) => `${serverAddress()}${path}`;

/** The phone app's server (a tidied address, see shared/app/address.mjs); naming another forgets the session. */
export function setServerAddress(address: string | null) {
  keep(ADDRESS, address);
  keep(SESSION, null);
}
/** The phone app's session token, kept on the phone after signing in. Never set in the browser. */
export const appToken = () => (APP ? kept(SESSION) : null);
export function setAppToken(token: string | null) {
  if (APP) keep(SESSION, token);
}
/** What a request carries to say who is asking: the app's token; nothing in the browser, where the cookie does it. */
export function authHeader(): Record<string, string> {
  const token = appToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}
