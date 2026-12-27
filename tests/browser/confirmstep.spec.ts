// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Actions that can't be taken back ask once more, in place: Cancel keeps everything, the second press does it.
import { expect, test } from './clock';

test('deleting a category rule asks first, and Cancel keeps it', async ({ page }) => {
  await page.request.post('/api/categories/rules', {
    data: { rules: [{ text: 'Supermarket', category: 'Groceries' }] },
  });
  await page.goto('/#/settings/categories');
  const remove = page.getByRole('button', { name: 'Delete rule Supermarket', exact: true });
  await remove.click();
  const step = page.getByRole('group', { name: 'The payments it sorted are sorted again without it.' });
  await expect(step).toBeVisible();
  await expect(step.getByRole('button', { name: 'Delete rule Supermarket', exact: true })).toBeFocused();
  await step.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(step).toHaveCount(0);
  await expect(remove).toBeVisible();
  const saved = async () => (await (await page.request.get('/api/categories')).json()).rules as { text: string }[];
  expect((await saved()).map(r => r.text)).toContain('Supermarket');
  await remove.click();
  await step.getByRole('button', { name: 'Delete rule Supermarket', exact: true }).click();
  await expect(remove).toHaveCount(0);
  expect((await saved()).map(r => r.text)).not.toContain('Supermarket');
});
