// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The shell: dialogs, customising Overview, the period, routes and value history.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { accountAction, chooseView, moreTab } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

test('dialogs: dropdowns close first on Escape, then the dialog, and focus returns to the opener', async ({ page }) => {
  // Real data: the sample takes no new account.
  await loadWorkspace(page, { ...demoWorkspace(), demo: false });
  await page.goto('/#/assets');
  const add = page.getByRole('button', { name: 'Add account or asset', exact: true });
  // By keyboard: Safari doesn't focus a button on click, so there would be nothing to return to.
  await add.focus();
  await page.keyboard.press('Enter');
  await page
    .getByRole('dialog', { name: 'What would you like to add?', exact: true })
    .getByRole('button', { name: /^Property/ })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Add property', exact: true });
  await expect(dialog.getByPlaceholder('e.g. Apartment')).toBeVisible();
  await page.getByRole('combobox', { name: 'Currency', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(add).toBeFocused();
  await loadWorkspace(page);
});

test('customise overview: remove, cancel, save, persist and reset widgets', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto('/#/overview');
  await chooseView(page, 'Investing', page, 'Overview view');
  const allocation = page.locator('[data-widget="allocation"]');
  await page.getByRole('button', { name: 'Customise', exact: true }).click();
  await page.getByRole('button', { name: 'Options for Largest holdings', exact: true }).click();
  await page.getByRole('combobox', { name: 'Rows to show', exact: true }).click();
  await page.getByRole('option', { name: '4', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Customise', exact: true }).click();
  await page.getByRole('button', { name: 'Options for Largest holdings', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Rows to show', exact: true })).toHaveText('4');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();

  await expect(allocation).toBeVisible();
  await page.getByRole('button', { name: 'Customise', exact: true }).click();
  await page.getByRole('button', { name: 'Remove Where your money is', exact: true }).click();
  await expect(allocation).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(allocation).toBeVisible();

  await page.getByRole('button', { name: 'Customise', exact: true }).click();
  await page.getByRole('button', { name: 'Remove Where your money is', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.reload();
  await expect(page.locator('[data-widget="change"]')).toBeVisible();
  await expect(allocation).toHaveCount(0);

  await page.getByRole('button', { name: 'Customise', exact: true }).click();
  await page
    .getByRole('toolbar', { name: 'Customise overview' })
    .getByRole('button', { name: 'Where your money is', exact: true })
    .click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(allocation).toBeVisible();
  await page.getByRole('button', { name: 'Customise', exact: true }).click();
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.locator('[data-widget="change"]')).toBeVisible();
  await chooseView(page, 'Everything', page, 'Overview view');
  await expect(page.locator('[data-widget]')).toHaveCount(21);
  await chooseView(page, 'Spending', page, 'Overview view');
  await expect(page.locator('[data-widget="holdings"]')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('[data-widget="budgets"]')).toBeVisible();
  await chooseView(page, 'Everything', page, 'Overview view');
});

test('responsive layout has no horizontal overflow and the mobile menu navigates', async ({ page }) => {
  for (const [path, title] of [
    ['/#/overview', 'Overview'],
    ['/#/investments', 'Investments'],
    ['/#/cash-flow', 'Cash flow'],
    ['/#/assets', 'Accounts & assets'],
    ['/#/sources', 'Sources'],
  ]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: title, exact: true, level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
    for (const width of [390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await expect
        .poll(() => fitsWidth(page), {
          message: `${path} at ${width}px`,
        })
        .toBeTruthy();
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Open navigation', exact: true })).toHaveCount(0);
  // The More sheet opens the pages the tab bar doesn't have; the tab bar opens its own.
  await moreTab(page).click();
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: 'Markets', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Markets', exact: true, level: 1 })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Quick navigation' })
    .getByRole('button', { name: 'Cash flow', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Cash flow', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reports', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'More actions', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Import', exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Reports', exact: true }).click();
  await expect(page).toHaveURL(/#\/cash-flow\/reports$/);
});

test('period picker steps and presets, routes survive reload and history, old links redirect', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/overview');
  const dates = page.getByRole('button', { name: /reporting dates$/ });
  const original = await dates.innerText();
  await page.getByRole('button', { name: 'Previous period', exact: true }).click();
  await expect(dates).not.toHaveText(original);
  await page.getByRole('button', { name: 'Next period', exact: true }).click();
  await expect(dates).toHaveText(original);
  for (const preset of ['Last 7 days', 'Year to date']) {
    await dates.click();
    await page.getByRole('button', { name: preset, exact: true }).click();
    await page.getByRole('button', { name: 'Apply period', exact: true }).click();
    const applied = await dates.innerText();
    await dates.click();
    await page.getByRole('button', { name: 'Apply period', exact: true }).click();
    await expect(dates).toHaveText(applied);
  }

  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await nav.getByRole('button', { name: 'Cash flow', exact: true }).click();
  await expect(page).toHaveURL(/#\/cash-flow$/);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Cash flow', exact: true, level: 1 })).toBeVisible();
  await nav.getByRole('button', { name: 'Investments', exact: true }).click();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Cash flow', exact: true, level: 1 })).toBeVisible();
  await page.goto('/#/transactions');
  await expect(page.getByRole('heading', { name: 'Cash flow', exact: true, level: 1 })).toBeVisible();
  await nav.getByRole('button', { name: 'Sources', exact: true }).click();
  await expect(dates).toHaveCount(0);
});

test('an account opens on the page that owns it, and an address naming the other page moves there', async ({
  page,
}) => {
  await page.goto('/#/cash-flow/cash');
  await expect(page.getByRole('heading', { name: 'Everyday account', exact: true, level: 1 })).toBeVisible();
  // Once the accounts are in, an account shown on the wrong page would move at once.
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/#\/cash-flow\/cash$/);
  await page.goto('/#/cash-flow/card');
  await expect(page.getByRole('heading', { name: 'Credit card', exact: true, level: 1 })).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/#\/cash-flow\/card$/);
  await page.goto('/#/investments/cash');
  await expect(page).toHaveURL(/#\/cash-flow\/cash$/);
  await page.goto('/#/cash-flow/ibkr');
  await expect(page).toHaveURL(/#\/investments\/ibkr$/);
});

test('valuation history: update a manual asset, then remove the update', async ({ page }) => {
  const home = {
    id: 'home',
    name: 'Harbour Flat',
    institution: 'Manual',
    kind: 'Property',
    currency: 'EUR',
    amount: '200000.00',
    asOf: '2025-01-15',
    fx: '1',
    fxDate: '2025-01-15',
  };
  const api = '/api/workspace';
  const saved = await page.request.post(api, { data: { version: 1, demo: false, accounts: [home], transactions: [] } });
  expect(saved.ok()).toBeTruthy();
  await page.goto('/#/assets');
  await expect(page.getByText('1 value over three months old')).toBeVisible();
  await accountAction(page, 'Harbour Flat', 'Update value');
  const dialog = page.getByRole('dialog', { name: 'Update Harbour Flat' });
  await dialog.getByLabel(/Value/).fill('230000');
  await dialog.getByRole('button', { name: 'Save value' }).click();
  const past = dialog.getByRole('list', { name: 'Past values' });
  await expect(past.getByRole('listitem')).toHaveCount(2);
  await expect(past.getByText(/\+€30,000/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('1 value over three months old')).toHaveCount(0);
  await accountAction(page, 'Harbour Flat', 'Update value');
  await past
    .getByRole('button', { name: /Delete value/ })
    .first()
    .click();
  await expect(past.getByRole('listitem')).toHaveCount(1);
  // Own half of it: totals count half, and the full value stays visible.
  await page.getByRole('dialog', { name: 'Update Harbour Flat' }).getByRole('button', { name: 'Done' }).click();
  // On a slow device a field can be chosen before the dialog sets its first focus, and it must keep it.
  await page.evaluate(() => {
    const { setTimeout: later } = window;
    window.setTimeout = ((run: () => void, ms?: number) => later(run, ms === 0 ? 300 : ms)) as typeof window.setTimeout;
  });
  await accountAction(page, 'Harbour Flat', 'Edit');
  await page.getByText('More options', { exact: true }).click();
  await page.getByLabel(/Your share/).focus();
  await page.waitForTimeout(500);
  await expect(page.getByLabel(/Your share/)).toBeFocused();
  await page.getByLabel(/Your share/).fill('50');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/50% of €200,000/)).toBeVisible();
  await expect(page.getByText('€100,000.00').first()).toBeVisible();
});
