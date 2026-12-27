// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A pension kept by hand is found from Sources: it opens adding a holding, where funds go into a pension pot.
import { expect, test } from './clock';
import { EMPTY, fitsWidth, loadWorkspace } from './setup';

for (const width of [390, 1280]) {
  test(`Sources offers a pension pot, which the sample answers on Sources, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/sources');
    const pension = page.locator('.catalog-item').filter({ hasText: 'A pension pot' });
    await expect(pension).toContainText('Funds by name with units, prices and who paid in');
    await pension.click();
    // The sample takes no real entries, so it says so here rather than leaving for Investments.
    await expect(page).toHaveURL(/#\/sources/);
    await expect(page.getByRole('dialog', { name: 'A pension pot' })).toBeVisible();
    expect(await fitsWidth(page)).toBeTruthy();
  });
}

test('with your own data, the pension pot opens on a fund added by name', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/sources');
  await page.locator('.catalog-item').filter({ hasText: 'A pension pot' }).click();
  const dialog = page.getByRole('dialog');
  // Straight to the fund's name and code: a pension fund isn't in any exchange list.
  await expect(dialog.getByRole('textbox', { name: 'Fund name' })).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'Code' })).toBeVisible();
  // The palette's plain "Record a buy" still opens the market search.
  await page.goto('/#/investments?add=1');
  await expect(dialog.getByRole('combobox', { name: 'Asset' })).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'Fund name' })).toHaveCount(0);
});

test('the way the add dialog was opened is kept for that opening only', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  const added = await page.request.post('/api/holdings/add', {
    data: {
      symbol: 'GB00EXAMPLE44',
      name: 'Example Entry Fund',
      assetClass: 'Fund',
      currency: 'GBP',
      quantity: 1,
      price: 2,
      date: '2026-03-10',
    },
  });
  expect(added.ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  const pension = page.locator('.catalog-item').filter({ hasText: 'A pension pot' });
  // With a source already kept, the list of what can be added is behind "Add a source".
  const openPension = async () => {
    await page.goto('/#/sources');
    await page.getByRole('button', { name: 'Add a source', exact: true }).click();
    await pension.click();
  };
  await openPension();
  const dialog = page.getByRole('dialog');
  const fundName = dialog.getByRole('textbox', { name: 'Fund name' });
  await fundName.fill('Example draft');
  // Asked for the market search without a reload (the palette's "Record a buy"): a new, ordinary form.
  await page.evaluate(() => (window.location.hash = '#/investments?add=1'));
  await expect(dialog.getByRole('combobox', { name: 'Asset' })).toBeVisible();
  await expect(fundName).toHaveCount(0);
  // Closed, then Add pressed: the ordinary search, whatever the address asked for before.
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Add a holding' }).first().click();
  await expect(dialog.getByRole('combobox', { name: 'Asset' })).toBeVisible();
  await expect(fundName).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  // The pension pot again, from Sources: a fresh fund form, nothing kept from the first draft.
  await openPension();
  await expect(fundName).toHaveValue('');
  // Nothing was saved along the way: no pot or account was made by following the shortcut.
  const { accounts } = await (await page.request.get('/api/workspace')).json();
  expect(accounts.map((account: { name: string }) => account.name)).toEqual(['Added by hand']);
});
