// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Radio groups behave like native radios: one Tab stop, arrows move and choose, Home and End reach the ends.
import { expect, test } from './clock';

test('the theme and accent pickers take one Tab stop and answer the arrow keys', async ({ page }) => {
  await page.goto('/#/settings/appearance');
  for (const name of ['Theme', 'Accent colour']) {
    const group = page.getByRole('radiogroup', { name, exact: true });
    const radios = group.getByRole('radio');
    await expect(radios.first()).toBeVisible();
    const count = await radios.count();
    // One Tab stop: the chosen one.
    await expect(group.locator('[role="radio"][tabindex="0"]')).toHaveCount(1);
    const start = group.locator('[role="radio"][aria-checked="true"]');
    await start.focus();
    const from = await radios.evaluateAll(all => all.findIndex(el => el.getAttribute('aria-checked') === 'true'));
    await page.keyboard.press('ArrowRight');
    const next = (from + 1) % count;
    await expect(radios.nth(next)).toBeFocused();
    await expect(radios.nth(next)).toHaveAttribute('aria-checked', 'true');
    await expect(group.locator('[role="radio"][tabindex="0"]')).toHaveCount(1);
    await page.keyboard.press('End');
    await expect(radios.nth(count - 1)).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Home');
    await expect(radios.first()).toHaveAttribute('aria-checked', 'true');
    // Back where it was, so the rest of the run sees the usual look.
    await radios.nth(from).click();
    await expect(radios.nth(from)).toHaveAttribute('aria-checked', 'true');
  }
});
