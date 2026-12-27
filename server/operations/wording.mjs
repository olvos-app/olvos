// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The page's catalogues (src/i18n/<language>/<area>.json), read for text the server sends itself (notifications).
// English fills any gap; without the catalogues, callers keep their own English text.
import { readFileSync } from 'node:fs';

const ROOT = new URL('../../src/i18n/', import.meta.url);
const kept = new Map();

function catalogue(language, area) {
  const id = `${language}/${area}`;
  if (!kept.has(id)) {
    let value = null;
    try {
      if (/^[a-z]{2,3}(-[A-Z]{2})?$/.test(language) && /^[a-z]+$/.test(area)) {
        value = JSON.parse(readFileSync(new URL(`${language}/${area}.json`, ROOT), 'utf8'));
      }
    } catch {
      value = null;
    }
    kept.set(id, value);
  }
  return kept.get(id);
}

const lookup = (tree, key) =>
  key.split('.').reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), tree);

/** Whether this server has the catalogues at all (an image built without them speaks English). */
export const hasWording = () => catalogue('en', 'common') !== null;

/**
 * A lookup in one area of the catalogues for a language: `t(key, values)` with {{name}} filled in. Falls back to
 * English, then to `fallback` (or the key itself).
 */
export function wording(language, area) {
  return (key, values = {}, fallback = key) => {
    const text = lookup(catalogue(language, area), key) ?? lookup(catalogue('en', area), key);
    if (typeof text !== 'string') return fallback;
    return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name) =>
      values[name] === undefined || values[name] === null ? match : String(values[name]),
    );
  };
}
