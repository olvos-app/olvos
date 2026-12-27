// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The spending map on Cash flow: hidden until a source says where money was spent, then the world with the
// countries shaded and the top ones listed, fitting a phone. Places come from the server (tests/server/cashflow/spendingmap.test.mjs).
import { expect, test } from './clock';
import { chooseView } from './controls';
import { fitsWidth } from './setup';

for (const width of [1280, 390]) {
  test(`the spending map at ${width}px shows where money went, and nothing when no source placed it`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    let placed = false;
    await page.route('**/api/spending/places', route =>
      route.fulfill({
        json: {
          from: '2026-03-01',
          to: '2026-03-31',
          currency: 'EUR',
          total: placed ? 400 : 0,
          placed: placed ? 300 : 0,
          countries: placed
            ? [
                { country: 'FR', amount: 200 },
                { country: 'PT', amount: 100 },
              ]
            : [],
          points: placed ? [{ lat: 48.86, lon: 2.35, city: 'Example', country: 'FR', amount: 200, count: 3 }] : [],
        },
      }),
    );
    await page.goto('/#/cash-flow');
    await chooseView(page, 'Trends');
    await expect(page.getByRole('heading', { name: 'Categories over time' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Where you spent' })).toHaveCount(0);
    placed = true;
    await page.reload();
    const card = page.locator('.spending-map-card');
    await expect(card.getByRole('heading', { name: 'Where you spent' })).toBeVisible();
    await expect(card.getByText('75% of spending has a place')).toBeVisible();
    await expect(card.getByRole('img', { name: /France/ })).toBeVisible();
    await expect(card.locator('path.spent')).toHaveCount(2);
    await expect(card.locator('.spending-map circle')).toHaveCount(1);
    await expect(card.getByRole('listitem')).toHaveText([/France/, /Portugal/]);
    expect(await fitsWidth(page)).toBe(true);
    // The share is part of the picture amounts are hidden from.
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    await page.keyboard.press('Shift+H');
    await expect(card.getByText('••% of spending has a place')).toBeVisible();
  });
}

test('a payment with no exchange rate leaves the map’s share unknown, and says it is left out', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.route('**/api/spending/places', route =>
    route.fulfill({
      json: {
        from: '2026-03-01',
        to: '2026-03-31',
        currency: 'EUR',
        total: null,
        unconverted: 1,
        placed: 200,
        countries: [{ country: 'FR', amount: 200 }],
        points: [],
      },
    }),
  );
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Trends');
  const card = page.locator('.spending-map-card');
  await expect(card.getByText('1 payment is in a currency with no exchange rate, so left out.')).toBeVisible();
  await expect(card.getByText(/of spending has a place/)).toHaveCount(0);
  expect(await fitsWidth(page)).toBe(true);
});

test('a map that didn’t load says so beside its list, and Try again draws it', async ({ page }) => {
  await page.route('**/api/spending/places', route =>
    route.fulfill({
      json: {
        from: '2026-10-01',
        to: '2026-10-31',
        currency: 'EUR',
        total: 300,
        placed: 300,
        countries: [{ country: 'FR', amount: 300 }],
        points: [],
      },
    }),
  );
  let broken = true;
  await page.route(/\/assets\/world-.*\.js$/, route => (broken ? route.abort() : route.continue()));
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Trends');
  const card = page.locator('.spending-map-card');
  await expect(card).toContainText('Couldn’t load the map.');
  await expect(card.getByRole('listitem')).toHaveText([/France/]);
  // A card drawn again asks for its map anew: the page has settled before the map can load, so only the button does it.
  await page.waitForLoadState('networkidle');
  await expect(card.getByRole('button', { name: 'Try again' })).toBeVisible();
  broken = false;
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(card.locator('path.spent')).toHaveCount(1);
});
