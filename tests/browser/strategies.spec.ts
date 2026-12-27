// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Allocation targets → Strategies: save the targets under a name, switch to another, and delete one.
import { expect, test } from './clock';
import { chooseView } from './controls';

test('targets can be saved as strategies and switched between', async ({ page }) => {
  expect(
    (await page.request.post('/api/allocation/save', { data: { targets: { Stock: 60, ETF: 40 } } })).ok(),
  ).toBeTruthy();
  await page.goto('/#/investments');
  await chooseView(page, 'Allocation');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Allocation targets' }) });
  await card.getByRole('button', { name: 'Strategies', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Saved strategies' });
  await expect(dialog).toContainText('No saved strategies yet.');
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Balanced');
  await dialog.getByRole('button', { name: 'Save current targets' }).click();
  await expect(dialog.getByText('Balanced', { exact: true })).toBeVisible();
  await expect(dialog).toContainText('Stocks 60%, ETFs 40%');
  await expect(dialog.getByText('In use', { exact: true })).toBeVisible();
  // A second strategy, saved through the server, can then be used from here.
  expect(
    (
      await page.request.post('/api/allocation/strategies/save', {
        data: { name: 'All stocks', targets: { Stock: 100 } },
      })
    ).ok(),
  ).toBeTruthy();
  await page.reload();
  await chooseView(page, 'Allocation');
  await card.getByRole('button', { name: 'Strategies', exact: true }).click();
  await dialog.getByRole('button', { name: 'Use All stocks' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await (await page.request.get('/api/allocation')).json()).targets).toEqual({ Stock: 100 });
  await card.getByRole('button', { name: 'Strategies', exact: true }).click();
  await dialog.getByRole('button', { name: 'Delete Balanced' }).click();
  await expect(dialog.getByText('Balanced', { exact: true })).toHaveCount(0);
});
