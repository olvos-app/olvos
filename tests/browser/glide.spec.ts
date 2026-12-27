// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Allocation targets that move gradually to another mix by a year: set in the editor, shown on the card.
import { expect, startAt, test } from './clock';
import { chooseView } from './controls';
import { EMPTY, loadWorkspace } from './setup';

test('targets can move gradually to another mix by a year', async ({ page }) => {
  await page.goto('/#/investments');
  await chooseView(page, 'Allocation');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Allocation targets' }) });
  await card
    .getByRole('button', { name: /Set targets|Start from/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog', { name: 'Allocation targets' });
  await dialog.getByRole('checkbox', { name: 'Change gradually until' }).check();
  await dialog.getByRole('textbox', { name: 'Year to reach the second mix' }).fill('2040');
  // By 2040, half of what is in stocks now (52%, beside 4% cash) moves to bonds.
  await dialog.getByRole('textbox', { name: 'Target for Stocks by 2040' }).fill('26');
  await dialog.getByRole('textbox', { name: 'Target for Bonds by 2040' }).fill('26');
  await dialog.getByRole('button', { name: 'Save targets' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card).toContainText(/Moving to the 2040 mix: \d+% of the way/);
  const saved = await (await page.request.get('/api/allocation')).json();
  expect(saved.glide.until).toBe('2040-12-31');
  expect(saved.glide.targets.Bond).toBe(26);
});

// Partway along, the card works to the targets of that day, worked out here independently: each trade is that day's
// share of a whole known in advance, less what the class holds now, never inferred from the trades shown.
test('partway along a glide, the targets and trades are that day’s', async ({ page, context }) => {
  await loadWorkspace(page, EMPTY);
  // €10,000 in euros, no rates involved: €7,000 in stocks, €2,000 in bonds, €1,000 in crypto, each at a typed price.
  const held = { Stock: 7000, Bond: 2000, Crypto: 1000 } as const;
  for (const [assetClass, value] of Object.entries(held)) {
    const symbol = `XS00EXGLIDE${assetClass.toUpperCase()}`.slice(0, 20);
    const added = await page.request.post('/api/holdings/add', {
      data: {
        symbol,
        name: `Example ${assetClass} Fund`,
        assetClass,
        currency: 'EUR',
        quantity: value / 100,
        price: 100,
        date: '2026-09-21',
      },
    });
    expect(added.ok(), await added.text()).toBeTruthy();
    const priced = await page.request.post('/api/holdings/price', {
      data: { symbol, currency: 'EUR', price: 100, date: '2026-10-10' },
    });
    expect(priced.ok(), await priced.text()).toBeTruthy();
  }
  const whole = held.Stock + held.Bond + held.Crypto;
  const saved = await page.request.post('/api/allocation/save', {
    data: { targets: { Stock: 60, Bond: 40 }, glide: { until: '2027-12-31', targets: { Stock: 40, Bond: 60 } } },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  const { glide } = await saved.json();
  // The page opens on a later day than the one it was saved on.
  const day = '2027-02-06';
  await startAt(context, `${day}T12:00:00Z`);
  const along = (Date.parse(day) - Date.parse(glide.from)) / (Date.parse(glide.until) - Date.parse(glide.from));
  const stock = 60 + (40 - 60) * along;
  const bond = 40 + (60 - 40) * along;
  expect(stock + bond).toBeCloseTo(100);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/investments');
  await chooseView(page, 'Allocation');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Allocation targets' }) });
  await expect(card).toContainText(`Moving to the 2027 mix: ${Math.round(along * 100)}% of the way`);
  const rowOf = (name: string) =>
    card
      .locator('.allocation-row')
      .filter({ hasText: new RegExp(`^${name}`) })
      .first();
  const text = async (name: string) => (await rowOf(name).innerText()).replace(/\s+/g, ' ');
  await expect(rowOf('Stocks')).toBeVisible();
  expect(await text('Stocks')).toContain(`of ${Math.round(stock)}%`);
  expect(await text('Bonds')).toContain(`of ${Math.round(bond)}%`);
  // A trade's amount as shown: €1.5K, €501; shown to three figures at most.
  const trade = async (name: string) => {
    const [, verb, figure, unit] = /(Buy|Sell) €([\d.,]+)(K|M)?/.exec(await text(name)) ?? [];
    const amount = Number(figure.replace(/,/g, '')) * (unit === 'K' ? 1e3 : unit === 'M' ? 1e6 : 1);
    return verb === 'Sell' ? -amount : amount;
  };
  const expected = {
    Stocks: (whole * stock) / 100 - held.Stock,
    Bonds: (whole * bond) / 100 - held.Bond,
    Crypto: -held.Crypto,
  };
  for (const [name, amount] of Object.entries(expected)) {
    // Within the rounding of a three-figure amount: half a percent, or 50 cents for a small one.
    expect(Math.abs((await trade(name)) - amount), name).toBeLessThanOrEqual(Math.max(Math.abs(amount) * 0.005, 0.5));
  }
});
