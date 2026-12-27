// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Hash routes, #/<page>[/<sub>][?params], so every view can be bookmarked; pages and their subs come from pages.mjs.
import { PAGES } from './pages.mjs';

const slugs = PAGES.map(page => page.slug);
// Addresses that lead to another page, so saved bookmarks keep working.
const aliases = { transactions: 'cash-flow' };
const withSub = PAGES.filter(page => page.sub).map(page => page.slug);

/** A part of an address as written, or null when it can't be decoded (a broken bookmark such as "%E0%A4%A"). */
const decoded = text => {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
};

export function routeFromHash(hash) {
  const [path, search = ''] = String(hash).replace(/^#\/?/, '').split('?');
  const [slug = '', sub = ''] = path.split('/');
  const known = slugs.includes(slug) || Object.hasOwn(aliases, slug);
  const page = slugs.includes(slug) ? slug : Object.hasOwn(aliases, slug) ? aliases[slug] : 'overview';
  // A sub that can't be read leads to the page itself instead of stopping the app. An unknown page is `missing`: the
  // app says so, with the way back to Overview.
  return {
    page,
    missing: Boolean(slug) && !known,
    sub: withSub.includes(page) ? (decoded(sub) ?? '') : '',
    params: Object.fromEntries(new URLSearchParams(search)),
  };
}

export function hashFor(page, sub = '', params = {}) {
  const search = new URLSearchParams(params).toString();
  return `#/${slugs.includes(page) ? page : 'overview'}${sub ? `/${encodeURIComponent(sub)}` : ''}${search ? `?${search}` : ''}`;
}
