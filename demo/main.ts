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
window.fetch = async (input, options = {}) => {
  const url = new URL(input instanceof Request ? input.url : input, window.location.href);
  if (!url.pathname.startsWith('/api/')) return fromNetwork(input, options);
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
