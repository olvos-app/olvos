// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reading outside answers safely: a body is read piece by piece and given up on past its limit, so an oversized or
// endless answer is never held whole in memory.
import { UA } from '../operations/useragent.mjs';

/**
 * The response's text, or a throw of `Error(message)` once it passes `limit` bytes.
 * @param {Response} response
 * @param {number} limit bytes
 * @param {string} [message]
 */
export async function readText(response, limit, message = 'Response too large.') {
  return (await readBytes(response, limit, message)).toString('utf8');
}

/**
 * The response's bytes, or a throw of `Error(message)` once it passes `limit` bytes. A stand-in response without a
 * stream (as tests use) is read whole and then measured.
 * @param {Response} response
 * @param {number} limit bytes
 * @param {string} [message]
 */
export async function readBytes(response, limit, message = 'Response too large.') {
  if (Number(response.headers?.get?.('content-length')) > limit) {
    await response.body?.cancel?.().catch(() => {});
    throw Error(message);
  }
  const reader = response.body?.getReader?.();
  if (!reader) {
    const whole = typeof response.arrayBuffer === 'function' ? response.arrayBuffer() : (response.text?.() ?? '');
    const bytes = Buffer.from(await whole);
    if (bytes.byteLength > limit) throw Error(message);
    return bytes;
  }
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw Error(message);
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  } finally {
    await reader.cancel().catch(() => {});
  }
}

/**
 * An outside service's JSON answer. A refusal, an oversized body or one that isn't JSON throws a message safe to keep
 * and show, never the reply's own text, with the answer's HTTP `status`; an unreachable service throws fetch's own error.
 * @param {typeof fetch} fetchImpl
 * @param {string} url
 * @param {{ headers?: Record<string, string>, limit: number, timeout?: number }} options `limit` in bytes, `timeout` in ms
 */
export async function getJSON(fetchImpl, url, { headers = {}, limit, timeout = 8000 }) {
  const r = await fetchImpl(url, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
    headers: { Accept: 'application/json', 'User-Agent': UA, ...headers },
  });
  const refused = message => Object.assign(Error(message), { status: r.status });
  if (r.status === 401 || r.status === 403) throw refused('The key was refused.');
  if (r.status === 402 || r.status === 429) throw refused('Rate limit reached.');
  if (!r.ok) throw refused(`Unavailable (${r.status}).`);
  const text = await readText(r, limit, 'Unexpected answer.');
  try {
    return JSON.parse(text);
  } catch {
    throw refused('Unexpected answer.'); // the parser's own error quotes the reply
  }
}
