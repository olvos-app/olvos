// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Adding a holding by hand: a price belongs to the asset it was typed for, and units held are hidden with amounts.
import { expect, test } from './clock';
import { EMPTY, loadWorkspace } from './setup';

const ASSETS = [
  { symbol: 'SYNA', name: 'Synthetic Alpha', kind: 'Stock', exchange: 'XNAS', currency: 'USD', isin: null },
  { symbol: 'SYNB', name: 'Synthetic Beta', kind: 'Stock', exchange: 'XETR', currency: 'EUR', isin: null },
];

test.beforeEach(async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  // One holding kept by hand, so Sources has its card and the way to add another.
  const kept = { symbol: 'SYNK', name: 'Synthetic Kept', assetClass: 'Stock', currency: 'EUR' };
  const added = await page.request.post('/api/holdings/add', {
    data: { ...kept, quantity: 1, price: 10, date: '2026-09-01' },
  });
  expect(added.ok(), await added.text()).toBeTruthy();
  await page.route('**/api/markets/search', route => route.fulfill({ json: { online: true, results: ASSETS } }));
});

test('choosing another asset drops the price typed for the first, even when it has no quote', async ({ page }) => {
  let quoted = true;
  await page.route('**/api/markets/chart', route => {
    const first = route.request().postDataJSON().symbol === 'SYNA';
    if (!first && !quoted) return route.fulfill({ status: 404, json: { error: 'No prices.' } });
    return route.fulfill({
      json: { currency: first ? 'USD' : 'EUR', price: first ? 200 : 31, at: '2026-10-20T10:00:00Z', points: [] },
    });
  });
  await page.goto('/#/sources');
  await page.getByRole('button', { name: 'Add a holding', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Add a holding' });
  const price = dialog.getByLabel('Price per unit');
  const pick = async (name: string) => {
    await dialog.getByRole('combobox').first().fill('Synthetic');
    await page.getByRole('option', { name: new RegExp(name) }).click();
    await expect(dialog.locator('.picked-asset')).toContainText(name);
  };
  const change = () => dialog.getByRole('button', { name: 'Change', exact: true }).click();

  await pick('Synthetic Alpha');
  await expect(price).toHaveValue('200');
  await price.fill('123');
  // The same one again keeps what was typed for it.
  await change();
  await pick('Synthetic Alpha');
  await expect(price).toHaveValue('123');
  await change();
  quoted = false;
  await pick('Synthetic Beta');
  await expect(price).toHaveValue('');
  await expect(dialog.getByRole('combobox', { name: 'Currency' })).toContainText('EUR');
  await change();
  await pick('Synthetic Alpha');
  await price.fill('123');
  await change();
  quoted = true;
  await pick('Synthetic Beta');
  await expect(price).toHaveValue('31');
  await dialog.getByLabel('How many').fill('2');
  await dialog.getByRole('button', { name: 'Add holding', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const { entries } = await (await page.request.post('/api/holdings/entries', { data: {} })).json();
  const saved = entries.find((e: { symbol: string }) => e.symbol === 'SYNB');
  expect([saved.currency, Number(saved.price)]).toEqual(['EUR', 31]);
});

test('hidden amounts hide how many units were bought and sold', async ({ page }) => {
  for (const [quantity, date] of [
    [1234.5, '2026-10-01'],
    [-34.5, '2026-10-02'],
  ]) {
    const added = await page.request.post('/api/holdings/add', {
      data: { symbol: 'SYNB', name: 'Synthetic Beta', assetClass: 'Stock', currency: 'EUR', quantity, price: 10, date },
    });
    expect(added.ok(), await added.text()).toBeTruthy();
  }
  await page.goto('/#/sources');
  const open = async () => {
    await page.getByRole('button', { name: 'Add a holding', exact: true }).first().click();
    return page.getByRole('dialog', { name: 'Add a holding' }).locator('.holding-entries');
  };
  const entries = await open();
  await expect(entries).toContainText('Bought 1,234.5 ×');
  await expect(entries).toContainText('Sold 34.5 ×');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Hide amounts', exact: true }).first().click();
  await open();
  await expect(entries).toContainText('Bought •••• ×');
  await expect(entries).not.toContainText('34.5');
});
