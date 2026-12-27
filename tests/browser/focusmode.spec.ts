// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Focus mode: only the page, nothing around it; Shift F or the palette turns it on, Escape or the button leaves it.
import { expect, test } from './clock';

test('focus mode hides everything around the page and comes back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/#/overview');
  const sidebar = page.getByRole('complementary', { name: 'Sidebar' });
  await expect(sidebar).toBeVisible();
  await page.keyboard.press('Shift+F');
  await expect(sidebar).toBeHidden();
  await expect(page.getByText('You’re exploring sample data.')).toBeHidden();
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sidebar).toBeVisible();
  await page
    .getByRole('button', { name: /Search/ })
    .first()
    .click();
  await page
    .getByRole('dialog', { name: 'Search and commands', exact: true })
    .getByLabel('Search pages, accounts and settings')
    .fill('focus');
  await page.keyboard.press('Enter');
  await expect(sidebar).toBeHidden();
  await page.getByRole('button', { name: 'Leave focus mode', exact: true }).click();
  await expect(sidebar).toBeVisible();
});
