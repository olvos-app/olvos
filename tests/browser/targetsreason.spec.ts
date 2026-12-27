// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Allocation targets that can't plan say why, by name: a fund with no price since it was bought opens its own page to
// add one. Sample data only.
import { expect, test } from './clock';
import { chooseView } from './controls';
import { EMPTY, loadWorkspace } from './setup';

test('targets name the funds with no price since they were bought, and plan once each has one', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  for (const [symbol, assetClass, priced] of [
    ['XS00EXTGTSTOCK', 'Stock', true],
    ['XS00EXTGTBOND', 'Bond', false],
  ] as const) {
    const added = await page.request.post('/api/holdings/add', {
      data: {
        symbol,
        name: `Example ${assetClass} Fund`,
        assetClass,
        currency: 'EUR',
        quantity: 10,
        price: 100,
        date: '2026-09-21',
      },
    });
    expect(added.ok(), await added.text()).toBeTruthy();
    if (priced) {
      const p = await page.request.post('/api/holdings/price', {
        data: { symbol, currency: 'EUR', price: 100, date: '2026-10-10' },
      });
      expect(p.ok(), await p.text()).toBeTruthy();
    }
  }
  expect(
    (await page.request.post('/api/allocation/save', { data: { targets: { Stock: 50, Bond: 50 } } })).ok(),
  ).toBeTruthy();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  // In the list, the value that is only the buy's says so; the priced one doesn't.
  const rowOf = (code: string) => page.getByRole('row').filter({ hasText: code });
  await expect(rowOf('XS00EXTGTBOND')).toContainText('At what was paid');
  await expect(rowOf('XS00EXTGTSTOCK')).not.toContainText('At what was paid');
  await chooseView(page, 'Allocation');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Allocation targets' }) });
  const status = card.getByRole('status');
  // The shares above count it at its buy price, and say so once.
  await expect(page.getByText('Includes 1 holding at what was paid: no price since it was bought.')).toHaveCount(1);
  // Only the fund still at its buy price is named; the general reason isn't given in its place.
  await expect(status).toContainText('No price since it was bought');
  await expect(card).toContainText('Some holdings have no current price.');
  await expect(status).not.toContainText('Missing values or exchange rates');
  await expect(status.getByRole('button', { name: 'Open XS00EXTGTSTOCK to add a price' })).toHaveCount(0);
  await status.getByRole('button', { name: 'Open XS00EXTGTBOND to add a price' }).click();
  await expect(page).toHaveURL(/#\/investments\/holding\?/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/XS00EXTGTBOND|Example Bond Fund/);

  // Priced, the card plans: the reason goes and the trades show.
  const p = await page.request.post('/api/holdings/price', {
    data: { symbol: 'XS00EXTGTBOND', currency: 'EUR', price: 100, date: '2026-10-12' },
  });
  expect(p.ok(), await p.text()).toBeTruthy();
  await page.goto('/#/investments');
  await page.reload();
  await chooseView(page, 'Allocation');
  await expect(card.locator('.allocation-row').first()).toBeVisible();
  await expect(card).not.toContainText('No price since');
  await expect(page.getByText(/Includes \d+ holdings? at what was paid/)).toHaveCount(0);
});

test('a fund at its buy price beside an account with no rate: both named, and the subtitle doesn’t blame the price alone', async ({
  page,
}) => {
  await loadWorkspace(page, EMPTY);
  for (const [symbol, currency] of [
    ['XS00EXMIXCOST', 'EUR'],
    ['XS00EXMIXUSD', 'USD'],
  ] as const) {
    const added = await page.request.post('/api/holdings/add', {
      data: {
        symbol,
        name: `Example ${symbol}`,
        assetClass: 'Fund',
        currency,
        quantity: 10,
        price: 100,
        date: '2026-09-21',
      },
    });
    expect(added.ok(), await added.text()).toBeTruthy();
  }
  const priced = await page.request.post('/api/holdings/price', {
    data: { symbol: 'XS00EXMIXUSD', currency: 'USD', price: 100, date: '2026-10-10' },
  });
  expect(priced.ok(), await priced.text()).toBeTruthy();
  expect((await page.request.post('/api/allocation/save', { data: { targets: { Fund: 100 } } })).ok()).toBeTruthy();
  // The dollar account loses its rate.
  await page.route('**/api/fx', async route => {
    const response = await route.fetch();
    const body = await response.json();
    delete body.rates.USD;
    await route.fulfill({ response, json: body });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  await chooseView(page, 'Allocation');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Allocation targets' }) });
  const status = card.getByRole('status');
  await expect(status).toContainText('No price since it was bought');
  await expect(status.getByRole('button', { name: 'Open XS00EXMIXCOST to add a price' })).toBeVisible();
  await expect(status).toContainText(/No exchange rate for /);
  await expect(status).toContainText('Drift and buy or sell amounts show once these are known.');
  await expect(card).toContainText('Some holding values are unknown.');
  await expect(card).not.toContainText('Some holdings have no current price.');
});

test('one fund both at its buy price and in a currency with no rate: both causes said, and pricing it leaves the rate', async ({
  page,
}) => {
  await loadWorkspace(page, EMPTY);
  const added = await page.request.post('/api/holdings/add', {
    data: {
      symbol: 'XS00EXBOTHUSD',
      name: 'Example Both Fund',
      assetClass: 'Fund',
      currency: 'USD',
      quantity: 10,
      price: 100,
      date: '2026-09-21',
    },
  });
  expect(added.ok(), await added.text()).toBeTruthy();
  expect((await page.request.post('/api/allocation/save', { data: { targets: { Fund: 100 } } })).ok()).toBeTruthy();
  await page.route('**/api/fx', async route => {
    const response = await route.fetch();
    const body = await response.json();
    delete body.rates.USD;
    await route.fulfill({ response, json: body });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  await chooseView(page, 'Allocation');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Allocation targets' }) });
  const status = card.getByRole('status');
  await expect(status).toContainText('No price since it was bought');
  await expect(status).toContainText(/No exchange rate for /);
  await expect(card).toContainText('Some holding values are unknown.');
  // Priced: the rate is still missing, so the card still can't plan, and says why.
  const priced = await page.request.post('/api/holdings/price', {
    data: { symbol: 'XS00EXBOTHUSD', currency: 'USD', price: 100, date: '2026-10-10' },
  });
  expect(priced.ok(), await priced.text()).toBeTruthy();
  await page.reload();
  await expect(status).toContainText(/No exchange rate for /);
  await expect(status).not.toContainText('No price since');
  await expect(card).not.toContainText(/Buy |Sell /);
});
