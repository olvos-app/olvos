// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Planning cards speak plainly: independence levels by what they mean, the estimate's inputs as text, and runway's
// cash-only figure apart from the case where investments are sold.
import { expect, test } from './clock';
import { showWidgets } from './controls';

test('planning cards name levels plainly and keep the two runway cases apart', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await showWidgets(page, ['fire', 'outlook', 'runway', 'risk']);

  const fire = page.locator('[data-widget="fire"]');
  await expect(fire.getByText('All your spending', { exact: true })).toBeVisible();
  await expect(fire.getByRole('button', { name: 'About: Stop saving now' })).toBeVisible();
  await expect(fire.getByText('Coast', { exact: true })).toHaveCount(0);

  const outlook = page.locator('[data-widget="outlook"]');
  await expect(outlook.getByText(/^Between .+ and .+$/)).toBeVisible();
  await expect(outlook.getByText('Assumes', { exact: true })).toBeVisible();
  await expect(outlook.locator('.chip')).toHaveCount(0);
  await expect(outlook.getByRole('button', { name: 'Change assumptions', exact: true })).toBeVisible();

  const runway = page.locator('[data-widget="runway"]');
  await expect(runway.locator('.runway-also')).toHaveText(/^If investments were sold too: /);

  // The ratio is explained where it is shown, under a plain name.
  const risk = page.locator('[data-widget="risk"]');
  await expect(risk.getByText('Sharpe', { exact: true })).toHaveCount(0);

  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
