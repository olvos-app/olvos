// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The data check's findings and their buttons follow the page language, not the server's English.
import { expect, test } from './clock';

test('the data check speaks German on a German page', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('olvos-language', 'de'));
  await page.goto('/#/settings/health');
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  const issues = page.locator('.health-issues');
  await expect(issues.first()).toBeAttached();
  await page.getByText('Umbuchungen', { exact: true }).click();
  await expect(page.getByText('Gegenseiten von Umbuchungen nicht geprüft')).toBeVisible();
  await expect(page.getByRole('link', { name: /Umbuchungen prüfen/ })).toBeVisible();
  await expect(page.getByText('The other side of transfers isn’t checked')).toHaveCount(0);
});
