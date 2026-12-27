// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A London listing is quoted in pence: the holding's price, value, chart and list all turn it into pounds exactly
// once (1,234p is £12.34, never £1,234 or £0.12).
import { expect, test } from './clock';
import { EMPTY, loadWorkspace } from './setup';

test('a holding quoted in pence is valued in pounds once, the same on its page, chart and in the list', async ({
  page,
}) => {
  await loadWorkspace(page, EMPTY);
  // 10 units bought at £12.00; the synthetic listing's latest quote is 1,234p and its month runs from 1,205p.
  const added = await page.request.post('/api/holdings/add', {
    data: {
      symbol: 'EXLN.L',
      name: 'Example London Pence ETF',
      assetClass: 'ETF',
      currency: 'GBP',
      quantity: 10,
      price: 12,
      date: '2026-09-21',
    },
  });
  expect(added.ok(), await added.text()).toBeTruthy();
  const account = (await added.json()).workspace.accounts.find((item: { currency: string }) => item.currency === 'GBP');
  // Worked out here, not by the app: 10 × 1,234p ÷ 100.
  expect(account.amount).toBe('123.40');
  const fx = Number(account.fx);
  const inEuros = (pounds: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'EUR' }).format(Math.round(pounds * fx * 100) / 100);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/investments');
  const row = page.locator('tr').filter({ hasText: 'EXLN.L' });
  await expect(row).toContainText(inEuros(123.4));
  await row.getByRole('button', { name: /EXLN/ }).first().click();
  await expect(page).toHaveURL(/#\/investments\/holding/);
  const main = page.locator('main');
  await expect(main.getByText('£12.34', { exact: true }).first()).toBeVisible();
  await expect(main).toContainText('from £12.05 to £12.34');
  await expect(main).toContainText(inEuros(123.4));
  // What was paid, in its own currency: £12.00 a unit.
  await expect(main).toContainText('£12.00');
  await expect(main).toContainText(inEuros(120));
  // Never the pence figure as pounds, nor divided twice.
  await expect(main).not.toContainText(/£1,2\d\d\b|£12,340|£0\.12\b/);
});
