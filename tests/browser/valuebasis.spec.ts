// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only

// A value that is only what was paid says so from the list to the holding page and its source.

import { expect, test } from './clock';
import { EMPTY, loadWorkspace } from './setup';

test('a fund at its buy price: the list, the holding header and its source all say what was paid, and when', async ({
  page,
}) => {
  await loadWorkspace(page, EMPTY);
  const added = await page.request.post('/api/holdings/add', {
    data: {
      symbol: 'XS00EXBASISCOST',
      name: 'Example Cost Fund',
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
  const row = page.getByRole('row').filter({ hasText: 'XS00EXBASISCOST' });
  await expect(row).toContainText('At what was paid');
  await row
    .getByText(/^XS00EXBASIS/)
    .first()
    .click();
  const panel = page.locator('.holding-panel');
  await expect(panel).toContainText('At what was paid, Sep 21');
  // Never the day the app last worked it out.
  await expect(panel).not.toContainText('Oct 20');
  // On a phone the sections are one chooser.
  await page.getByRole('combobox', { name: 'Holding sections' }).click();
  await page.getByRole('option', { name: /Held in 1 source/ }).click();
  await expect(page.locator('.holding-source-row')).toContainText('at what was paid, Sep 21');
});
