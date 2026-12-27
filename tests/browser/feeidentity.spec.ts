// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The costliest holdings in Fees read as securities: ticker and name where the trades agreed on them, the name alone
// where they didn't, with each amount and bar kept in view.
import { expect, test } from './clock';
import { chooseView } from './controls';
import { fitsWidth } from './setup';

const fees = {
  currency: 'EUR',
  commission: 9.5,
  spread: 0,
  other: 0,
  total: 9.5,
  share: 0.05,
  sources: [],
  holdings: [
    { name: 'Example One Incorporated Ordinary Shares Class A', amount: 5, symbol: 'EXO', isin: 'XX0000000031' },
    { name: 'Example Fund', amount: 3 },
    { name: 'A Holding With A Very Long Name That Cannot Fit On One Phone Line At All', amount: 1.5 },
  ],
  years: [],
  unknown: [],
  mixed: false,
};

for (const [width, scheme] of [
  [390, 'dark'],
  [1280, 'light'],
] as const) {
  test(`costliest holdings show who they are at ${width} px`, async ({ page }) => {
    await page.route('**/api/fees*', route => route.fulfill({ json: fees }));
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/#/investments');
    await chooseView(page, 'Everything');
    const card = page.locator('section.card', { has: page.getByRole('heading', { name: 'Fees', exact: true }) });
    const section = card.locator('div', { has: page.getByRole('heading', { name: 'Costliest holdings' }) }).last();
    const rows = section.getByRole('listitem');
    await expect(rows).toHaveCount(3);
    // A ticker the trades agreed on leads, with the full name beneath.
    await expect(rows.nth(0).locator('strong').first()).toHaveText('EXO');
    await expect(rows.nth(0)).toContainText('Example One Incorporated');
    await expect(rows.nth(0)).toContainText('€5.00');
    // No ticker known: the name alone, never another security's.
    await expect(rows.nth(1).locator('strong').first()).toHaveText('Example Fund');
    // A long name is cut, its amount still shown in full.
    await expect(rows.nth(2).getByText('€1.50')).toBeVisible();
    const amount = await rows.nth(2).getByText('€1.50').boundingBox();
    expect(amount && amount.x + amount.width).toBeLessThanOrEqual(width);
    await expect.poll(() => fitsWidth(page)).toBe(true);
  });
}
