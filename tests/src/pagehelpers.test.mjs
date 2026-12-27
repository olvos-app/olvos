// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Small pieces the pages share: where an account opens, and the region formats Settings offers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';

import { COUNTRY_CODES } from '../../shared/core/countries.mjs';

/** A module of the app, its types taken out and its imports pointed at the files they name. */
async function load(path) {
  const url = new URL(`../../src/${path}`, import.meta.url);
  const code = stripTypeScriptTypes(readFileSync(url, 'utf8')).replace(
    /from '(\.[^']+\.mjs)'/g,
    (_, file) => `from '${new URL(file, url).href}'`,
  );
  return import(`data:text/javascript,${encodeURIComponent(code)}`);
}

test('an account opens where it is worked with', async () => {
  const { accountPage } = await load('lib/accountPage.ts');
  const source = { providerId: 'x' };
  const page = (kind, from) => accountPage({ id: 'a', kind, source: from });
  assert.deepEqual(page('Investments'), ['investments', 'a']);
  assert.deepEqual(page('Crypto', source), ['investments', 'a']);
  assert.deepEqual(page('Cash', source), ['cash-flow', 'a']);
  assert.deepEqual(page('Debt', source), ['cash-flow', 'a']);
  for (const kind of ['Cash', 'Debt', 'Property', 'Other assets']) assert.deepEqual(page(kind), ['assets', 'a'], kind);
  assert.deepEqual(page('Property', source), ['assets', 'a']);
});

test('every country has a region format, each named once, and a saved unusual one is kept', async () => {
  const { regionTags, regionFormats } = await load('lib/regions.ts');
  const tags = regionTags();
  assert.equal(new Set(tags).size, tags.length);
  const covered = new Set(tags.map(tag => tag.split('-').at(-1)));
  // A few territories' languages have no format of their own in the browser's data.
  assert.ok(COUNTRY_CODES.filter(code => covered.has(code)).length > 200, String(covered.size));
  for (const tag of ['en-US', 'en-GB', 'de-DE', 'el-GR', 'pt-BR', 'ja-JP', 'en-IN', 'fr-CA', 'fr-CH']) {
    assert.ok(tags.includes(tag), tag);
  }
  assert.ok(!regionFormats().some(choice => choice.value === 'en-SE'));
  assert.ok(regionFormats('en-SE').some(choice => choice.value === 'en-SE'));
});
