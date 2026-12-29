// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Each picture's width and height, read from the files as the site is built, so the page keeps their place while they load.
import { readdirSync, readFileSync } from 'node:fs';
import { URL } from 'node:url';

const FOLDER = new URL('./shots/', import.meta.url);

/** A WebP names its size in its first chunk: 24 bits, less one, in the extended format, else 14 bits. */
export function sizeOf(file) {
  const kind = file.toString('latin1', 12, 16);
  if (kind === 'VP8X') return [file.readUIntLE(24, 3) + 1, file.readUIntLE(27, 3) + 1];
  if (kind === 'VP8 ') return [file.readUInt16LE(26) & 0x3fff, file.readUInt16LE(28) & 0x3fff];
  throw Error('Not a WebP picture this page can measure.');
}

export default {
  watch: ['./shots/*.webp'],
  load: () =>
    Object.fromEntries(
      readdirSync(FOLDER)
        .filter(name => name.endsWith('.webp'))
        .map(name => [name.slice(0, -5), sizeOf(readFileSync(new URL(name, FOLDER)))]),
    ),
};
