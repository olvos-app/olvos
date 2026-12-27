// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A holding's purchase lots, with splits and hidden amounts.
import { buildLots } from '../../shared/investments/lots.mjs';
import { expect, test } from './clock';
import { amounts, choose, openHolding } from './controls';
import { fitsWidth } from './setup';

test('holding lots remain readable on a dark 390px phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await openHolding(page, 'AAPL');
  await choose(page, 'Holding sections', 'Lots');
  const dialog = page.locator('main');
  await expect(dialog.getByRole('heading', { name: 'Lots', exact: true })).toBeVisible();
  const lots = dialog.getByRole('region', { name: 'Lots for AAPL' });
  await expect(lots.getByRole('heading', { name: 'Open lots', exact: true })).toBeVisible();
  await expect(lots.getByText(/FIFO, complete saved trades/)).toBeVisible();
  await expect(lots.getByText(/Matches the broker|difference \(ledger minus broker\)/).first()).toBeVisible();
  const open = lots.getByRole('region', { name: 'Open lots for AAPL' });
  await expect(open.getByRole('columnheader', { name: 'Gain or loss', exact: true })).toBeVisible();
  const gain = open.locator('tbody tr').first().locator('.lot-gain');
  await expect(gain).toHaveText(/^[+\-−]\$[\d,.]+[+\-−][\d.]+%$/);
  await expect(gain).toHaveClass(/positive|negative/);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('holding lots explain an applied split on a dark phone without revealing hidden amounts', async ({ page }) => {
  const holding = buildLots(
    [
      { kind: 'TradeOpen', symbol: 'AAPL', date: '2024-06-01', currency: 'USD', quantity: '10', price: '80' },
      {
        kind: 'Adjustment',
        symbol: 'AAPL',
        date: '2024-06-12',
        currency: 'USD',
        corporateAction: { type: 'split', numerator: '4', denominator: '1' },
      },
    ],
    { currency: 'USD' },
  )[0];
  await page.route('**/api/lots', async route => {
    const original = await route.fetch();
    const ledger = await original.json();
    await route.fulfill({ response: original, json: { ...ledger, holdings: [{ ...ledger.holdings[0], ...holding }] } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await openHolding(page, 'AAPL');
  await choose(page, 'Holding sections', 'Lots');
  const dialog = page.locator('main');
  const actions = dialog.getByRole('list', { name: 'Applied corporate actions' });
  await expect(actions.getByRole('listitem')).toHaveCount(1);
  await expect(actions.getByText(/Split 4:1/)).toBeVisible();
  await amounts(page, 'Hide');
  await expect(actions.getByText(/Split 4:1/)).toBeVisible();
  // Units, unit cost, cost and gain are hidden; the percentage is not an amount.
  await expect(dialog.getByRole('region', { name: 'Open lots for AAPL' }).getByText('••••')).toHaveCount(4);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('many open lots run their full length on the page, with no scroll box of their own', async ({ page }) => {
  const buys = Array.from({ length: 40 }, (_, i) => ({
    kind: 'TradeOpen',
    symbol: 'AAPL',
    date: `2024-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`,
    currency: 'USD',
    quantity: '1',
    price: String(100 + i),
  }));
  const holding = buildLots(buys, { currency: 'USD' })[0];
  await page.route('**/api/lots', async route => {
    const original = await route.fetch();
    const ledger = await original.json();
    await route.fulfill({ response: original, json: { ...ledger, holdings: [{ ...ledger.holdings[0], ...holding }] } });
  });
  await openHolding(page, 'AAPL');
  await choose(page, 'Holding sections', 'Lots');
  const open = page.getByRole('region', { name: 'Open lots for AAPL' });
  await expect(open.locator('tbody tr')).toHaveCount(40);
  expect(await open.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
});

test('another holding of the same account never shows the last one’s lots while its own are read', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openHolding(page, 'MSFT');
  const other = new URL(page.url()).hash;
  await openHolding(page, 'AAPL');
  await choose(page, 'Holding sections', 'Lots');
  await expect(page.getByRole('region', { name: 'Lots for AAPL' }).locator('table').first()).toBeVisible();
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  await page.route('**/api/lots', async route => {
    await held;
    await route.continue();
  });
  await page.evaluate(hash => (location.hash = hash), other);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Microsoft');
  await choose(page, 'Holding sections', 'Lots');
  await expect(page.getByText('Loading lots…').first()).toBeVisible();
  await expect(page.locator('.lots-table')).toHaveCount(0);
  release();
  await expect(page.getByRole('region', { name: 'Lots for MSFT', exact: true })).toBeVisible();
});

test('lots that couldn’t be read say so and can be read again', async ({ page }) => {
  let failing = true;
  await page.route('**/api/lots', route =>
    failing ? route.fulfill({ status: 500, json: { error: 'down' } }) : route.fallback(),
  );
  await openHolding(page, 'AAPL');
  await choose(page, 'Holding sections', 'Lots');
  const alert = page.getByRole('alert').filter({ hasText: 'Couldn’t load these lots' }).first();
  await expect(alert).toBeVisible();
  failing = false;
  await alert.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('region', { name: 'Lots for AAPL' }).locator('table').first()).toBeVisible();
});
