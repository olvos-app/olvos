// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Spending events: name a date range, see what it cost next to an ordinary day, jump to its period, remove it.
import { expect, test } from './clock';
import { chooseView } from './controls';

test('a trip adds up its days and its tag, then opens as the reporting period', async ({ page }) => {
  const now = new Date();
  const day = (back: number) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - back)).toISOString().slice(0, 10);
  const row = (id: string, back: number, category: string, amount: string, extra: Record<string, unknown> = {}) => ({
    id,
    accountId: 'bank',
    date: day(back),
    description: category.toUpperCase(),
    amount,
    kind: 'Expense',
    category,
    ...extra,
  });
  const transactions = [
    // Thirty ordinary days at 10 a day before the trip.
    ...Array.from({ length: 30 }, (_, i) => row(`u${i}`, 40 + i, 'Groceries', '10.00')),
    row('flight', 60, 'Travel', '200.00', { tags: ['Island week'] }),
    row('hotel', 38, 'Travel', '300.00'),
    row('dinner', 36, 'Restaurants', '50.00'),
    row('after', 30, 'Groceries', '20.00'),
  ];
  const account = {
    id: 'bank',
    name: 'Everyday',
    institution: 'Example Bank',
    kind: 'Cash',
    currency: 'EUR',
    amount: '900.00',
    asOf: day(0),
    fx: '1',
    fxDate: day(0),
  };
  const saved = await page.request.post(`/api/workspace`, {
    data: { version: 1, demo: false, accounts: [account], transactions },
  });
  expect(saved.ok()).toBeTruthy();

  await page.goto('/#/cash-flow');
  await chooseView(page, 'Review');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Spending events' }) });
  await card.getByRole('button', { name: 'Add an event' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add an event' });
  await dialog.getByLabel('Name').fill('Island week');
  await dialog.getByLabel('From').fill(day(39));
  await dialog.getByLabel('To').fill(day(33));
  await expect(dialog.getByText(/Anything tagged “Island week” counts too/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Save event' }).click();

  // 300 + 50 in the window plus the tagged flight, over 7 days; the usual day before it was 10.
  const event = card.locator('.spending-event', { hasText: 'Island week' });
  await expect(event).toContainText('€550.00');
  await expect(event).toContainText('7 days');
  await expect(event).toContainText(/a day, 7\.9× your usual day/);
  await expect(event).toContainText('Travel: €500.00');
  await expect(event.getByText('3 payments')).toBeVisible();

  await event.getByRole('button', { name: 'See this period' }).click();
  await expect(page.locator('.cash-transactions')).toContainText('Restaurants');
  await expect(page.locator('.cash-transactions')).not.toContainText('Groceries');

  await event.getByRole('button', { name: 'Edit Island week' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit event' });
  await edit.getByRole('button', { name: 'Remove event' }).click();
  await edit.getByRole('button', { name: 'Confirm removal' }).click();
  await expect(card.getByText('Island week')).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Add an event' })).toBeVisible();
});
