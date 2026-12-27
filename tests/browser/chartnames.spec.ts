// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A chart is named for its lines, joined the way the page's language joins a list.
import { expect, test } from './clock';

test('in English the lines are joined with "and"', async ({ page }) => {
  await page.goto('/#/planning/growth');
  await expect(page.getByRole('img').first()).toHaveAttribute('aria-label', /^[^,]+, [^,]+ and [^,]+$/);
});

test('in German the same chart says "und"', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('olvos-language', 'de'));
  await page.goto('/#/planning/growth');
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await expect(page.getByRole('img').first()).toHaveAttribute('aria-label', /^[^,]+, [^,]+ und [^,]+$/);
});
