// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A form that fills in its own defaults after opening closes without asking, however late they land; typing still asks.
import { expect, test } from './clock';
import { loadWorkspace } from './setup';

// The sample takes no payments of one's own, so these need an account that does.
test.beforeEach(({ page }) =>
  loadWorkspace(page, {
    version: 1,
    demo: false,
    accounts: [
      {
        id: 'wallet',
        name: 'Wallet',
        institution: 'Example',
        kind: 'Cash',
        currency: 'EUR',
        amount: '120.00',
        asOf: '2026-10-20',
        fx: '1',
        fxDate: '2026-10-20',
      },
    ],
    transactions: [],
  }),
);

for (const delay of [0, 600]) {
  test(`an untouched Add a payment closes at once, its account landing after ${delay} ms`, async ({ page }) => {
    await page.route('**/api/transactions/hand-accounts', async route => {
      const response = await route.fetch();
      await new Promise(done => setTimeout(done, delay));
      await route.fulfill({ response });
    });
    await page.goto('/#/cash-flow');
    const dialog = page.getByRole('dialog', { name: 'Add a payment' });
    for (const close of ['button', 'Escape'] as const) {
      await page.getByRole('button', { name: 'Add a payment', exact: true }).click();
      await expect(dialog.getByRole('combobox', { name: 'Account' })).not.toHaveText('', { timeout: 5000 });
      await page.waitForTimeout(delay + 100);
      if (close === 'button') await dialog.getByRole('button', { name: 'Close' }).click();
      else await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(page.getByText('Discard what you typed?')).toHaveCount(0);
    }
  });
}

test('typing in Add a payment still asks before it is thrown away, and Keep editing keeps it', async ({ page }) => {
  await page.goto('/#/cash-flow');
  await page.getByRole('button', { name: 'Add a payment', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a payment' });
  await expect(dialog.getByRole('combobox', { name: 'Account' })).not.toHaveText('');
  const amount = dialog.getByRole('textbox', { name: /Amount/ }).first();
  await amount.fill('12.50');
  await page.keyboard.press('Escape');
  await expect(dialog.getByText('Discard what you typed?')).toBeVisible();
  await dialog.getByRole('button', { name: 'Keep editing' }).click();
  await expect(amount).toHaveValue('12.50');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog.getByText('Discard what you typed?')).toBeVisible();
});
