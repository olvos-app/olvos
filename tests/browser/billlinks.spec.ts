// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A bill due on Overview opens its own payment's details on Cash flow; one that's gone says so. Sample data only.
import { expect, test } from './clock';

test('a bill due on Overview opens that payment’s details on Cash flow, by keyboard too', async ({ page }) => {
  await page.goto('/#/overview');
  const bill = page.locator('button.upcoming-link').first();
  await expect(bill).toBeVisible();
  const name = (await bill.locator('.upcoming-name').textContent())!.replace(/Overdue$/, '').trim();
  await bill.focus();
  await page.keyboard.press('Enter');
  // The address names the bill only until its details open, so the details are what tells.
  await expect(page).toHaveURL(/#\/cash-flow/);
  const details = page.getByRole('dialog', { name, exact: true });
  await expect(details).toBeVisible();
  // Keyboard focus moves into the details (from the page heading the move to Cash flow focuses first).
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);
  // Closed, it stays closed and the address no longer names it, so a reload opens nothing; Back goes to Overview.
  await page.keyboard.press('Escape');
  await expect(details).toHaveCount(0);
  await expect(page).not.toHaveURL(/bill=/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/overview/);
});

test('a bill that is gone says so and opens no other', async ({ page }) => {
  await page.goto('/#/cash-flow?section=insights&bill=not-a-payment');
  await expect(page.getByText('That payment isn’t among your recurring payments any more.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('bills the card doesn’t list are counted, one press from the full list', async ({ page }) => {
  const recurring = await (await page.request.post('/api/recurring', { data: {} })).json();
  const due: number = recurring.upcoming.items.length;
  await page.goto('/#/overview');
  const card = page.locator('.upcoming-link').first().locator('xpath=ancestor::*[contains(@class,"card")][1]');
  await expect(card).toBeVisible();
  const listed = await card.locator('.upcoming-link').count();
  expect(due, 'the sample has more bills due than the card lists').toBeGreaterThan(listed);
  const more = card.getByRole('button', {
    name: `${due - listed} more bill${due - listed === 1 ? '' : 's'}`,
    exact: true,
  });
  await more.click();
  await expect(page).toHaveURL(/#\/cash-flow\?section=insights/);
});

test('on a touch screen a bill’s details open with no field taking the keyboard', async ({ page }) => {
  test.skip(!(await page.evaluate(() => matchMedia('(hover: none) and (pointer: coarse)').matches)), 'touch only');
  await page.goto('/#/overview');
  const bill = page.locator('button.upcoming-link').first();
  const name = (await bill.locator('.upcoming-name').textContent())!.replace(/Overdue$/, '').trim();
  await bill.click();
  const details = page.getByRole('dialog', { name, exact: true });
  await expect(details).toBeVisible();
  await expect(details).toBeFocused();
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('INPUT');
});
