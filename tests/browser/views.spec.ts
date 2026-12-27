// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Named layouts persist and stay independent of presets, Custom edits and other pages.
import { expect, type Page, test } from './clock';
import { chartStyle, dialogStepsGone } from './controls';
import { fitsWidth } from './setup';
async function pickView(page: Page, label: string, name: string) {
  const combo = page.getByRole('combobox', { name: label, exact: true });
  const group = page.getByRole('group', { name: label, exact: true });
  await expect(combo.or(group)).toBeVisible();
  if (await combo.count()) {
    await combo.click();
    await page.getByRole('option', { name, exact: true }).click();
  } else {
    await page.getByRole('group', { name: label, exact: true }).getByRole('button', { name, exact: true }).click();
  }
}
test('overview views save, load, update, rename and delete without losing the current layout', async ({ page }) => {
  await page.goto('/#/overview');
  await page.getByRole('button', { name: 'Saved views', exact: true }).click();
  const manager = page.getByRole('dialog', { name: 'Saved views', exact: true });
  await manager.getByRole('textbox', { name: 'View name', exact: true }).fill('Essentials');
  await manager.getByRole('button', { name: 'Save current layout', exact: true }).click();
  await expect(manager.getByRole('alert')).toContainText('used by a preset');
  await manager.getByRole('textbox', { name: 'View name', exact: true }).fill('Daily finances');
  await manager.getByRole('button', { name: 'Save current layout', exact: true }).click();
  await expect(manager.getByRole('status')).toContainText('Current layout saved');
  await manager.getByRole('textbox', { name: 'View name', exact: true }).fill('daily finances');
  await manager.getByRole('button', { name: 'Save current layout', exact: true }).click();
  await expect(manager.getByRole('alert')).toContainText('already exists');
  await page.keyboard.press('Escape');
  const picker = page.getByRole('group', { name: 'Overview view', exact: true });
  await pickView(page, 'Overview view', 'Spending');
  await expect(page.locator('[data-widget="change"]')).toHaveCount(0);
  await pickView(page, 'Overview view', 'Daily finances');
  await expect(page.locator('[data-widget="change"]')).toBeVisible();
  await page.getByRole('button', { name: 'Customise', exact: true }).click();
  await page.getByRole('button', { name: 'Remove What moved your investments', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Saved views', exact: true }).click();
  let row = manager.getByRole('region', { name: 'Daily finances', exact: true });
  await row.getByRole('button', { name: 'Update from current', exact: true }).click();
  await row.getByRole('button', { name: 'Rename', exact: true }).click();
  await manager.getByRole('textbox', { name: 'View name', exact: true }).fill('Morning check');
  await manager.getByRole('button', { name: 'Rename', exact: true }).click();
  row = manager.getByRole('region', { name: 'Morning check', exact: true });
  await row.getByRole('button', { name: 'Load', exact: true }).click();
  await dialogStepsGone(page);
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Overview view', exact: true })).toHaveText('Morning check');
  await expect(page.locator('[data-widget="change"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Saved views', exact: true }).click();
  await row.getByRole('button', { name: 'Delete…', exact: true }).click();
  await row.getByRole('button', { name: 'Delete view', exact: true }).click();
  await page.keyboard.press('Escape');
  await dialogStepsGone(page);
  await page.reload();
  await expect(page.locator('[data-widget="change"]')).toHaveCount(0);
  const combo = page.getByRole('combobox', { name: 'Overview view', exact: true });
  const custom = picker.getByRole('button', { name: 'Custom', exact: true });
  // A phone can draw the buttons once before it measures its width and swaps in the dropdown.
  await expect(async () => {
    if (await combo.count()) await expect(combo).toHaveText('Custom', { timeout: 500 });
    else await expect(custom).toHaveAttribute('aria-pressed', 'true', { timeout: 500 });
  }).toPass();
});
test('page snapshots restore section visibility and fit a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  await page.getByRole('button', { name: 'Saved views', exact: true }).click();
  const manager = page.getByRole('dialog', { name: 'Saved views', exact: true });
  const viewName = 'Retirement'.repeat(6);
  await manager.getByRole('textbox', { name: 'View name', exact: true }).fill(viewName);
  await manager.getByRole('button', { name: 'Save current layout', exact: true }).click();
  expect(await manager.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  await page.keyboard.press('Escape');
  await pickView(page, 'Page view', 'Returns');
  await expect(page.getByRole('heading', { name: 'Holdings', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Saved views', exact: true }).click();
  await manager
    .getByRole('region', { name: viewName, exact: true })
    .getByRole('button', { name: 'Load', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Holdings', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Performance', exact: true })).toHaveCount(0);
  expect(await fitsWidth(page)).toBeTruthy();
  await dialogStepsGone(page);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Holdings', exact: true })).toBeVisible();
});

test('planning saved views close before the parent customization dialog', async ({ page }) => {
  await page.goto('/#/planning');
  await page.getByRole('button', { name: 'Customise', exact: true }).click();
  const customize = page.getByRole('dialog', { name: 'Customise this page', exact: true });
  // By keyboard: Safari doesn't focus a button on click, so there would be nothing to return to.
  await customize.getByRole('button', { name: 'Saved views', exact: true }).focus();
  await page.keyboard.press('Enter');
  const manager = page.getByRole('dialog', { name: 'Saved views', exact: true });
  await manager.getByRole('textbox', { name: 'View name', exact: true }).fill('Retirement tools');
  await manager.getByRole('button', { name: 'Save current layout', exact: true }).click();
  await expect(manager.getByRole('status')).toContainText('saved');
  await page.keyboard.press('Escape');
  await expect(manager).toHaveCount(0);
  await expect(customize).toBeVisible();
  await expect(customize.getByRole('button', { name: 'Saved views', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(customize).toHaveCount(0);
});

test('a saved view brings back its chart styles', async ({ page }) => {
  await page.goto('/#/overview');
  await pickView(page, 'Overview view', 'Investing');
  const allocation = page.locator('.allocation-chart').first();
  await chartStyle(allocation, 'Bars');
  await page.getByRole('button', { name: 'Saved views', exact: true }).click();
  const manager = page.getByRole('dialog', { name: 'Saved views', exact: true });
  await manager.getByRole('textbox', { name: 'View name', exact: true }).fill('As bars');
  await manager.getByRole('button', { name: 'Save current layout', exact: true }).click();
  await expect(manager.getByRole('status')).toContainText('Current layout saved');
  await page.keyboard.press('Escape');
  await chartStyle(allocation, 'Donut');
  await expect(allocation.locator('.allocation-bar')).toHaveCount(0);
  await page.getByRole('button', { name: 'Saved views', exact: true }).click();
  await manager
    .getByRole('region', { name: 'As bars', exact: true })
    .getByRole('button', { name: 'Load', exact: true })
    .click();
  await expect(allocation.locator('.chart-view')).toHaveAccessibleName('View: Bars');
  expect(await allocation.locator('.allocation-bar').count()).toBeGreaterThan(0);
});
