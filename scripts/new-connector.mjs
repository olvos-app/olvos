#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Scaffold a connector: npm run new-connector -- <id> "<Name>" [category]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CATEGORIES } from '../server/connectors/sdk.mjs';
import { camel, ID, insertImport, nameFree } from './lib/scaffold.mjs';

/** The registry with one more connector: its import among the sorted ones, and its name at the end of the list. */
export function register(source, id) {
  const variable = camel(id);
  return insertImport(source, `import ${variable} from './${id}/index.mjs';`).replace(
    /const all = \[([^\]]*)\]/,
    (_, list) => `const all = [${list.trimEnd().replace(/,$/, '')},\n  ${variable},\n]`,
  );
}

/** A template with its blanks filled. The name stands inside quoted text, except in the opening comment. */
export const fill = (text, { id, name, category }) =>
  text
    .replaceAll('__ID__', id)
    .replace('// __NAME__', () => `// ${name}`)
    .replaceAll('__NAME__', () => name.replace(/[\\']/g, '\\$&'))
    .replaceAll('__CATEGORY__', category);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [id, name = id, category = 'bank'] = process.argv.slice(2);
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  if (!ID.test(id || '') || !/^[^\p{Cc}]{1,60}$/u.test(name) || !CATEGORIES.includes(category)) {
    console.error(
      `Usage: npm run new-connector -- <id> "<Name>" [${CATEGORIES.join('|')}]\nThe id uses lowercase letters, digits and dashes, e.g. "revolut".`,
    );
    process.exit(1);
  }
  const folder = join(root, 'server/connectors', id);
  if (existsSync(folder)) {
    console.error(`server/connectors/${id} already exists.`);
    process.exit(1);
  }
  const registry = join(root, 'server/connectors/index.mjs');
  if (!nameFree(readFileSync(registry, 'utf8'), camel(id))) {
    console.error(`"${id}" can't be used as a name in code. Choose another id.`);
    process.exit(1);
  }
  const template = file =>
    fill(readFileSync(join(root, 'server/connectors/_template', file), 'utf8'), { id, name, category });
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'index.mjs'), template('index.mjs'));
  writeFileSync(join(root, 'tests/connectors', `${id}.fixture.mjs`), template('fixture.mjs'));
  writeFileSync(registry, register(readFileSync(registry, 'utf8'), id));

  console.log(`Created:
  server/connectors/${id}/index.mjs        ← implement read() (and authorize/complete/details if needed)
  tests/connectors/${id}.fixture.mjs        ← fake provider responses for tests
  registered in server/connectors/index.mjs

Next:
  npm run test:connectors           conformance must pass
  npm run sources                   list it in docs/sources.md
  DATA_DIR=data/dev npm run dev     try it: Sources → Add a source`);
}
