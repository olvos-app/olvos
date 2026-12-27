// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A fund's price read from a link or a web page.
import { expect, test } from './clock';
import { amounts, choose } from './controls';
import { EMPTY, fitsWidth, loadWorkspace } from './setup';

test('a pension fund uses a tested price link on a dark 390px phone', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto('/#/investments');
  await page.getByRole('button', { name: 'Add a holding' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Add a holding' });
  await dialog.getByRole('button', { name: 'Can’t find it? Add a fund by name and ISIN' }).click();
  await dialog.getByRole('textbox', { name: 'Fund name' }).fill('Sample Linked Pension');
  await dialog.getByRole('textbox', { name: 'ISIN or code' }).fill('GB00LINKED01');
  await dialog.getByRole('button', { name: 'Use this fund' }).click();
  await dialog.getByRole('combobox', { name: 'Currency' }).click();
  await page.getByRole('option', { name: 'GBP', exact: true }).first().click();
  await dialog.getByRole('textbox', { name: 'How many' }).fill('100');
  await dialog.getByText('Price from a link', { exact: true }).click();
  await dialog.getByRole('textbox', { name: 'Price feed URL' }).fill('https://fund.example.com/nav.json');
  await dialog.getByRole('textbox', { name: 'Price multiplier' }).fill('0.01');
  await dialog.getByRole('button', { name: 'Test', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('Found');
  await expect(dialog.getByRole('textbox', { name: 'Price per unit', exact: true })).toHaveValue('2.505');
  await dialog.getByRole('button', { name: 'Add holding', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: /(^|, )Sample Linked Pension$/ }).click();
  // The holding's own page, where its price link is a tab.
  const holding = page.locator('main');
  await choose(holding, 'Holding sections', 'Price link');
  await holding.getByText('Price from a link, linked', { exact: true }).click();
  await holding.getByRole('button', { name: 'Check now', exact: true }).click();
  await expect(holding.getByRole('status')).toContainText('Last price');
  expect(await fitsWidth(page)).toBeTruthy();
  await amounts(page, 'Hide');
  await expect(holding.getByRole('status')).not.toContainText('2.505');
  await expect(holding.getByRole('status')).not.toContainText('2.51');
  const feeds = (await (await page.request.post('/api/holdings/feeds', { data: {} })).json()).feeds;
  expect(feeds[0].lastPrice.price).toBe('2.505');
  // Stopping the link can be undone: the same link comes back.
  await holding.getByRole('button', { name: 'Stop using link', exact: true }).click();
  await expect(holding.getByText('Price from a link', { exact: true })).toBeVisible();
  await holding.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(holding.getByText('Price from a link, linked', { exact: true })).toBeVisible();
  expect((await (await page.request.post('/api/holdings/feeds', { data: {} })).json()).feeds[0].feed.url).toBe(
    feeds[0].feed.url,
  );
});

test('a fund priced from a web page through a ready-made template', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  await page.goto('/#/investments');
  await page.getByRole('button', { name: 'Add a holding' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Add a holding' });
  await dialog.getByRole('button', { name: 'Can’t find it? Add a fund by name and ISIN' }).click();
  await dialog.getByRole('textbox', { name: 'Fund name' }).fill('Sample Template Fund');
  await dialog.getByRole('textbox', { name: 'ISIN or code' }).fill('GB00TEMPLATE1');
  await dialog.getByRole('button', { name: 'Use this fund' }).click();
  await dialog.getByRole('combobox', { name: 'Currency' }).click();
  await page.getByRole('option', { name: 'GBP', exact: true }).first().click();
  await dialog.getByRole('textbox', { name: 'How many' }).fill('10');
  await dialog.getByText('Price from a link', { exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Start from a template' }).click();
  await page.getByRole('option', { name: 'Financial Times (funds)' }).click();
  await dialog.getByRole('textbox', { name: 'ISIN', exact: true }).fill('GB00TEMPLATE1');
  await dialog.getByRole('button', { name: 'Fill in the link' }).click();
  await expect(dialog.getByRole('textbox', { name: 'Price feed URL' })).toHaveValue(
    /markets\.ft\.com.*GB00TEMPLATE1:GBP/,
  );
  await expect(dialog.getByRole('button', { name: 'Web page' })).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByRole('button', { name: 'Test', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('Found');
  await expect(dialog.getByRole('textbox', { name: 'Price per unit', exact: true })).toHaveValue('1234.5');
});
