// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The website's live demo: the app beside its real server, which runs in a worker of the visitor's own browser. Each
// visit starts from the sample data, kept in memory only, so nothing is sent anywhere and a reload starts afresh.
import './storage.mjs';

import { stopIfExpired } from './expired';
import { showPanel } from './panel';

interface Answer {
  id: number;
  status: number;
  headers: Record<string, string>;
  body: Blob;
}

const server = new Worker(new URL('./server.mjs', import.meta.url), { type: 'module' });
const waiting = new Map<number, (answer: Answer) => void>();
let last = 0;
server.onmessage = ({ data }: MessageEvent<Answer>) => {
  waiting.get(data.id)?.(data);
  waiting.delete(data.id);
};

const fromNetwork = window.fetch.bind(window);

// The sample's logos are files of the demo itself (`npm run screenshots -- logos` saves them), so no service is asked.
const LOGOS = import.meta.glob<string>('./logos/*.webp', { eager: true, query: '?url&no-inline', import: 'default' });
function logo(asked: URLSearchParams) {
  const id = asked.get('id') ?? '';
  const name = asked.get('type') === 'domain' && URL.canParse(id) ? new URL(id).hostname.replace(/^www\./, '') : id;
  const file = LOGOS[`./logos/${name.toLowerCase()}.webp`];
  return file ? fromNetwork(file) : new Response(null, { status: 404 });
}

window.fetch = async (input, options = {}) => {
  const url = new URL(input instanceof Request ? input.url : input, window.location.href);
  if (!url.pathname.startsWith('/api/')) return fromNetwork(input, options);
  if (url.pathname === '/api/logo') return logo(url.searchParams);
  const id = ++last;
  const answer = await new Promise<Answer>(resolve => {
    waiting.set(id, resolve);
    server.postMessage({
      id,
      method: options.method ?? 'GET',
      url: url.pathname + url.search,
      headers: Object.fromEntries(new Headers(options.headers)),
      body: options.body,
    });
  });
  const empty = answer.status === 204 || answer.status === 304;
  return new Response(empty ? null : answer.body, { status: answer.status, headers: answer.headers });
};

if (!stopIfExpired()) {
  await import('../src/main');
  showPanel();
}
