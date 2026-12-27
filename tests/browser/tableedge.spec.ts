// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// On a phone a table whose last columns are hidden still keeps its last figures off the card's edge.
import { expect, test } from './clock';

test('the Portfolios table on a phone leaves room after its last column on show', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  const card = page.locator('section.card', { has: page.getByRole('heading', { name: 'Portfolios', exact: true }) });
  await expect(card.locator('tbody tr').first()).toBeVisible();
  const gaps = await card.evaluate(c => {
    const edge = c.getBoundingClientRect().right;
    return [...c.querySelectorAll('tbody tr')].map(row => {
      const shown = [...row.children].filter(cell => getComputedStyle(cell).display !== 'none').at(-1)!;
      const text = document.createRange();
      text.selectNodeContents(shown);
      return edge - text.getBoundingClientRect().right;
    });
  });
  for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(16);
});
