// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reading what a request sends, in one place: a limit in bytes, and the text put together whole.
import { fail } from '../lib/errors.mjs';

/**
 * The request's body as text, refused as soon as it passes `limit` bytes. Pieces are joined before decoding, so a
 * character split across two pieces still reads as one.
 */
export async function readBody(req, limit) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    const piece = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    bytes += piece.length;
    if (bytes > limit) throw fail('Request exceeds the supported size limit.', 413);
    chunks.push(piece);
  }
  return Buffer.concat(chunks).toString('utf8');
}
