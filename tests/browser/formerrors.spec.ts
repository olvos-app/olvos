// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A field that can't be saved says why beside itself, before anything is sent.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { EMPTY, loadWorkspace } from './setup';

const account = (id: string, name: string, extra = {}) => ({
  id,
  name,
  institution: 'Example',
  kind: 'Cash',
  currency: 'EUR',
  amount: '120.00',
  asOf: '2026-10-20',
  fx: '1',
  fxDate: '2026-10-20',
  ...extra,
});

test('a payment’s amount is checked beside its field before anything is sent', async ({ page }) => {
  const workspace = { version: 1, demo: false, accounts: [account('wallet', 'Wallet')], transactions: [] };
  await loadWorkspace(page, workspace);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/cash-flow');
  await page.getByRole('button', { name: 'Add a payment' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a payment' });
  await dialog.getByLabel('What it was for').fill('Corner Bakery');
  const sent: string[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().includes('/api/')) sent.push(request.url());
  });
  for (const typed of ['abc', '-5', '0', '1e5']) {
    await dialog.getByLabel('Amount (EUR)').fill(typed);
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Enter an amount above zero, such as 12.50.');
    await expect(dialog.getByLabel('Amount (EUR)')).toHaveAttribute('aria-invalid', 'true');
  }
  expect(sent).toEqual([]);
  await dialog.getByLabel('Amount (EUR)').fill('7.40');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('a value that isn’t a number is said beside the field, not as a date problem', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/assets/home');
  await page.getByRole('button', { name: 'Update value', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').first().fill('abc');
  await dialog.getByRole('button', { name: 'Save value' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Enter a number, such as 250000.');
});

test('a field the browser refuses says why under itself, in the app’s words', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/planning/goal');
  await page.locator('summary').filter({ hasText: 'Assumptions' }).first().click();
  await page.getByRole('textbox', { name: /^Goal/ }).fill('5000');
  await page.getByRole('button', { name: 'Track this goal' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a goal' });
  const name = dialog.getByRole('textbox', { name: 'Name' });
  await name.fill('');
  await dialog.getByRole('button', { name: 'Save goal' }).click();
  await expect(dialog.locator('.form-error')).toHaveText('Fill this in.');
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toBeFocused();
  await name.fill('Sample trip');
  await expect(dialog.locator('.form-error')).toHaveCount(0);
});

test('a balance below zero is refused with the reason and where an overdraft goes', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/assets?add=1');
  const dialog = page.getByRole('dialog').last();
  await dialog.getByRole('button', { name: /^Bank or cash/ }).click();
  await dialog.getByLabel('Name', { exact: true }).fill('Overdrawn');
  await dialog.getByLabel('Value', { exact: true }).fill('-500');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog.locator('.form-error')).toHaveText(/zero or more.*goes in as a debt/);
  await expect(dialog.locator('input[name="amount"]')).toBeFocused();
  await page.request.post('/api/workspace/replace', { data: { confirm: 'REPLACE', workspace: demoWorkspace() } });
});

test('a backup password says its rule first, and a short one is told in the app', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/settings/data');
  const backups = page.getByRole('region', { name: 'Backups & recovery', exact: true });
  await expect(backups).toContainText('At least 12 characters');
  await backups.getByLabel('Backup password', { exact: true }).fill('short');
  await backups.getByLabel('Confirm backup password', { exact: true }).fill('short');
  await backups.getByRole('button', { name: 'Download complete backup', exact: true }).click();
  await expect(backups.getByRole('alert')).toHaveText('Use at least 12 characters for the backup password.');
});

test('an AI provider saved with no key says so and stays open', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/settings/assistant');
  const claude = page.locator('.ai-provider').filter({ hasText: 'Anthropic (Claude)' });
  await claude.getByRole('button', { name: /^(Set up|Edit)/ }).click();
  await claude.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(claude.getByRole('alert')).toHaveText('Enter a key to use this provider.');
  await expect(claude.locator('input[type=password]')).toBeVisible();
});
