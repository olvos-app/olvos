// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A server's address as a person types it into the phone app, tidied into the one form the app keeps.

/** `https://host[:port]` (http only when typed so), or null; path, query and credentials are dropped. */
export function tidyAddress(typed) {
  const text = String(typed ?? '').trim();
  if (!text || /\s/.test(text)) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.hostname ? url.origin : null;
  } catch {
    return null;
  }
}
