// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A pension pot's dated entries: each named, with its units, price and payer, and a typed price never read as money.
import { expect, test } from './clock';
import { choose } from './controls';
import { EMPTY, fitsWidth, loadWorkspace } from './setup';

const LONG = 'Example Global Equity Index Fund Accumulation Class C Pension Series 4';

for (const [width, scheme] of [
  [390, 'dark'],
  [1280, 'light'],
] as const) {
  test(`a fund's entries in a pot read as a timeline at ${width} in ${scheme}`, async ({ page }) => {
    await loadWorkspace(page, EMPTY);
    const pot = { name: 'Example Workplace Pension Scheme with a rather long provider name' };
    for (const [quantity, price, date, contributor] of [
      [12.3456, 2.1, '2026-03-10', 'you'],
      [6.1, 2.1, '2026-03-10', 'employer'],
      [11.002, 2.2, '2026-05-10', null],
      [-1.5, 2.25, '2026-06-10', null],
    ] as const) {
      const added = await page.request.post('/api/holdings/add', {
        data: {
          symbol: 'GB00EXAMPLE21',
          name: LONG,
          assetClass: 'Fund',
          currency: 'GBP',
          quantity,
          price,
          date,
          contributor,
          pot,
        },
      });
      expect(added.ok(), await added.text()).toBeTruthy();
    }
    const priced = await page.request.post('/api/holdings/price', {
      data: { symbol: 'GB00EXAMPLE21', currency: 'GBP', price: 2.35, date: '2026-08-31' },
    });
    expect(priced.ok()).toBeTruthy();
    await page.route('**/api/markets/chart', route =>
      route.fulfill({ status: 404, json: { error: 'No prices for this asset.' } }),
    );
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/#/investments');
    await page.reload();
    await page
      .getByRole('button', { name: /Example Global Equity/ })
      .first()
      .click();

    // Its prices are typed, never fetched: no retry that can't find one.
    const card = page.getByRole('region', { name: 'Price', exact: true });
    await expect(card).toContainText(
      'Its prices are the ones you add with New price, in the menu beside Record a buy.',
    );
    await expect(card.getByRole('button', { name: /Retry/ })).toHaveCount(0);

    await choose(page, 'Holding sections', 'Activity');
    const rows = page.locator('.activity-day li');
    await expect(rows).toHaveCount(5);
    // Newest first: the typed price names the fund and shows the price, not a zero amount.
    await expect(rows.nth(0)).toContainText('Price');
    await expect(rows.nth(0)).toContainText(LONG);
    await expect(rows.nth(0)).toContainText('£2.35');
    await expect(rows.nth(0)).not.toContainText('£0.00');
    await expect(rows.nth(1)).toContainText('Sell');
    await expect(rows.nth(1)).toContainText('1.5 at £2.25');
    await expect(rows.nth(2)).toContainText('11.002 at £2.20');
    await expect(rows.nth(2)).not.toContainText('paid');
    const march = page.locator('.activity-day li', { hasText: '12.3456 at £2.10' });
    await expect(march).toContainText('You paid');
    await expect(page.locator('.activity-day li', { hasText: '6.1 at £2.10' })).toContainText('Your employer paid');
    for (const strong of await rows.locator('strong').all()) await expect(strong).toHaveText(LONG);
    expect(await fitsWidth(page)).toBe(true);
  });
}

test('hidden amounts hide how many units are held or moved, and showing them again needs no reload', async ({
  page,
}) => {
  await loadWorkspace(page, EMPTY);
  for (const [quantity, contributor] of [
    [12.3456, 'you'],
    [6.1, 'employer'],
  ] as const) {
    const added = await page.request.post('/api/holdings/add', {
      data: {
        symbol: 'GB00EXAMPLE31',
        name: 'Example Hidden Units Fund',
        assetClass: 'Fund',
        currency: 'GBP',
        quantity,
        price: 2,
        date: '2026-03-10',
        contributor,
      },
    });
    expect(added.ok()).toBeTruthy();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  await page
    .getByRole('button', { name: /Example Hidden Units Fund/ })
    .first()
    .click();
  const panel = page.getByRole('complementary', { name: 'Position' });
  await expect(panel).toContainText('18.4456');
  await choose(page, 'Holding sections', 'Activity');
  const rows = page.locator('.activity-day li');
  await expect(rows.filter({ hasText: '12.3456 at £2.00' })).toHaveCount(1);

  await page.locator('.topbar').getByRole('button', { name: 'Hide amounts', exact: true }).click();
  await expect(panel).not.toContainText('18.4456');
  await expect(panel).toContainText('••••');
  for (const row of await rows.all()) await expect(row).not.toContainText(/\d+\.\d+ at/);
  await expect(rows.first()).toContainText('Example Hidden Units Fund');
  await expect(page.locator('.activity-day li', { hasText: 'Your employer paid' })).toHaveCount(1);
  // Moving it into a pot: the preview's units are hidden too.
  await choose(page, 'Holding sections', /^Held in \d+ source/);
  await page.getByRole('button', { name: 'Move into a pension pot' }).click();
  const dialog = page.getByRole('dialog', { name: 'Move into a pension pot' });
  await expect(dialog).toContainText('••••');
  await expect(dialog).not.toContainText('18.4456');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await page.locator('.topbar').getByRole('button', { name: 'Show amounts', exact: true }).click();
  await expect(panel).toContainText('18.4456');
});
