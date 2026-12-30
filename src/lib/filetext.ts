// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The text of a file someone chose.

// The most common letters of each alphabet, capital and small, as its Windows encoding writes them.
const GREEK = new Set([0xc1, 0xe1, 0xc5, 0xe5, 0xc9, 0xe9, 0xcf, 0xef, 0xd3, 0xf3, 0xd4, 0xf4]); // α ε ι ο σ τ
const CYRILLIC = new Set([0xc0, 0xe0, 0xc5, 0xe5, 0xc8, 0xe8, 0xce, 0xee, 0xd1, 0xf1, 0xd2, 0xf2]); // а е и о с т

/**
 * How a file that isn't UTF-8 is written. Latin text has an accented letter here and there; Greek and Cyrillic words are
 * made of nothing else, so most of their bytes stand beside another one. Anything else is read as Western European.
 */
function olderEncoding(bytes: Uint8Array) {
  const isLetter = (byte: number | undefined) => byte !== undefined && byte >= 0xc0;
  let letters = 0;
  let together = 0;
  let greek = 0;
  let cyrillic = 0;
  bytes.forEach((byte, i) => {
    if (!isLetter(byte)) return;
    letters++;
    if (isLetter(bytes[i - 1]) || isLetter(bytes[i + 1])) together++;
    if (GREEK.has(byte)) greek++;
    if (CYRILLIC.has(byte)) cyrillic++;
  });
  if (letters < 4 || together < letters * 0.7) return 'windows-1252';
  if (cyrillic > greek) return 'windows-1251';
  // The two Greek ones differ in the capital Ά alone: 0xB6 in one is a paragraph mark in the other.
  return bytes.includes(0xb6) && !bytes.includes(0xa2) ? 'iso-8859-7' : 'windows-1253';
}

/** A file's text: UTF-8 when it is valid UTF-8, UTF-16 when it says so, otherwise the older encoding it looks like. */
export async function fileText(file: Blob) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder(olderEncoding(bytes)).decode(bytes);
  }
}
