// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// On a phone a pop-up is a sheet: Back closes it and the page stays; a sheet closed by a choice leaves no extra step.
import { expect, test } from './clock';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/settings');
  await page.goto('/#/cash-flow');
  await expect(page.getByRole('heading', { level: 1, name: 'Cash flow' })).toBeVisible();
});

test('Back closes a menu sheet and keeps the page', async ({ page }) => {
  await page.getByRole('button', { name: 'More actions', exact: true }).first().click();
  await expect(page.getByRole('menuitem').first()).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('menuitem')).toHaveCount(0);
  await expect(page).toHaveURL(/#\/cash-flow/);
  await expect(page.getByRole('heading', { level: 1, name: 'Cash flow' })).toBeVisible();
  // The next Back is the page's own.
  await page.goBack();
  await expect(page).toHaveURL(/#\/settings/);
});

test('Back closes an explanation sheet and keeps the page', async ({ page }) => {
  await page.locator('.info-tip').filter({ visible: true }).first().click();
  await expect(page.locator('.info-pop')).toBeVisible();
  await page.goBack();
  await expect(page.locator('.info-pop')).toHaveCount(0);
  await expect(page).toHaveURL(/#\/cash-flow/);
});

test('a sheet closed by its own choice leaves no step for Back to stop at', async ({ page }) => {
  await page.locator('.info-tip').filter({ visible: true }).first().click();
  await expect(page.locator('.info-pop')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.info-pop')).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/#\/settings/);
});
