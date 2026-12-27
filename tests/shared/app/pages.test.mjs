// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The app's pages: their order and groups, and addresses that old links and sources still reach.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  groupPages,
  moveInGroup,
  orderPages,
  pageKey,
  PAGES as MANIFEST,
  sidebarOrder,
} from '../../../shared/app/pages.mjs';
import { hashFor, routeFromHash } from '../../../shared/app/routes.mjs';

const PAGES = ['investments', 'markets', 'cash-flow', 'planning'];

test('a saved page order keeps known pages once, in order, and appends the rest', () => {
  assert.deepEqual(orderPages(['planning', 'investments'], PAGES), ['planning', 'investments', 'markets', 'cash-flow']);
  assert.deepEqual(orderPages(['markets', 'markets', 'Gone', ''], PAGES), [
    'markets',
    'investments',
    'cash-flow',
    'planning',
  ]);
  assert.deepEqual(orderPages('broken', PAGES), PAGES);
  assert.deepEqual(orderPages(undefined, PAGES), PAGES);
});

test("pages sit in their groups, in the person's order within each", () => {
  const order = ['markets', 'tools', 'investments', 'assets', 'cash-flow', 'planning'];
  assert.deepEqual(groupPages(order), [
    { id: 'money', pages: ['investments', 'assets', 'cash-flow', 'planning'] },
    { id: 'explore', pages: ['markets', 'tools'] },
  ]);
  assert.deepEqual(sidebarOrder(['markets', 'planning', 'cash-flow']), ['planning', 'cash-flow', 'markets']);
});

test("a page moves within its group and stops at the group's edges", () => {
  // A page of the other group between two of the same is stepped over.
  const order = ['cash-flow', 'markets', 'investments', 'tools'];
  assert.deepEqual(moveInGroup(order, 'investments', -1), ['investments', 'markets', 'cash-flow', 'tools']);
  assert.deepEqual(moveInGroup(order, 'markets', 1), ['cash-flow', 'tools', 'investments', 'markets']);
  assert.equal(moveInGroup(order, 'cash-flow', -1), order);
  assert.equal(moveInGroup(order, 'tools', 1), order);
  assert.equal(moveInGroup(order, 'Gone', 1), order);
});

test('every page is declared once, has an address of its own and a label in each language', () => {
  const slugs = MANIFEST.map(page => page.slug);
  assert.equal(new Set(slugs).size, slugs.length, 'two pages share an address');
  const languages = readdirSync(new URL('../../../src/i18n/', import.meta.url), { withFileTypes: true }).filter(
    entry => entry.isDirectory() && entry.name !== 'text',
  );
  assert.ok(languages.length > 1);
  for (const { name: lang } of languages) {
    const labels = JSON.parse(
      readFileSync(new URL(`../../../src/i18n/${lang}/common.json`, import.meta.url), 'utf8'),
    ).pages;
    for (const page of MANIFEST.filter(p => p.slug !== 'assistant')) {
      assert.ok(labels[page.slug], `${page.slug} has no ${lang} label`);
    }
  }
  for (const page of MANIFEST) {
    assert.equal(routeFromHash(hashFor(page.slug)).page, page.slug, `${page.slug} doesn't route back to itself`);
    if (page.group) assert.ok(['money', 'explore'].includes(page.group), `${page.slug}: unknown group`);
    if (page.tabbed) assert.ok(page.sub, `${page.slug}: tabs need a second part to the address`);
  }
});

test('page choices saved under the former English names read as addresses', () => {
  assert.equal(pageKey('Cash flow'), 'cash-flow');
  assert.equal(pageKey('Accounts & assets'), 'assets');
  assert.equal(pageKey('Assistant'), 'assistant');
  assert.equal(pageKey('planning'), 'planning');
  for (const gone of ['', 'Gone', 'constructor', '__proto__', 'toString', undefined, 3]) {
    assert.equal(pageKey(gone), '');
  }
  // An order saved under the English names keeps its order.
  assert.deepEqual(orderPages(['Planning', 'Cash flow', 'investments'], PAGES), [
    'planning',
    'cash-flow',
    'investments',
    'markets',
  ]);
  assert.deepEqual(orderPages(['Cash flow', 'cash-flow'], PAGES), ['cash-flow', 'investments', 'markets', 'planning']);
});

test('links the server builds name real pages', () => {
  const slugs = new Set(MANIFEST.map(page => page.slug));
  for (const file of ['operations/datahealth.mjs', 'cashflow/monthreview.mjs']) {
    const code = readFileSync(new URL(`../../../server/${file}`, import.meta.url), 'utf8');
    const named = [...code.matchAll(/hashFor\('([^']*)'/g)].map(match => match[1]);
    assert.ok(named.length, `${file} builds no links`);
    for (const page of named) assert.ok(slugs.has(page), `${file} links to ${page}, which is no page`);
  }
});
test('routes are explicit and unknown locations recover to overview', async () => {
  assert.equal(routeFromHash('#/cash-flow').page, 'cash-flow');
  assert.equal(routeFromHash('#/unrecognized').page, 'overview');
  assert.equal(routeFromHash('#/constructor').page, 'overview');
  assert.deepEqual(
    ['#/nope', '#/constructor', '#/', '', '#/cash-flow', '#/transactions'].map(hash => routeFromHash(hash).missing),
    [true, true, false, false, false, false],
    'an address naming no page is missing; none at all is Overview',
  );
  // A broken bookmark opens the page it names instead of stopping the app.
  assert.deepEqual(routeFromHash('#/assets/%E0%A4%A'), { page: 'assets', missing: false, sub: '', params: {} });
  assert.deepEqual(routeFromHash('#/investments/%'), { page: 'investments', missing: false, sub: '', params: {} });
  assert.equal(routeFromHash('#/assets/%E2%82%AC').sub, '€');
  assert.deepEqual(routeFromHash('#/cash-flow?q=%E0%A4%A').page, 'cash-flow');
});
test('a source section stays in the address', async () => {
  const hash = hashFor('investments', 'abc 1', { section: 'positions' });
  assert.equal(hash, '#/investments/abc%201?section=positions');
  assert.deepEqual(routeFromHash(hash), {
    page: 'investments',
    missing: false,
    sub: 'abc 1',
    params: { section: 'positions' },
  });
  assert.equal(hashFor('investments', 'abc'), '#/investments/abc');
});
test('source routes keep the selected source and old links recover', async () => {
  assert.deepEqual(routeFromHash('#/investments/abc-1'), {
    page: 'investments',
    missing: false,
    sub: 'abc-1',
    params: {},
  });
  assert.deepEqual(routeFromHash('#/sources?connected=c1'), {
    page: 'sources',
    missing: false,
    sub: '',
    params: { connected: 'c1' },
  });
  assert.deepEqual(routeFromHash('#/transactions'), { page: 'cash-flow', missing: false, sub: '', params: {} });
  assert.deepEqual(routeFromHash('#/assets/abc'), { page: 'assets', missing: false, sub: 'abc', params: {} });
  assert.deepEqual(routeFromHash('#/sources/abc'), { page: 'sources', missing: false, sub: '', params: {} });
  assert.equal(hashFor('cash-flow', 'a b'), '#/cash-flow/a%20b');
  assert.deepEqual(routeFromHash(hashFor('cash-flow', 'a b')), {
    page: 'cash-flow',
    missing: false,
    sub: 'a b',
    params: {},
  });
});
