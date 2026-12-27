// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A workplace pension kept by hand, end to end through the screens: found from Sources, a named pot in its own
// currency, buys paid by you and by an employer, a price that is not a contribution, and back to the right fund.
import { expect, test } from './clock';
import { pageAction } from './controls';
import { EMPTY, fitsWidth, loadWorkspace } from './setup';

for (const [width, scheme] of [
  [390, 'dark'],
  [1280, 'light'],
] as const) {
  test(`a pension pot from Sources to its paid-in card and a later price, at ${width} px`, async ({ page }) => {
    await loadWorkspace(page, EMPTY);
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/sources');
    await page.locator('.catalog-item').filter({ hasText: 'A pension pot' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: 'Fund name' }).fill('Example Workplace Fund');
    await dialog.getByRole('textbox', { name: 'Code' }).fill('GB00EXAMPLE77');
    await dialog.getByRole('button', { name: 'Use this fund' }).click();
    // Who paid is named on screen, not only to a screen reader.
    await expect(dialog.getByText('Paid in by', { exact: true })).toBeVisible();
    const buy = async (units: string, price: string, date: string, payer: string, pot: string) => {
      await dialog.getByRole('textbox', { name: 'How many' }).fill(units);
      await dialog.getByRole('textbox', { name: 'Price per unit' }).fill(price);
      await dialog.getByRole('combobox', { name: 'Pension pot' }).click();
      await page.getByRole('option', { name: pot }).click();
      if (pot === 'A new pot') await dialog.getByRole('textbox', { name: 'Pot name' }).fill('Example workplace pot');
      await dialog.getByRole('button', { name: payer, exact: true }).click();
      await dialog.getByLabel('Date', { exact: true }).fill(date);
      await dialog.getByRole('combobox', { name: 'Currency' }).click();
      await page.getByRole('option', { name: /GBP/ }).first().click();
      await dialog.getByRole('button', { name: 'Add holding' }).click();
      await expect(dialog).toHaveCount(0);
    };
    await buy('10', '2.50', '2026-09-01', 'Me', 'A new pot');
    await page.getByRole('button', { name: 'GB00EXAMPLE77, Example Workplace Fund' }).click();
    await expect(page).toHaveURL(/#\/investments\/holding/);
    const here = page.url();
    // From the fund's own page: a buy your employer paid for, into the same pot, chosen for it.
    await pageAction(page, 'Record a buy');
    await expect(dialog.getByText('Example Workplace Fund').first()).toBeVisible();
    await expect(dialog.getByRole('combobox', { name: 'Pension pot' })).toContainText('Example workplace pot');
    await dialog.getByRole('textbox', { name: 'How many' }).fill('5');
    await dialog.getByRole('textbox', { name: 'Price per unit' }).fill('2.60');
    await dialog.getByRole('button', { name: 'My employer', exact: true }).click();
    await dialog.getByLabel('Date', { exact: true }).fill('2026-10-01');
    await dialog.getByRole('button', { name: 'Add holding' }).click();
    await expect(dialog).toHaveCount(0);
    expect(page.url()).toBe(here);
    await expect(page.getByRole('complementary', { name: 'Position' })).toHaveText(/^15\s*shares/);
    // A new price values what is held; it pays nothing in.
    await pageAction(page, 'New price');
    await expect(dialog.getByRole('button', { name: 'New price', pressed: true })).toBeVisible();
    await dialog.getByRole('textbox', { name: 'Price per unit' }).fill('2.80');
    await dialog.getByLabel('Date', { exact: true }).fill('2026-10-10');
    await dialog.getByRole('button', { name: 'Save price' }).click();
    await expect(dialog).toHaveCount(0);
    expect(page.url()).toBe(here);
    // The pot: what you and your employer paid in, the price not counted as either.
    const { accounts } = await (await page.request.get('/api/workspace')).json();
    const pot = accounts.find((a: { name: string }) => a.name === 'Example workplace pot');
    expect(pot?.currency).toBe('GBP');
    // 15 units at the newer price of £2.80, dated by that price: £42.00, never the £38.00 that was paid in.
    expect(pot.amount).toBe('42.00');
    expect(pot.source.pricedAt).toBe('2026-10-10');
    await page.goto(`/#/investments/${pot.id}`);
    const paid = page.locator('.card').filter({ hasText: 'Paid in' }).first();
    // £25 by you and £13 by your employer, shown in the page's euros at the sample rate; the price adds nothing.
    await expect(paid).toContainText(/By you\s*€31\.25/);
    await expect(paid).toContainText(/By your employer\s*€16\.25/);
    await expect(page.locator('main')).toContainText('€52.50');
    expect(await fitsWidth(page)).toBeTruthy();
  });
}

test('a pension fund’s own code never takes another security’s currency, price or facts', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  const added = await page.request.post('/api/holdings/add', {
    data: {
      symbol: 'GB00EXAMPLE88',
      name: 'Example Collision Fund',
      assetClass: 'Fund',
      currency: 'GBP',
      quantity: 4,
      price: 2.5,
      date: '2026-09-01',
      pot: { name: 'Example collision pot' },
    },
  });
  expect(added.ok(), await added.text()).toBeTruthy();
  // A listed stock elsewhere answers to the same letters, in dollars.
  const asked: string[] = [];
  // Asked with the fund's name, as its page asks, nothing matches; asked by the bare code alone, the stock answers.
  await page.route('**/api/markets/chart', route => {
    asked.push('chart');
    if (route.request().postDataJSON().name) return route.fulfill({ status: 404, json: { error: 'No match.' } });
    return route.fulfill({
      json: {
        symbol: 'GB00EXAMPLE88',
        name: 'Unrelated Listed Company',
        exchange: 'NMS',
        kind: 'Stock',
        currency: 'USD',
        price: 99,
        start: 98,
        baseline: null,
        interval: '1d',
        yearHigh: 120,
        yearLow: 80,
        at: '2026-10-15T20:00:00Z',
        date: '2026-10-15',
        points: [{ date: '2026-10-15', close: 99 }],
        dividends: [],
        fetchedAt: '2026-10-15T20:00:00Z',
        stale: false,
        known: null,
      },
    });
  });
  await page.route('**/api/markets/facts', route => {
    asked.push('facts');
    return route.fallback();
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  await page.getByRole('button', { name: 'GB00EXAMPLE88, Example Collision Fund' }).click();
  await expect(page).toHaveURL(/#\/investments\/holding/);
  const dialog = page.getByRole('dialog');
  for (const action of ['Record a buy', 'New price']) {
    await pageAction(page, action);
    // Its own pounds, and no price filled from a dollar quote.
    await expect(dialog.getByRole('combobox', { name: 'Currency' })).toContainText('GBP');
    await expect(dialog.getByRole('textbox', { name: 'Price per unit' })).toHaveValue('');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  }
  // No market facts are read for the bare code, and none are shown.
  await expect(page.locator('.holding-page')).not.toContainText('Market cap');
  expect(asked).not.toContain('facts');
});

// A price dated before the newest one doesn't replace it, and a half-typed price asks before it is thrown away.
test('an older price keeps the newest one, and a half-typed price asks before it goes', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  const add = await page.request.post('/api/holdings/add', {
    data: {
      symbol: 'GB00EXAMPLE88',
      name: 'Example Older Price Fund',
      assetClass: 'Fund',
      currency: 'GBP',
      quantity: 15,
      price: 2.5,
      date: '2026-09-01',
      contributor: 'you',
      pot: { name: 'Example older-price pot' },
    },
  });
  expect(add.ok(), await add.text()).toBeTruthy();
  const priced = await page.request.post('/api/holdings/price', {
    data: { symbol: 'GB00EXAMPLE88', currency: 'GBP', price: 2.8, date: '2026-10-10' },
  });
  expect(priced.ok(), await priced.text()).toBeTruthy();
  const potOf = async () =>
    (
      (await (await page.request.get('/api/workspace')).json()).accounts as {
        name: string;
        amount: string;
        source: { pricedAt?: string };
      }[]
    ).find(a => a.name === 'Example older-price pot')!;
  expect((await potOf()).amount).toBe('42.00');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  await page.getByRole('button', { name: 'GB00EXAMPLE88, Example Older Price Fund' }).first().click();
  await expect(page).toHaveURL(/#\/investments\/holding/);
  const dialog = page.getByRole('dialog');

  // Every record the server keeps for hand-kept funds and their prices, so a discard is seen to write none at all,
  // not only to leave the latest value as it was.
  const records = async () => {
    const [entries, prices] = await Promise.all([
      page.request.post('/api/holdings/entries', { data: {} }).then(r => r.json()),
      page.request.post('/api/holdings/prices', { data: {} }).then(r => r.json()),
    ]);
    return JSON.stringify({ entries: entries.entries, prices: prices.prices });
  };
  const before = await records();
  // Half-typed, then closed: asked first; keeping it keeps what was typed; discarding saves nothing.
  await pageAction(page, 'New price');
  await dialog.getByRole('textbox', { name: 'Price per unit' }).fill('9.99');
  await page.keyboard.press('Escape');
  await expect(dialog.getByText('Discard what you typed?')).toBeVisible();
  await dialog.getByRole('button', { name: 'Keep editing' }).click();
  await expect(dialog.getByRole('textbox', { name: 'Price per unit' })).toHaveValue('9.99');
  await page.keyboard.press('Escape');
  await dialog.getByRole('button', { name: /^Discard/ }).click();
  await expect(dialog).toHaveCount(0);
  expect((await potOf()).amount).toBe('42.00');
  expect(await records()).toBe(before);

  // A price dated before the newest: kept as history, but the pot stays valued at the newest price.
  await pageAction(page, 'New price');
  await dialog.getByRole('textbox', { name: 'Price per unit' }).fill('2.20');
  await dialog.getByLabel('Date', { exact: true }).fill('2026-09-15');
  await dialog.getByRole('button', { name: 'Save price' }).click();
  await expect(dialog).toHaveCount(0);
  const pot = await potOf();
  expect(pot.amount).toBe('42.00');
  expect(pot.source.pricedAt).toBe('2026-10-10');
  // Saving, unlike discarding, does write: exactly one record more, the older price, and every earlier one as it was.
  const was = JSON.parse(before);
  const now = JSON.parse(await records());
  expect(now.entries).toEqual(expect.arrayContaining(was.entries));
  expect(now.prices).toEqual(expect.arrayContaining(was.prices));
  const added = [
    ...now.entries.filter((e: unknown) => !was.entries.some((w: unknown) => JSON.stringify(w) === JSON.stringify(e))),
    ...now.prices.filter((e: unknown) => !was.prices.some((w: unknown) => JSON.stringify(w) === JSON.stringify(e))),
  ];
  expect(added).toHaveLength(1);
  expect(JSON.stringify(added[0])).toContain('2026-09-15');
  expect(await fitsWidth(page)).toBeTruthy();
});
