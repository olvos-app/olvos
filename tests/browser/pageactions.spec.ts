// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A page's actions on a phone: the main one stays a button, the others are in one labelled More menu; wider screens
// keep every action a button, in the same order.
import type { Page } from '@playwright/test';

import { expect, test } from './clock';
import { EMPTY, fitsWidth, loadWorkspace } from './setup';

async function fundPage(page: Page) {
  await loadWorkspace(page, EMPTY);
  const added = await page.request.post('/api/holdings/add', {
    data: {
      symbol: 'GB00EXAMPLE77',
      name: 'Example Actions Fund',
      assetClass: 'Fund',
      currency: 'GBP',
      quantity: 4,
      price: 2.5,
      date: '2026-09-01',
      pot: { name: 'Example actions pot' },
    },
  });
  expect(added.ok(), await added.text()).toBeTruthy();
  await page.goto('/#/investments');
  await page.getByRole('button', { name: 'GB00EXAMPLE77, Example Actions Fund' }).click();
  await expect(page).toHaveURL(/#\/investments\/holding/);
}

const actions = (page: Page) => page.locator('.page-actions').first();

test('a fund kept by hand: Record a buy on a phone, the rest in More, and each opens what it says', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fundPage(page);
  const row = actions(page);
  await expect(row.getByRole('button')).toHaveCount(2);
  await expect(row.getByRole('button', { name: 'Record a buy', exact: true })).toBeVisible();
  const more = row.getByRole('button', { name: 'More actions', exact: true });
  const box = (await more.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  expect(await fitsWidth(page)).toBeTruthy();

  await more.click();
  await expect(page.getByRole('menuitem')).toHaveText(['New price', 'Write a note', 'Edit holding facts']);
  await page.getByRole('menuitem', { name: 'New price', exact: true }).click();
  // Opened for a price, the sheet says so in its title.
  const dialog = page.getByRole('dialog', { name: 'New price', exact: true });
  await expect(dialog.getByRole('button', { name: 'New price', pressed: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  // Back from the form, focus is on the menu's button rather than lost to the page.
  await expect(more).toBeFocused();
});

test('a fund kept by hand keeps its four buttons, in order, above a phone’s width', async ({ page }) => {
  for (const width of [700, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await fundPage(page);
    await expect(actions(page).getByRole('button')).toHaveText(
      ['New price', 'Record a buy', 'Write a note', 'Edit holding facts'],
      {
        useInnerText: true,
      },
    );
  }
});

test('a cash account kept by hand: Update value on a phone, its payments and details in More', async ({ page }) => {
  await loadWorkspace(page, {
    ...EMPTY,
    accounts: [
      {
        id: 'wallet',
        name: 'Wallet',
        institution: 'Manual',
        kind: 'Cash',
        currency: 'EUR',
        amount: '80.00',
        fx: '1',
        asOf: '2026-10-20',
        fxDate: '2026-10-20',
      },
    ],
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/assets/wallet');
  const row = actions(page);
  await expect(row.getByRole('button')).toHaveCount(2);
  await expect(row.getByRole('button', { name: 'Update value', exact: true })).toBeVisible();
  await row.getByRole('button', { name: 'More actions', exact: true }).click();
  await expect(page.getByRole('menuitem')).toHaveText(['Transactions', 'Edit details']);
  await page.getByRole('menuitem', { name: 'Transactions', exact: true }).click();
  await expect(page).toHaveURL(/#\/cash-flow\/wallet$/);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/assets/wallet');
  await expect(actions(page).getByRole('button')).toHaveText(['Transactions', 'Edit details', 'Update value'], {
    useInnerText: true,
  });
});
