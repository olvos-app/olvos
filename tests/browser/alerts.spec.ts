// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Alerts: the overview card, dismissing, and the settings behind them.
import { expect, test } from './clock';
import { amounts, moreTab, openFromBar } from './controls';
import { fitsWidth } from './setup';

test('alerts open, review a budget, dismiss persistently and expose workspace switches on a phone', async ({
  page,
}) => {
  expect(
    (await page.request.post('/api/budgets/save', { data: { currency: 'EUR', limits: { Groceries: '1' } } })).ok(),
  ).toBeTruthy();
  const result = await (await page.request.get('/api/alerts')).json();
  const alert = result.items.find(
    (item: { kind: string; title: string }) => item.kind === 'budget' && item.title.startsWith('Groceries'),
  );
  expect(alert).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/#/overview');
  // On a phone the alerts are in More, whose tab says something waits.
  await expect(moreTab(page)).toHaveAccessibleName(/^More pages, \d+ waiting for a look$/);
  await amounts(page, 'Hide');
  await openFromBar(page, 'alerts');
  const dialog = page.getByRole('dialog', { name: 'Alerts', exact: true });
  const item = dialog.getByRole('listitem').filter({ hasText: alert.title });
  await expect(item).toBeVisible();
  await item.getByRole('button', { name: 'View budget', exact: true }).click();
  await expect(page).toHaveURL(/cash-flow\?section=budgets/);
  await expect(dialog).not.toBeVisible();
  await expect(page.locator('#cash-flow-budgets')).toBeInViewport();
  await openFromBar(page, 'alerts');
  await dialog.getByRole('button', { name: `Dismiss ${alert.title}`, exact: true }).click();
  await expect(dialog.getByText(alert.title, { exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(moreTab(page)).toBeFocused();
  // A fresh load on a page that doesn't scroll itself: Cash flow keeps scrolling while it loads, and a click then
  // can miss the bell.
  await page.goto('about:blank');
  await page.goto('/#/overview');
  await openFromBar(page, 'alerts');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('status')).toHaveCount(0);
  await expect(dialog.getByText(alert.title, { exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Alert settings', exact: true }).click();
  const setting = page.getByRole('switch', { name: 'Upcoming bills', exact: true });
  await expect(setting).toHaveAttribute('aria-checked', 'false');
  await setting.click();
  await expect(setting).toHaveAttribute('aria-checked', 'true');
  await page.reload();
  await expect(setting).toHaveAttribute('aria-checked', 'true');
  expect(await fitsWidth(page)).toBeTruthy();
});

test('an alert snoozed for a day leaves the bell, and a kind switched off takes its alerts with it', async ({
  page,
}) => {
  expect(
    (
      await page.request.post('/api/budgets/save', {
        data: { currency: 'EUR', limits: { Groceries: '1', Utilities: '1', 'Food & drink': '1', Subscriptions: '1' } },
      })
    ).ok(),
  ).toBeTruthy();
  const budgets = (await (await page.request.get('/api/alerts')).json()).items.filter(
    (item: { kind: string }) => item.kind === 'budget',
  );
  expect(budgets.length).toBeGreaterThan(1);
  await page.goto('/#/overview');
  await openFromBar(page, 'alerts');
  const dialog = page.getByRole('dialog', { name: 'Alerts', exact: true });
  await dialog.getByRole('button', { name: `Snooze ${budgets[0].title} for one day`, exact: true }).click();
  await expect(dialog.getByText(budgets[0].title, { exact: true })).toHaveCount(0);
  await expect(dialog.getByText(budgets[1].title, { exact: true })).toBeVisible();
  const after = (await (await page.request.get('/api/alerts')).json()).items;
  expect(after.some((item: { id: string }) => item.id === budgets[0].id)).toBeFalsy();
  await dialog.getByRole('button', { name: 'Alert settings', exact: true }).click();
  const budgetSwitch = page.getByRole('switch', { name: 'Budget limits', exact: true });
  await expect(budgetSwitch).toHaveAttribute('aria-checked', 'true');
  await budgetSwitch.click();
  await expect(budgetSwitch).toHaveAttribute('aria-checked', 'false');
  const left = (await (await page.request.get('/api/alerts')).json()).items;
  expect(left.filter((item: { kind: string }) => item.kind === 'budget')).toHaveLength(0);
  const settings = page.url();
  await page.goto('/#/overview');
  await openFromBar(page, 'alerts');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(budgets[1].title, { exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.goto(settings);
  await budgetSwitch.click();
  await expect(budgetSwitch).toHaveAttribute('aria-checked', 'true');
});

test('alerts speak German on a German page', async ({ page }) => {
  expect(
    (
      await page.request.post('/api/budgets/save', {
        data: { currency: 'EUR', limits: { Groceries: '1', Shopping: '1', Transport: '1', Health: '1' } },
      })
    ).ok(),
  ).toBeTruthy();
  await page.addInitScript(() => localStorage.setItem('olvos-language', 'de'));
  // The bell where a bar shows it (on a phone it is in More, in English tests above).
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/overview');
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await page.getByRole('button', { name: /^Hinweise(?: \(\d+\))?$/ }).click();
  const item = page
    .getByRole('listitem')
    .filter({ hasText: /ist über dem Budget/ })
    .first();
  await expect(item).toBeVisible();
  await expect(item.getByRole('button', { name: 'Budget ansehen', exact: true })).toBeVisible();
  await expect(page.getByText(/is over budget$/)).toHaveCount(0);
  await expect(page.getByText(/^(Groceries|Shopping|Transport|Health) ist über dem Budget/)).toHaveCount(0);
});

test('the bill reminder window is a short list with no search box, the saved choice marked', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/settings/alerts');
  const field = page.getByRole('combobox', { name: 'Bill reminder window', exact: true });
  await field.click();
  const options = page.getByRole('option');
  await expect(options).toHaveCount(9);
  await expect(page.getByRole('searchbox').or(page.getByPlaceholder('Search…'))).toHaveCount(0);
  await expect(page.getByRole('option', { selected: true })).toHaveCount(1);
  await page.keyboard.press('Escape');
});
