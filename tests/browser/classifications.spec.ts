// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Custom groups for holdings, and the allocation they drive.
import { expect, test } from './clock';
import { amounts, chooseView } from './controls';
import { fitsWidth } from './setup';

test('custom groups assign sample holdings, drive allocation and persist on a narrow dark screen', async ({ page }) => {
  const existing = await (await page.request.get('/api/classifications')).json();
  for (const classification of existing.classifications) {
    expect(
      (await page.request.post('/api/allocation/save', { data: { dimension: classification.id, targets: {} } })).ok(),
    ).toBeTruthy();
  }
  expect(
    (
      await page.request.post('/api/classifications/save', {
        data: { version: 1, classifications: [], assignments: {}, expectedRevision: existing.revision },
      })
    ).ok(),
  ).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto('/#/investments');
  await page.getByRole('button', { name: 'Manage classifications', exact: true }).first().click();
  const editor = page.getByRole('dialog', { name: 'Manage classifications', exact: true });
  await editor.getByRole('textbox', { name: 'New classification name', exact: true }).fill('Strategy');
  await editor.getByRole('button', { name: 'Add classification', exact: true }).click();
  await editor.getByRole('button', { name: 'Add group', exact: true }).click();
  await editor.getByRole('textbox', { name: 'Group name Group 1', exact: true }).fill('Core');
  await editor.getByRole('button', { name: 'Add group', exact: true }).click();
  await editor.getByRole('textbox', { name: 'Group name Group 2', exact: true }).fill('Satellite');
  expect(await editor.evaluate(element => element.scrollWidth <= element.clientWidth)).toBeTruthy();
  await editor.getByRole('button', { name: 'Save classifications', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await page.getByRole('button', { name: 'Assign holding groups', exact: true }).click();
  const bulk = page.getByRole('dialog', { name: 'Assign holding groups', exact: true });
  await bulk.getByRole('textbox', { name: 'Search holdings to assign', exact: true }).fill('Apple');
  await bulk.getByRole('button', { name: 'Select all matches', exact: true }).click();
  await bulk.getByRole('combobox', { name: 'Assign to group', exact: true }).click();
  await page.getByRole('option', { name: 'Core', exact: true }).click();
  await bulk.getByRole('button', { name: 'Assign group', exact: true }).click();
  await expect(bulk.getByText('Groups updated.', { exact: true })).toBeVisible();
  await bulk.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: /^AAPL,? Apple\b/ }).click();
  const assignment = page.getByRole('region', { name: 'Holding classifications', exact: true });
  await expect(assignment).toContainText('Current group: Core');
  await assignment.getByRole('combobox', { name: 'Assign to group', exact: true }).click();
  await page.getByRole('option', { name: 'Satellite', exact: true }).click();
  await assignment.getByRole('button', { name: 'Assign group', exact: true }).click();
  await expect(assignment).toContainText('Current group: Satellite');
  await page.goBack();
  await chooseView(page, 'Everything');
  const breakdown = page
    .locator('.card')
    .filter({ has: page.getByRole('heading', { name: 'Custom classifications', exact: true }) });
  await expect(breakdown.getByText('Satellite', { exact: true }).first()).toBeVisible();
  await expect(breakdown.getByText('Unassigned', { exact: true }).first()).toBeVisible();
  // The donut reads each part aloud with the arrow keys and shows its share in the middle; Escape lets go.
  const ring = breakdown.getByRole('group', { name: /point at a part, or use the arrow keys$/ });
  await ring.focus();
  await page.keyboard.press('ArrowRight');
  await expect(ring.locator('[aria-live]')).toContainText('%');
  await expect(ring.locator('.donut-share')).toContainText('%');
  await page.keyboard.press('Escape');
  await expect(ring.locator('.donut-share')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Allocation dimension', exact: true }).click();
  await page.getByRole('option', { name: 'Strategy', exact: true }).click();
  await page.getByRole('button', { name: 'Set targets', exact: true }).click();
  const targets = page.getByRole('dialog', { name: 'Allocation targets', exact: true });
  await targets.getByRole('textbox', { name: 'Core target', exact: true }).fill('100');
  await targets.getByRole('textbox', { name: 'Satellite target', exact: true }).fill('0');
  const unassigned = targets.getByRole('textbox', { name: 'Unassigned target', exact: true });
  // Text that isn't a number is never counted as 0%: the targets wait until it is one.
  await unassigned.fill('none');
  await expect(unassigned).toHaveAttribute('aria-invalid', 'true');
  await expect(targets.getByRole('status')).toHaveText('Enter a number.');
  await expect(targets.getByRole('button', { name: 'Save targets', exact: true })).toBeDisabled();
  await unassigned.fill('0');
  await targets.getByRole('button', { name: 'Save targets', exact: true }).click();
  await expect(targets).toHaveCount(0);
  await page.reload();
  await expect(breakdown.getByText('Satellite', { exact: true }).first()).toBeVisible();
  const saved = await (await page.request.get('/api/classifications')).json();
  const strategy = saved.classifications[0];
  const allocation = await (await page.request.get(`/api/allocation?dimension=${strategy.id}`)).json();
  expect(allocation.targets[strategy.groups[0].id]).toBe(100);
  await amounts(page, 'Hide');
  await expect(breakdown).toContainText('•••••');
  expect(await fitsWidth(page)).toBeTruthy();
});
