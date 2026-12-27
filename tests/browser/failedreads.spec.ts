// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A read or a save that fails says so, offers to try again, and never looks like there is nothing.
import { expect, test } from './clock';
import { chooseView, openSchedule } from './controls';
import { EMPTY, loadWorkspace } from './setup';

test.beforeEach(async ({ page }) => {
  await loadWorkspace(page);
});

test('investment activity that could not be read is not "no activity", and a failed page keeps the rows', async ({
  page,
}) => {
  const row = (n: number) => ({
    date: '2026-10-01',
    kind: 'Dividend',
    description: `Example dividend ${n}`,
    amount: '1.00',
    currency: 'EUR',
    accountId: 'a',
    accountName: 'Example broker',
  });
  let fail = true;
  await page.route('**/api/history', route => {
    if (route.request().postDataJSON().kind !== 'activity') return route.fallback();
    if (fail) return route.fulfill({ status: 500, json: { error: 'Failed.' } });
    const { page: at } = route.request().postDataJSON();
    return route.fulfill({ json: { rows: [row(at)], total: 60, page: at, pages: 3, pageSize: 25 } });
  });
  await page.goto('/#/investments');
  await chooseView(page, 'Activity');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Activity', exact: true }) });
  await expect(card.getByRole('alert')).toContainText('your investment activity');
  await expect(card).not.toContainText('No activity matches.');
  fail = false;
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(card).toContainText('Example dividend 0');
  fail = true;
  await card.getByRole('button', { name: 'Next page' }).click();
  await expect(card.getByRole('alert')).toBeVisible();
  await expect(card).toContainText('Example dividend 0');
  fail = false;
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(card).toContainText('Example dividend 1');
  await expect(card.getByRole('alert')).toHaveCount(0);
});

test('a saved plan that could not be read is not offered a new save over it', async ({ page }) => {
  let fail = true;
  await page.route('**/api/planning/projection', route =>
    fail ? route.fulfill({ status: 500, json: { error: 'Failed.' } }) : route.fallback(),
  );
  await page.goto('/#/planning/growth');
  const card = page
    .locator('.card')
    .filter({ has: page.getByRole('heading', { name: 'Your plan against what happened' }) });
  await expect(card.getByRole('alert')).toContainText('your saved plan');
  await expect(card.getByRole('button', { name: 'Save as my plan' })).toHaveCount(0);
  fail = false;
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(card.getByRole('button', { name: /Save as my plan|Replace with these numbers/ })).toBeVisible();
});

test('a planned buy saved but not noted on the plan is not offered again: only the note is retried', async ({
  page,
}) => {
  await loadWorkspace(page, EMPTY);
  // Something held already, so the page has its views.
  const first = { symbol: 'EXTWO.DE', name: 'Example Two', assetClass: 'ETF', currency: 'EUR' };
  expect(
    (
      await page.request.post('/api/holdings/add', { data: { ...first, quantity: 1, price: 5, date: '2026-10-01' } })
    ).ok(),
  ).toBeTruthy();
  const line = {
    name: 'Example Shares',
    every: 'month',
    day: 1,
    perBuy: 100,
    symbol: 'EXON.DE',
    symbolCurrency: 'EUR',
    assetClass: 'Stock',
  };
  expect((await page.request.post('/api/plan/save', { data: { currency: 'EUR', lines: [line] } })).ok()).toBeTruthy();
  let fail = true;
  await page.route('**/api/plan/record', route =>
    fail ? route.fulfill({ status: 500, json: { error: 'Failed.' } }) : route.fallback(),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/planning/month');
  await openSchedule(page);
  const row = page.locator('.plan-row').filter({ hasText: 'Example Shares' }).first();
  await row.getByRole('button', { name: /^Record .* bought$/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a holding' });
  await dialog.getByLabel('How many').fill('1');
  await dialog.getByLabel('Price per unit').fill('100');
  await dialog.getByRole('button', { name: 'Add holding', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row.getByRole('alert')).toContainText('The buy is saved in your holdings');
  await expect(row.getByRole('button', { name: /^Record .* bought$/ })).toHaveCount(0);
  fail = false;
  await row.getByRole('button', { name: 'Note it on the plan' }).click();
  await expect(row).toContainText('In your holdings up to');
  const { entries } = await (await page.request.post('/api/holdings/entries', { data: {} })).json();
  expect(entries.filter((e: { symbol: string }) => e.symbol === 'EXON.DE')).toHaveLength(1);
});
