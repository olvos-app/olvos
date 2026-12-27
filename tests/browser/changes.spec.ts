// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Since your last visit on Overview: what an edit changed, with the money's move apart from what Olvos learned.
import { expect, test } from './clock';
import { fitsWidth, loadWorkspace } from './setup';

const account = {
  id: 'bank',
  name: 'Everyday',
  institution: 'Example Bank',
  kind: 'Cash',
  currency: 'EUR',
  amount: '500.00',
  asOf: '2026-10-01',
  fx: '1',
  fxDate: '2026-10-01',
};

for (const width of [390, 1280]) {
  test(`what changed is summed up, listed, and set aside once seen (${width} px)`, async ({ page }) => {
    await loadWorkspace(page, { version: 1, demo: false, accounts: [account], transactions: [] });
    // A later value for the account, and a second account: the money moving, and Olvos learning more.
    const edited = await page.request.post('/api/workspace/change', {
      data: {
        demo: false,
        change: [{ was: account, now: { ...account, amount: '650.00', asOf: '2026-10-20' } }],
        add: [{ ...account, id: 'savings', name: 'Rainy day', amount: '200.00' }],
      },
    });
    expect(edited.ok()).toBeTruthy();
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/overview');
    const card = page.locator('.changes-card');
    await expect(card.getByRole('heading', { name: 'Since your last visit' })).toBeVisible();
    await expect(card).toContainText('1 account added and 1 value updated');
    await expect(card.locator('dd').first()).toContainText('150');
    await expect(card.locator('dd').nth(1)).toContainText('200');
    await card.getByRole('button', { name: 'See what changed' }).click();
    const dialog = page.getByRole('dialog', { name: 'What changed' });
    await expect(dialog.getByRole('heading', { name: /^Account edit, / })).toBeVisible();
    await expect(dialog.locator('[data-kind="updated"]')).toContainText('Everyday');
    await expect(dialog.locator('[data-kind="added"]')).toContainText('Rainy day');
    expect(await fitsWidth(page)).toBeTruthy();
    await page.keyboard.press('Escape');
    await card.getByRole('button', { name: 'Got it' }).click();
    await expect(card).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Since your last visit' })).toHaveCount(0);
  });
}
