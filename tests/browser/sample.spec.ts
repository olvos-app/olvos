// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The sample workspace: what can't be added to it, and the way on to one's own data.
import { expect, test } from './clock';
import { fitsWidth } from './setup';

test('in the sample, an add sheet that can’t save offers Start with my own data', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/assets');
  await page.getByRole('button', { name: 'Add account or asset' }).filter({ visible: true }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Add an account' });
  await expect(sheet).toContainText('the sample workspace can’t hold real entries');
  await sheet.getByRole('button', { name: 'Start with my own data' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Start with your own data' })).toBeVisible();
});

test('in the sample, Sources’ pension pot and file import say so on Sources, with the way on', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const name of ['A pension pot', 'Import a file']) {
    await page.goto('/#/sources');
    await page
      .getByRole('button', { name: new RegExp(`^${name}`) })
      .first()
      .click();
    const sheet = page.getByRole('dialog', { name });
    await expect(sheet).toContainText('the sample workspace can’t hold real entries');
    await expect(page).toHaveURL(/#\/sources/);
    await expect(sheet.getByRole('button', { name: 'Start with my own data' })).toBeVisible();
    await sheet.getByRole('button', { name: /Close/ }).first().click();
    await expect(sheet).toHaveCount(0);
  }
});

test('in the sample, Sources lists its synced sources and each opens its own page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/sources');
  const sample = page.getByRole('region', { name: 'Sources in the sample' });
  await expect(sample.getByRole('button')).toHaveCount(2);
  await sample.getByRole('button', { name: /Sample Broker/ }).click();
  await expect(page).toHaveURL(/#\/investments\/ibkr/);
  expect(await fitsWidth(page)).toBeTruthy();
});
