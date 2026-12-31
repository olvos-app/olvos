// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Every translation has the English keys and placeholders.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { checkTranslations, compareCatalogue } from '../../scripts/translations.mjs';
import { CATEGORIES } from '../../shared/cashflow/categories.mjs';

const english = {
  title: 'Goals',
  saved: 'Saved {{amount}} of {{target}}',
  accounts_one: 'One account',
  accounts_other: '{{count}} accounts',
  examples: ['First', 'Second'],
  nested: { a: 'A', b: 'B' },
  blank: '',
};

test('a translation keeps the English keys, placeholders and list lengths', () => {
  const good = compareCatalogue(english, {
    title: 'Ziele',
    saved: '{{amount}} von {{target}} gespart',
    accounts_one: 'Ein Konto',
    accounts_other: '{{count}} Konten',
    examples: ['Erstes', 'Zweites'],
    nested: { a: 'A' },
    blank: '',
  });
  assert.deepEqual(good.problems, [], 'empty where English is empty too');
  assert.deepEqual([good.covered, good.total], [6, 7], 'a plural counts once; nested.b is still English');
  const bad = compareCatalogue(english, {
    title: ' ',
    saved: '{{amount}} gespart',
    accounts_few: '{{count}} Konta {{oops}}',
    examples: ['Nur eins'],
    extra: 'Nicht im Englischen',
  });
  assert.deepEqual(bad.problems, [
    'title: empty',
    'saved: placeholders ["amount"] instead of ["amount","target"]',
    'accounts_few: placeholders ["count","oops"] instead of ["count"]',
    'examples: needs 2 items',
    'extra: not in English',
  ]);
  const list = compareCatalogue({ steps: ['Hello {{name}}', 'Bye'] }, { steps: ['Hallo {{someone}}', 'Tschüss'] });
  assert.deepEqual(list.problems, ['steps[0]: placeholders ["someone"] instead of ["name"]']);
  const others = { used_one: '{{name}} used it', used_other: '{{name}} and {{more}} more used it' };
  assert.deepEqual(
    compareCatalogue(others, { used_other: '{{name}}（共{{count}}人）' }).problems,
    [],
    'everyone counted',
  );
  assert.deepEqual(compareCatalogue(others, { used_other: '{{name}}' }).problems, [
    'used_other: placeholders ["name"] instead of ["more","name"]',
  ]);
});

test('every translation here passes, and a language offered in Settings is nearly complete', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '../..', 'src', 'i18n');
  const results = checkTranslations(root);
  for (const result of results) assert.deepEqual(result.problems, [], result.language);
  // The codes in LANGUAGES (src/i18n/languages.ts): English, and any language that has joined it.
  const source = readFileSync(join(root, 'languages.ts'), 'utf8');
  const offered = [
    ...source
      .slice(source.indexOf('export const LANGUAGES'))
      .split('];')[0]
      .matchAll(/code: '([\w-]+)'/g),
  ].map(m => m[1]);
  assert.ok(offered.includes('en'));
  for (const code of offered.filter(c => c !== 'en')) {
    // A new English text shows in English until someone translates it, so a change never waits for every language.
    const { covered, total } = results.find(r => r.language === code) ?? { covered: 0, total: 1 };
    assert.ok(covered / total >= 0.95, `${code} is offered but only ${covered} of ${total} texts are translated`);
  }
});

test('every language names every built-in category', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '../..', 'src', 'i18n');
  for (const { language } of [{ language: 'en' }, ...checkTranslations(root)]) {
    const { categories } = JSON.parse(readFileSync(join(root, language, 'common.json'), 'utf8'));
    assert.deepEqual(Object.keys(categories), CATEGORIES, language);
  }
});

test('every language names every built-in category', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '../..', 'src', 'i18n');
  for (const { language } of [{ language: 'en' }, ...checkTranslations(root)]) {
    const { categories } = JSON.parse(readFileSync(join(root, language, 'common.json'), 'utf8'));
    assert.deepEqual(Object.keys(categories), CATEGORIES, language);
  }
});
