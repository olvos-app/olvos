// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Allocation targets per holding: start from the current mix, save, and see each holding against its target.
import { expect, test } from './clock';
import { chooseView } from './controls';

test('targets can be set per holding, from the current mix, and are kept apart from asset-class targets', async ({
  page,
}) => {
  const byClass = { Stock: 60, ETF: 40 };
  const kept = await page.request.post('/api/allocation/save', { data: { dimension: 'assetClass', targets: byClass } });
  expect(kept.ok()).toBe(true);
  await page.goto('/#/investments');
  await chooseView(page, 'Allocation');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Allocation targets' }) });
  await card.getByRole('combobox').first().click();
  await page.getByRole('option', { name: 'Holding', exact: true }).click();
  await card
    .getByRole('button', { name: /Set targets|Start from/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog', { name: 'Allocation targets' });
  await expect(dialog.getByText('VOO', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Save targets' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card).toContainText('VOO');
  const saved = await (await page.request.get('/api/allocation?dimension=holding')).json();
  expect(Object.keys(saved.targets).length).toBeGreaterThan(3);
  const classes = await (await page.request.get('/api/allocation')).json();
  expect(classes.targets).toEqual(byClass);
});
