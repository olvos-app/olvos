// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Moving to another page puts focus on its heading; changing a filter or the period on the same page doesn't.
import { expect, test } from './clock';

test('a new page takes focus at its heading, so reading and Tab start there', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/overview');
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  // The first load leaves focus alone.
  await expect(page.locator('main h1')).not.toBeFocused();
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: /^Cash flow/ })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Cash flow' })).toBeFocused();
  // The period is a filter, not a new page: focus stays with the control that was used.
  const previous = page.getByRole('button', { name: 'Previous period', exact: true }).first();
  // By keyboard: Safari doesn't focus a button on click.
  await previous.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Cash flow' })).not.toBeFocused();
  await expect(previous).toBeFocused();
});
