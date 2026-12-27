// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A paged list shows 25 rows to a page, and turning the page from under the list keeps the list in view: a shorter
// last page doesn't leave you looking at what comes after the table.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { loadWorkspace } from './setup';

test('transactions page by 25, and the next page from the bottom pager brings the list back into view', async ({
  page,
}) => {
  const workspace = demoWorkspace();
  const day = workspace.transactions.at(-1)!.date;
  const rows = Array.from({ length: 60 }, (_, i) => ({
    id: `paged-${i}`,
    date: day,
    description: `Corner shop ${i + 1}`,
    amount: '3.00',
    kind: 'Expense',
    category: 'Groceries',
    accountId: 'cash',
  }));
  await loadWorkspace(page, { ...workspace, transactions: rows });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/#/cash-flow');
  const card = page.locator('section.card', { has: page.getByRole('heading', { name: 'Transactions', exact: true }) });
  await expect(card.getByText('1–25 of 60')).toHaveCount(2);
  const bottom = card.getByRole('navigation').last();
  for (const range of ['26–50 of 60', '51–60 of 60']) {
    await bottom.scrollIntoViewIfNeeded();
    await bottom.getByRole('button', { name: /next/i }).click();
    await expect(card.getByText(range).first()).toBeVisible();
    await expect.poll(async () => (await card.boundingBox())!.y).toBeGreaterThanOrEqual(0);
    await expect.poll(async () => (await card.boundingBox())!.y).toBeLessThan(200);
  }
});
