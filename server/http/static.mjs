// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The built app's files: content types, the page's content security policy, caching and compression.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { brotliCompressSync, constants as zlib, gzipSync } from 'node:zlib';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.csv': 'text/csv',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};
// The built app loads only its own scripts; inline styles are used by charts and layout.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "font-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ');
// Text files are compressed once per version on disk and kept (a rebuild is seen without a restart). Fonts and images
// are already compressed.
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.svg', '.webmanifest']);
const compressedFiles = new Map();
/** The compression to answer with: what the browser accepts most (Brotli on a tie), never one it refuses with q=0. */
function encodingFor(header) {
  const accepted = new Map(
    String(header ?? '')
      .toLowerCase()
      .split(',')
      .map(part => {
        const [name, ...params] = part.split(';').map(text => text.trim());
        const q = params.find(param => /^q\s*=/.test(param));
        const quality = q ? Number(q.split('=')[1]) : 1;
        return [name, quality >= 0 && quality <= 1 ? quality : 0];
      }),
  );
  const of = name => accepted.get(name) ?? accepted.get('*') ?? 0;
  const best = of('gzip') > of('br') ? 'gzip' : 'br';
  // Sent as it is when the browser prefers that outright.
  return of(best) > 0 && of(best) >= (accepted.get('identity') ?? 0) ? best : null;
}
export function compressed(file, req, res) {
  const encoding = encodingFor(req.headers['accept-encoding']);
  if (!COMPRESSIBLE.has(extname(file))) return readFileSync(file);
  res.setHeader('Vary', 'Accept-Encoding');
  if (!encoding) return readFileSync(file);
  // By the file itself: some disks open it under many spellings of its name.
  const { dev, ino, size, mtimeMs } = statSync(file);
  const key = `${encoding}:${dev}:${ino}:${size}:${mtimeMs}`;
  if (!compressedFiles.has(key)) {
    const bytes = readFileSync(file);
    compressedFiles.set(
      key,
      encoding === 'br' ? brotliCompressSync(bytes, { params: { [zlib.BROTLI_PARAM_QUALITY]: 9 } }) : gzipSync(bytes),
    );
  }
  res.setHeader('Content-Encoding', encoding);
  return compressedFiles.get(key);
}

const tags = new Map();
/** A weak tag from the file's contents, worked out once per version on disk. */
function tagOf(file) {
  const { dev, ino, size, mtimeMs } = statSync(file);
  const key = `${dev}:${ino}:${size}:${mtimeMs}`;
  if (!tags.has(key)) {
    tags.set(key, `W/"${createHash('sha256').update(readFileSync(file)).digest('base64url').slice(0, 22)}"`);
  }
  return tags.get(key);
}

/** Answers with a file of the built app, or the app itself for any address that isn't a file (the app routes it). */
export function serveFile(req, res, pathname) {
  const path = resolve('dist', `.${decodeURIComponent(pathname)}`);
  if (!path.startsWith(`${resolve('dist')}/`) && path !== resolve('dist')) {
    res.writeHead(403);
    res.end();
    return;
  }
  const file = existsSync(path) && extname(path) ? path : resolve('dist/index.html');
  res.setHeader('Content-Type', MIME[extname(file)] || 'application/octet-stream');
  const html = extname(file) === '.html';
  if (html) res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  if (html || file === resolve('dist/sw.js')) {
    // Checked on every visit (the page, and the service worker for a new release): unchanged, it is answered with
    // "not modified" and no body. The tag is a hash of the contents, so a release (a new server process) is never
    // mistaken for the last one, even where a build resets file times.
    const tag = tagOf(file);
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('ETag', tag);
    res.setHeader('Vary', 'Accept-Encoding');
    if (
      String(req.headers['if-none-match'] ?? '')
        .split(',')
        .some(given => given.trim() === tag)
    ) {
      res.writeHead(304);
      res.end();
      return;
    }
  } else if (file.includes(`${resolve('dist/assets')}/`)) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); // content-hashed file names
  }
  res.end(compressed(file, req, res));
}
