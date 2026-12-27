// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Comparing two yearly charges inside Fees: a what-if that is worked out as typed and saves nothing.
import { expect, test } from './clock';
import { chooseView } from './controls';
import { fitsWidth } from './setup';

const paid = {
  currency: 'EUR',
  commission: 12.5,
  spread: 0,
  other: 0,
  total: 12.5,
  share: 0.05,
  sources: [],
  holdings: [],
  years: [],
  unknown: [],
  mixed: false,
};

for (const width of [390, 1280]) {
  test(`two yearly charges compared over ten years at ${width}px, with nothing saved`, async ({ page }) => {
    await page.route('**/api/fees*', route => route.fulfill({ json: paid }));
    await page.setViewportSize({ width, height: 900 });
    // Typing into the comparison asks the server nothing and saves nothing.
    let watching = false;
    const asked: string[] = [];
    page.on('request', request => {
      if (watching && request.url().includes('/api/')) asked.push(request.url());
    });
    await page.goto('/#/investments');
    await chooseView(page, 'Everything');
    const card = page.locator('section.card', { has: page.getByRole('heading', { name: 'Fees', exact: true }) });
    await card.getByText('Compare two yearly charges').click();
    watching = true;
    await card.getByRole('textbox', { name: 'Starting amount (EUR)' }).fill('10000');
    await card.getByRole('textbox', { name: 'Charge A (% a year)' }).fill('1');
    await card.getByRole('textbox', { name: 'Charge B (% a year)' }).fill('0.2');
    // 10,000 at 1% and at 0.2% a year, no growth: 9,043.82 and 9,801.80, 757.98 apart.
    await expect(card.getByRole('status')).toContainText('€757.98 apart after 10 years');
    await expect(card.getByRole('status')).toContainText('€9,043.82');
    await expect(card.getByRole('status')).toContainText('€9,801.80');
    // Growth first, then the charge, each year.
    await card.getByRole('textbox', { name: 'Growth first (% a year, optional)' }).fill('5');
    await expect(card.getByRole('status')).toContainText('€1,234.66 apart after 10 years');
    // Out of range: said, never a figure.
    await card.getByRole('textbox', { name: 'Charge A (% a year)' }).fill('100');
    await expect(card.getByRole('status')).toContainText('charges from 0 to under 100%');
    await expect(card.getByRole('status')).not.toContainText('apart after');
    expect(asked).toEqual([]);
    await expect.poll(() => fitsWidth(page)).toBe(true);
  });
}

test('with no fees recorded, or the record not read, the comparison is still there on request', async ({ page }) => {
  let fail = false;
  await page.route('**/api/fees*', route =>
    fail
      ? route.fulfill({ status: 500, json: { error: 'x' } })
      : route.fulfill({ json: { ...paid, commission: 0, total: 0 } }),
  );
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/#/investments');
  await chooseView(page, 'Everything');
  const card = page.locator('section.card', { has: page.getByRole('heading', { name: 'Fees', exact: true }) });
  // What was recorded and the what-if stay apart: none paid, and the comparison closed until asked for.
  await expect(card).toContainText('No fees reported for this period');
  const gap = card.locator('details', { hasText: 'Compare two yearly charges' });
  await expect(gap).not.toHaveAttribute('open');
  await gap.getByText('Compare two yearly charges').click();
  await card.getByRole('textbox', { name: 'Starting amount (EUR)' }).fill('10000');
  await card.getByRole('textbox', { name: 'Charge A (% a year)' }).fill('1');
  await card.getByRole('textbox', { name: 'Charge B (% a year)' }).fill('0.2');
  await expect(card.getByRole('status')).toContainText('€757.98 apart after 10 years');
  // A failed read says so with a retry, never "no fees", and the comparison is still offered beside it.
  fail = true;
  await page.reload();
  await chooseView(page, 'Everything');
  await expect(card.getByRole('button', { name: /Try again/ })).toBeVisible();
  await expect(card).not.toContainText('No fees reported');
  await expect(card.getByText('Compare two yearly charges')).toBeVisible();
});
