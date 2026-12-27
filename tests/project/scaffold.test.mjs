// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// `npm run new-connector` and `npm run new-widget` register what they make without breaking the others: the lists they
// write have no holes, whatever they already ended with.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { ID, nameFree } from '../../scripts/lib/scaffold.mjs';
import { fill, register } from '../../scripts/new-connector.mjs';
import { fileOf, register as registerWidget, widget } from '../../scripts/new-widget.mjs';

const names = source =>
  /const all = \[([^\]]*)\]/
    .exec(source)[1]
    .replace(/\/\/.*$/gm, '')
    .split(',')
    .map(name => name.trim());

test('a scaffolded source joins the registry, imported once and last', () => {
  const registry = readFileSync(new URL('../../server/connectors/index.mjs', import.meta.url), 'utf8');
  const next = register(registry, 'acme-bank');
  assert.match(next, /^import acmeBank from '\.\/acme-bank\/index\.mjs';$/m);
  assert.deepEqual(names(next).slice(-3), [names(registry).at(-2), 'acmeBank', '']);
  assert.equal(names(next).filter(name => !name).length, 1, 'only the closing comma');
  // Among the sorted imports, so the linter has nothing to fix.
  const paths = [...next.matchAll(/^import .* from '(\.\/[^']+)';$/gm)].map(match => match[1]);
  assert.deepEqual(
    paths,
    [...paths].sort((a, b) => a.localeCompare(b, 'en')),
  );
  // A list without a closing comma gets one before the new name.
  assert.deepEqual(names(register('\nconst all = [a, b];\n', 'c')), ['a', 'b', 'c', '']);
});

test('a scaffolded widget joins the registry, imported once and last in the picker', () => {
  const registry = readFileSync(new URL('../../src/pages/overview/widgets/index.ts', import.meta.url), 'utf8');
  const next = registerWidget(registry, 'scaffold-sample');
  assert.equal(next.match(/import \{ definition as scaffoldSample \} from '\.\/ScaffoldSample';/g).length, 1);
  assert.match(next, /,\n {2}scaffoldSample,\n\];/);
  assert.equal(
    next.length - registry.length,
    "import { definition as scaffoldSample } from './ScaffoldSample';\n  scaffoldSample,\n".length,
  );
  assert.equal(fileOf('scaffold-sample'), 'ScaffoldSample');
  assert.match(widget('scaffold-sample'), /id: 'scaffold-sample'/);
});

test('an id that would not work as a name in code is refused before anything is written', () => {
  const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
  for (const id of ['foo--bar', 'foo-', '-foo', 'Foo', 'f', '1foo', `a${'b'.repeat(40)}`]) {
    assert.equal(ID.test(id), false, id);
  }
  for (const id of ['net-fees', 'trading212', 'a1-b2']) assert.equal(ID.test(id), true, id);
  const connectors = read('../../server/connectors/index.mjs');
  assert.equal(nameFree(connectors, 'default'), false, 'a word of the language');
  assert.equal(nameFree(connectors, 'all'), false, 'the registry’s own list');
  assert.equal(nameFree(connectors, 'await'), false, 'a word modules keep to themselves');
  assert.equal(nameFree(connectors, 'acmeBank'), true);
  const widgets = read('../../src/pages/overview/widgets/index.ts');
  assert.equal(nameFree(widgets, 'WIDGETS'), false);
  assert.equal(nameFree(widgets, 'netFees'), true);
});

test('a source’s name may hold quotes and slashes, and the file still reads as code', async () => {
  const template = readFileSync(new URL('../../server/connectors/_template/index.mjs', import.meta.url), 'utf8');
  const name = "People's \\ $& Bank";
  const text = fill(template, { id: 'peoples-bank', name, category: 'bank' });
  assert.ok(text.includes(`// ${name} connector.`));
  const sdk = new URL('../../server/connectors/sdk.mjs', import.meta.url).href;
  const { default: connector } = await import(
    `data:text/javascript,${encodeURIComponent(text.replace("'../sdk.mjs'", `'${sdk}'`))}`
  );
  assert.equal(connector.manifest.name, name);
});
