// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Goals: added, followed and changed.
import { expect, test } from './clock';
import { choose, openInputs } from './controls';

test('goals: track one from the calculator, see its status, edit and remove it', async ({ page }) => {
  await page.goto('/#/planning/goal');
  await openInputs(page);
  await page.getByRole('textbox', { name: /^Goal/ }).fill('5000');
  await page.getByRole('button', { name: 'Track this goal' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a goal' });
  await expect(dialog.getByRole('textbox', { name: /Amount/ })).toHaveValue('5000');
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Sample trip');
  await dialog.getByRole('button', { name: 'Save goal' }).click();
  await expect(dialog).toHaveCount(0);

  const row = page.locator('.goal-row', { hasText: 'Sample trip' });
  await expect(row).toBeVisible();
  await expect(row.getByText(/On track|Reached/)).toBeVisible();

  await page.getByRole('button', { name: 'Edit Sample trip' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(row).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Removed Sample trip.' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(row).toBeVisible();
  await page.getByRole('button', { name: 'Edit Sample trip' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(row).toHaveCount(0);
});

test('goals sharing an account split it in date order and say so', async ({ page }) => {
  const save = (name: string, target: string, date: string) =>
    page.request.post('/api/goals/save', {
      data: { name, target, currency: 'EUR', date, accountIds: ['rev'], saved: '0' },
    });
  // The sample travel card holds €3,260.50: the trip, due first, takes €1,000 and the sofa gets the rest.
  await save('Shared trip', '1000.00', '2030-01-01');
  await save('Shared sofa', '9000.00', '2031-01-01');
  await page.goto('/#/planning/goal');
  await openInputs(page);
  const row = (name: string) => page.locator('.goal-row').filter({ has: page.getByText(name, { exact: true }) });
  const tripRow = row('Shared trip');
  const sofaRow = row('Shared sofa');
  await expect(tripRow).toContainText('€1,000.00 of €1,000.00');
  await expect(tripRow).toContainText('Shares an account with Shared sofa');
  await expect(sofaRow).toContainText('€2,260.50 of €9,000.00');
  await page.getByRole('button', { name: 'Move Shared sofa up', exact: true }).click();
  await expect(sofaRow).toContainText('€3,260.50 of €9,000.00');
  await expect(tripRow).toContainText('€0.00 of €1,000.00');
});

test('goal templates fill in a name and a sensible date to start from', async ({ page }) => {
  await page.goto('/#/planning/goal');
  await openInputs(page);
  await page.getByRole('button', { name: 'Track this goal' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a goal', exact: true });
  await choose(dialog, 'Start from', 'Home deposit');
  await expect(dialog.getByRole('textbox', { name: 'Name' })).toHaveValue('Home deposit');
  // Three years out from the test clock's 20 October 2026.
  await expect(dialog.getByLabel('By (optional)')).toHaveValue(/^2029-10-/);
  await page.keyboard.press('Escape');
});
