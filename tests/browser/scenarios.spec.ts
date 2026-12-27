// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Named planning scenarios: save the numbers in use under a name, change them, load the scenario back, remove it.
import { expect, test } from './clock';
import { choose } from './controls';

test('a planning scenario is saved, marked while in use, loaded back after a change, and removed', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/planning/growth');
  const rate = page.getByRole('textbox', { name: /Yearly return/ }).first();
  await rate.fill('5');
  await page.getByRole('button', { name: 'Scenarios' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Planning scenarios' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Synthetic calm years');
  await dialog.getByRole('button', { name: 'Save these numbers' }).click();
  const row = dialog.getByRole('listitem').filter({ hasText: 'Synthetic calm years' });
  await expect(row).toContainText('In use');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Scenario: Synthetic calm years' }).first()).toBeVisible();
  await rate.fill('9');
  await expect(page.getByRole('button', { name: 'Scenarios' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Scenarios' }).first().click();
  await row.getByRole('button', { name: 'Use' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: /Yearly return/ }).first()).toHaveValue('5');
  await page.reload();
  await page.getByRole('button', { name: 'Scenario: Synthetic calm years' }).first().click();
  await dialog.getByRole('button', { name: 'Remove Synthetic calm years' }).click();
  await choose(dialog, 'Remove this scenario?', 'Keep');
  await expect(row).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Remove Synthetic calm years' }).click();
  await choose(dialog, 'Remove this scenario?', 'Remove');
  await expect(row).toHaveCount(0);
  await expect(dialog).toContainText('No scenarios yet.');
});

test('a scenario loaded before the saved numbers arrive replaces them, rather than mixing with them', async ({
  page,
}) => {
  expect(
    (await page.request.post('/api/planning/profile', { data: { values: { rate: 7, monthly: 1000 } } })).ok(),
  ).toBeTruthy();
  const scenario = { name: 'Synthetic early load', values: { rate: 5 }, currency: 'EUR' };
  expect((await page.request.post('/api/planning/scenarios/save', { data: scenario })).ok()).toBeTruthy();
  // Hold the saved numbers back until the scenario is in use.
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  await page.route('**/api/planning/profile', async route => {
    if (route.request().method() === 'GET') await held;
    await route.continue();
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/planning/growth');
  await page.getByRole('button', { name: 'Scenarios' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Planning scenarios' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Synthetic partial set');
  await expect(dialog.getByRole('button', { name: 'Save these numbers' })).toBeDisabled();
  await dialog
    .getByRole('listitem')
    .filter({ hasText: 'Synthetic early load' })
    .getByRole('button', { name: 'Use' })
    .click();
  const saved = page.waitForResponse(r => r.url().endsWith('/api/planning/profile') && r.request().method() === 'POST');
  release();
  await saved;
  await expect(page.getByRole('textbox', { name: /Yearly return/ }).first()).toHaveValue('5');
  await expect(page.getByRole('textbox', { name: /Added each month/ }).first()).not.toHaveValue('1000');
  const profile = await (await page.request.get('/api/planning/profile')).json();
  expect(profile.values).toEqual({ rate: 5 });
});
