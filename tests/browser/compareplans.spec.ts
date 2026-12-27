// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Planning → Retirement: a second plan beside the first, from a few changed numbers, kept until switched off.
import { expect, test } from './clock';
import { fitsWidth } from './setup';

test('another plan shows beside yours and stays until switched off', async ({ page }) => {
  await page.goto('/#/planning/retirement');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Compare with another plan' }) });
  await card.getByRole('button', { name: 'Try another plan' }).click();
  const table = card.getByRole('table');
  const row = (name: string) =>
    table.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) });
  const saved = row('Saved by retirement').getByRole('cell');
  await expect(saved.nth(0)).toHaveText((await saved.nth(1).textContent()) ?? '');
  await card.getByRole('textbox', { name: 'Retire at' }).fill('55');
  await expect(row('Retire at').getByRole('cell').nth(1)).toHaveText('55');
  await expect(saved.nth(1)).not.toHaveText((await saved.nth(0).textContent()) ?? '');
  await expect(card.locator('.plot-legend')).toContainText('Other plan');
  expect(await fitsWidth(page)).toBeTruthy();
  await page.reload();
  await expect(row('Retire at').getByRole('cell').nth(1)).toHaveText('55');
  await card.getByRole('button', { name: 'Stop comparing' }).click();
  await expect(card.getByRole('button', { name: 'Try another plan' })).toBeVisible();
  await expect(card.getByRole('table')).toHaveCount(0);
});
