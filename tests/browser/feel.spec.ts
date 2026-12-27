// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A page change keeps the current page until the next can be drawn, with no grey placeholder once code is loaded.
import { expect, test } from './clock';

test('once the pages’ code has arrived, a first visit to each page never shows the placeholder', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/overview');
  await expect(page.getByRole('heading', { name: 'Overview', exact: true, level: 1 })).toBeVisible();
  // The other pages' code is fetched a moment after the first page is up.
  await page.waitForTimeout(2200);
  await page.evaluate(() => {
    (window as unknown as { placeholders: number }).placeholders = 0;
    new MutationObserver(() => {
      if (document.querySelector('.page-skeleton')) (window as unknown as { placeholders: number }).placeholders += 1;
    }).observe(document.body, { childList: true, subtree: true });
  });
  const menu = page.locator('.sidebar');
  for (const [name, heading] of [
    ['Cash flow', 'Cash flow'],
    ['Investments', 'Investments'],
    ['Accounts & assets', 'Accounts & assets'],
    ['Planning', 'Planning'],
    ['Markets', 'Markets'],
    ['Tools', 'Tools'],
    ['Sources', 'Sources'],
  ]) {
    await menu
      .getByRole('button', { name: new RegExp(`^${name}`) })
      .first()
      .click();
    await expect(page.getByRole('heading', { name: heading, exact: true, level: 1 })).toBeVisible();
  }
  expect(await page.evaluate(() => (window as unknown as { placeholders: number }).placeholders)).toBe(0);
});

test('a page whose code is still on its way keeps the current page up, with a line of progress, then opens', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // Planning's code is held back until released.
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  await page.route(/\/assets\/Planning-[^/]+\.js$/, async route => {
    await held;
    await route.continue();
  });
  await page.goto('/#/overview');
  const overview = page.getByRole('heading', { name: 'Overview', exact: true, level: 1 });
  await expect(overview).toBeVisible();
  await page
    .locator('.sidebar')
    .getByRole('button', { name: /^Planning/ })
    .first()
    .click();
  await expect(page.locator('html')).toHaveAttribute('data-navigating', '');
  await expect(overview).toBeVisible();
  await expect(page.locator('.page-skeleton')).toHaveCount(0);
  // Choosing somewhere else meanwhile wins: the held page never opens over it.
  await page
    .locator('.sidebar')
    .getByRole('button', { name: /^Markets/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { name: 'Markets', exact: true, level: 1 })).toBeVisible();
  release();
  await page.waitForTimeout(400);
  await expect(page.getByRole('heading', { name: 'Markets', exact: true, level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/#\/markets$/);
  await expect(page.locator('html')).not.toHaveAttribute('data-navigating', '');
  await page
    .locator('.sidebar')
    .getByRole('button', { name: /^Planning/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { name: 'Planning', exact: true, level: 1 })).toBeVisible();
});
