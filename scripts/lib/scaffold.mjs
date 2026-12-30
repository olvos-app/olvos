// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What the scaffolds share: names that work in code, and one import line added where ESLint's import order wants it.

/** Lowercase words joined by single dashes: "net-fees". */
export const ID = /^(?=.{2,40}$)[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
/** "net-fees" → "netFees". */
export const camel = id => id.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());

/** Whether `name` can be imported into `source`: no word of the language, and nothing there by that name. */
export function nameFree(source, name) {
  // Legal in the script parsed below, but not in the modules the name goes into.
  if (name === 'await') return false;
  try {
    new Function(`'use strict'; const ${name} = 0;`);
  } catch {
    return false;
  }
  const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*|'[^'\n]*'/g, '');
  return !(code.match(/[\w$]+/g) ?? []).includes(name);
}

const pathOf = line => /from '([^']+)'/.exec(line)?.[1];

/** `line` goes before the first import of the same folder that sorts after it, else after the last one, else on top. */
export function insertImport(source, line) {
  const lines = source.split('\n');
  const folder = path => path.slice(0, path.indexOf('/') + 1);
  const path = pathOf(line);
  const same = lines.flatMap((text, i) => {
    const other = /^import /.test(text) ? pathOf(text) : undefined;
    return other && folder(other) === folder(path) ? [{ i, other }] : [];
  });
  const after = same.find(({ other }) => other.localeCompare(path, 'en', { sensitivity: 'base' }) > 0);
  const last = same.at(-1);
  const top = lines.findIndex(text => text && !text.startsWith('//'));
  lines.splice(after ? after.i : last ? last.i + 1 : Math.max(0, top), 0, line);
  return lines.join('\n');
}
