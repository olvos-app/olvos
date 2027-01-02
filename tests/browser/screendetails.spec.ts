// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Small things that must stay right across the pages: headings over scrolled rows, tables that fit, where a page starts,
// and text in other languages and directions.
import { expect, test } from './clock';
import { EMPTY, loadWorkspace } from './setup';

test('scrolled rows pass under the holdings’ headings, and Portfolios fits its card', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadWorkspace(page);
  await page.goto('/#/investments');
  const rows = page.locator('.holdings-table tbody tr');
  await expect(rows.nth(3)).toBeVisible();
  // The second row's source button is put right behind the heading.
  const covered = await rows.nth(1).evaluate(row => {
    const buttons = [...row.querySelectorAll<HTMLElement>('button:not(.holding-name, .row-open)')];
    const button = buttons.find(b => b.offsetHeight > 0)!;
    const head = row.closest('table')!.querySelector<HTMLElement>('thead')!;
    window.scrollBy({ top: button.getBoundingClientRect().top - 12, behavior: 'instant' });
    const box = button.getBoundingClientRect();
    return head.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
  });
  expect(covered).toBe(true);
  const portfolios = page.locator('.portfolios-table');
  await portfolios.scrollIntoViewIfNeeded();
  expect(await portfolios.evaluate(table => table.scrollWidth - table.parentElement!.clientWidth)).toBeLessThanOrEqual(
    0,
  );
});

test('the sample starts at the top of Overview', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  await page.goto('/#/overview');
  const start = page.getByRole('button', { name: /sample data/i });
  await start.scrollIntoViewIfNeeded();
  await start.click();
  await expect(
    page.getByText('You’re exploring sample data.').or(page.getByText("You're exploring sample data.")),
  ).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.locator('#main-content')).toBeFocused();
});

test('an account deleted from its page leaves the list’s address', async ({ page }) => {
  await loadWorkspace(page);
  await page.goto('/#/assets/home');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.getByRole('button', { name: /^Edit/ }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Delete…' }).click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page).toHaveURL(/#\/assets$/);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Accounts & assets' })).toBeVisible();
});

test('in Arabic, transfers are named in Arabic and a donut’s names sit by their colours', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('olvos-language', 'ar'));
  await loadWorkspace(page);
  await page.goto('/#/cash-flow');
  const row = page.locator('.transactions-table tbody tr').filter({ hasText: '640' }).first();
  await expect(row.locator('.chip').first()).not.toHaveText(/[A-Za-z]/);
  await expect(page.locator('.legend-row').first()).toHaveCSS('text-align', 'start');
});
