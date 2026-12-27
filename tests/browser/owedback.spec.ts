// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Money expected back: marked in a purchase's details, listed on Cash flow, settled by money in.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { chooseView } from './controls';
import { loadWorkspace } from './setup';

function withSharedTaxi() {
  const w = demoWorkspace();
  w.transactions.push(
    {
      id: 'taxi',
      accountId: 'cash',
      date: '2026-10-05',
      description: 'Shared taxi',
      amount: '60.00',
      kind: 'Expense',
      category: 'Transport',
    },
    {
      id: 'friend',
      accountId: 'cash',
      date: '2026-10-08',
      description: 'From a friend',
      amount: '30.00',
      kind: 'Income',
      category: 'Other income',
    },
  );
  return w;
}

for (const [width, colorScheme] of [
  [390, 'dark'],
  [1280, 'light'],
] as const) {
  test(`a purchase marked as expected back is owed until money in settles it, at ${width} in ${colorScheme}`, async ({
    page,
  }) => {
    await loadWorkspace(page, withSharedTaxi());
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.goto('/#/cash-flow');
    await chooseView(page, 'Everything');
    await page.getByRole('textbox', { name: 'Search transactions', exact: true }).fill('shared taxi');
    await page.locator('.cash-transactions').getByText('Shared taxi', { exact: true }).first().click();
    const details = page.getByRole('dialog', { name: 'Shared taxi' });
    await details.getByRole('checkbox', { name: 'I expect money back for this', exact: true }).check();
    await details.getByRole('textbox', { name: 'Amount expected back', exact: true }).fill('70');
    await details.getByLabel('Expected by', { exact: true }).fill('2026-10-15');
    await details.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(details.getByRole('alert')).toContainText('at most what the purchase cost');
    await details.getByRole('textbox', { name: 'Amount expected back', exact: true }).fill('45');
    await details.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(details).toBeHidden();

    const owed = page.locator('#cash-flow-owed');
    await expect(owed.getByRole('heading', { name: 'Owed to you' })).toBeVisible();
    await expect(owed).toContainText('€45.00');
    await expect(owed).toContainText('Late');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    expect(
      (await page.request.post('/api/transactions/payback', { data: { id: 'friend', purchaseId: 'taxi' } })).ok(),
    ).toBeTruthy();
    await page.reload();
    await expect(owed).toContainText('€15.00');
    await expect(owed).toContainText('€30.00 back');
    expect(
      (
        await page.request.post('/api/transactions/details', { data: { id: 'taxi', expectBack: { amount: '30' } } })
      ).ok(),
    ).toBeTruthy();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Transactions', exact: true })).toBeVisible();
    await expect(page.locator('#cash-flow-owed .owed-back')).toHaveCount(0);
  });
}
