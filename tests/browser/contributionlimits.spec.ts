// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A yearly contribution limit, counted from recorded deposits.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { amounts } from './controls';
import { fitsWidth } from './setup';

test('a contribution limit follows sample deposits and survives editing and reload', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/#/planning/month');
  await page.getByRole('button', { name: 'Add a limit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a contribution limit' });
  await dialog.getByRole('combobox', { name: 'Start from an example' }).click();
  await page.getByRole('option', { name: 'Retirement allowance example' }).click();
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Sample yearly allowance');
  await dialog.getByRole('textbox', { name: 'Limit amount' }).fill('20000');
  await dialog.getByRole('combobox', { name: 'Tax year starts in' }).click();
  await page.getByRole('option', { name: 'April', exact: true }).click();
  await dialog.getByRole('combobox', { name: 'On day' }).click();
  await page.getByRole('option', { name: '6', exact: true }).click();
  await dialog.getByRole('checkbox', { name: 'Long-term portfolio' }).check();
  await dialog.getByRole('button', { name: 'Save limit' }).click();
  await expect(dialog).toHaveCount(0);
  const progress = page.getByRole('progressbar', { name: 'Sample yearly allowance used' });
  await expect(progress).toHaveAttribute('aria-valuenow', /[1-9]/);
  await expect(progress).toHaveAttribute('aria-valuetext', /used of/);
  const saved = await (await page.request.get('/api/limits')).json();
  expect(Number(saved.limits[0].used)).toBeGreaterThan(0);
  expect(saved.limits[0].yearFrom).toBe('2026-04-06');
  await page.reload();
  await expect(progress).toBeVisible();
  await amounts(page, 'Hide');
  await expect(progress).toHaveAttribute('aria-valuetext', 'Amounts hidden');
  await expect(progress).not.toHaveAttribute('aria-valuenow');
  await amounts(page, 'Show');
  expect(await fitsWidth(page)).toBeTruthy();
  await page.getByRole('button', { name: 'Edit Sample yearly allowance' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit contribution limit' });
  await editor.getByRole('checkbox', { name: 'Withdrawals restore room' }).check();
  await editor.getByRole('button', { name: 'Save limit' }).click();
  await expect(editor).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit Sample yearly allowance' }).click();
  await editor.getByRole('button', { name: 'Remove limit', exact: true }).click();
  await editor.getByRole('button', { name: 'Confirm removal' }).click();
  await expect(page.getByText('Link accounts that share a yearly allowance.')).toBeVisible();
});

test('an allowance says in reading what counts towards it', async ({ page }) => {
  const saved = await page.request.post('/api/limits/save', {
    data: {
      name: 'Example allowance',
      amount: '20000',
      currency: 'EUR',
      yearStart: '04-06',
      accountIds: [demoWorkspace().accounts[0].id],
      withdrawalsRestore: true,
    },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/planning/month');
  await page
    .locator('.contribution-limits')
    .getByRole('button', { name: 'What is Example allowance?' })
    .first()
    .click();
  await expect(page.locator('.info-pop')).toContainText('Withdrawals restore room.');
  await expect(page.locator('.info-pop')).toContainText('Internal transfers and refunds do not count.');
});
