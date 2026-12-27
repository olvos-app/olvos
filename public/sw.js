// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Lets Olvos open without a connection. Only the app's own files are kept on the device, never your data: nothing from
// /api is stored. The page always comes from the server first, so an update is never held back; files whose names
// carry their content's hash come from the device, since they never change.
/* global self, caches, fetch, URL, Request, Response */
const CACHE = 'olvos-app-v1';
const KEEP = 120;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event =>
  event.waitUntil(
    caches
      .keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim()),
  ),
);

async function keep(request, response) {
  if (!response.ok || response.type !== 'basic' || response.redirected) return;
  const cache = await caches.open(CACHE);
  await cache.put(request, response);
  // Older versions' files pile up: the oldest go first.
  const keys = await cache.keys();
  for (const old of keys.slice(0, Math.max(0, keys.length - KEEP))) await cache.delete(old);
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') {
    // The page: from the server; without a connection, the last one kept.
    event.respondWith(
      fetch(request)
        .then(response => {
          // Only the app's page is kept as the page: a file opened in a tab (a CSV, an icon) never takes its place.
          if (response.headers.get('content-type')?.startsWith('text/html')) {
            event.waitUntil(keep(new Request('/'), response.clone()));
          }
          return response;
        })
        .catch(async () => (await caches.match('/')) ?? Response.error()),
    );
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then(
        hit =>
          hit ??
          fetch(request).then(response => {
            event.waitUntil(keep(request, response.clone()));
            return response;
          }),
      ),
    );
    return;
  }
  // Icons, the manifest and the theme script: the server's when it answers, the kept copy when it doesn't.
  event.respondWith(
    fetch(request)
      .then(response => {
        event.waitUntil(keep(request, response.clone()));
        return response;
      })
      .catch(async () => (await caches.match(request)) ?? Response.error()),
  );
});
