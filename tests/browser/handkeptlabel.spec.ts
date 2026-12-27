// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Holdings added by hand say they were typed by hand wherever a figure's origin is told, never "from its source".
import { expect, test } from './clock';
import { EMPTY, loadWorkspace } from './setup';

test('funds added by hand are typed by hand in both origin sheets', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  const added = await page.request.post('/api/holdings/add', {
    data: {
      symbol: 'XS00EXHANDLABEL',
      name: 'Example Hand Fund',
      assetClass: 'Fund',
      currency: 'EUR',
      quantity: 10,
      price: 100,
      date: '2026-09-21',
    },
  });
  expect(added.ok(), await added.text()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });

  await page.goto('/#/investments');
  await page
    .getByRole('button', { name: /^Values dated/ })
    .first()
    .click();
  const where = page.getByRole('dialog', { name: 'Where the figures come from' });
  await expect(where).toContainText('Typed by hand');
  await expect(where).not.toContainText('From its source');
  await where.getByRole('button', { name: /close/i }).first().click();

  await page.goto('/#/overview');
  await page
    .getByRole('button', { name: /^Values dated/ })
    .first()
    .click();
  const parts = page.getByRole('dialog', { name: 'What makes up your net worth' });
  // Here it says what the value rests on: the buy, since no price has been typed since.
  await expect(parts).toContainText(/At what was paid/);
  await expect(parts).not.toContainText(/From its source/);
});
