// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Every page opens with no console error (refused resource, failed read, unhandled rejection), visited one after
// another as quickly as a person moving through the menu.
import { expect, test } from './clock';
import { loadWorkspace } from './setup';

const PAGES = [
  'overview',
  'investments',
  'markets',
  'cash-flow',
  'cash-flow/transactions',
  'cash-flow/reports',
  'assets',
  'assets/home',
  'assets/loan',
  'planning',
  'planning/month',
  'planning/growth',
  'planning/retirement',
  'planning/goal',
  'planning/loan',
  'planning/choices',
  'planning/decisions',
  'sources',
  'tools',
  'tools/convert',
  'tools/rates',
  'assistant',
  'settings/appearance',
  'settings/display',
  'settings/categories',
  'settings/securities',
  'settings/data',
  'settings/alerts',
  'settings/security',
  'settings/about',
];

// With motion on, so page changes cross-fade as they do for most people.
test.use({ reducedMotion: 'no-preference' });

test('every page opens with a clean console, also when moving quickly between them', async ({ page }) => {
  const errors: string[] = [];
  let at = '';
  page.on('pageerror', error => errors.push(`${at}: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') {
      errors.push(
        `${at}: ${message
          .text()
          .replace(/base64,[\w+/=]+/g, 'base64,…')
          .slice(0, 300)}`,
      );
    }
  });
  // The sample, so every page has its figures (and an account and a source page to open).
  await loadWorkspace(page);
  for (const path of PAGES) {
    at = path;
    await page.goto(`/#/${path}`);
    await expect(page.locator('main h1:visible').first(), path).toBeVisible();
  }
  // A source's own page, opened from the list as a person would.
  at = 'a source';
  await page.goto('/#/sources');
  await page
    .getByRole('region', { name: 'Sources in the sample' })
    .getByRole('button', { name: /^Sample Broker/ })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Long-term portfolio' })).toBeVisible();
  // Give late reads and fonts a moment to arrive or fail.
  await page.waitForTimeout(500);
  expect(errors).toEqual([]);
});
