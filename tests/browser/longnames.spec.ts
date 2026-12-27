// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Long names and large amounts on a phone: the page never scrolls sideways, and a name never runs into its amount.
import { localDate } from '../../shared/core/period.mjs';
import { expect, test } from './clock';
import { choose } from './controls';
import { EMPTY, fitsWidth, loadWorkspace } from './setup';

const LONG = 'held jointly at Internationale Nederlanden Groep';

const account = (id: string, name: string, kind: string, amount: string, institution = 'Manual') => ({
  id,
  name: `${name} ${LONG}`,
  institution,
  kind,
  currency: 'EUR',
  amount,
  fx: '1',
  asOf: localDate(),
  fxDate: localDate(),
});

test('long names and large amounts fit a phone', async ({ page }) => {
  await loadWorkspace(page, {
    version: 1,
    demo: false,
    accounts: [
      account('everyday', 'Everyday', 'Cash', '311250000.00', 'Sample Bank Aktiengesellschaft & Co. KGaA'),
      account('home', 'Apartment', 'Property', '4625000000.00'),
      account('loan', 'Home mortgage', 'Debt', '2412500000.00'),
    ],
    transactions: [
      {
        id: 't1',
        date: localDate(),
        description: 'Supermarket SEPA-Lastschrift Referenz MUSTER 0000 1234 Mandat',
        amount: '2348250.00',
        kind: 'Expense',
        category: 'Groceries',
        accountId: 'everyday',
      },
    ],
  });
  await page.setViewportSize({ width: 390, height: 844 });

  for (const [route, text] of [
    ['assets', `Everyday ${LONG}`],
    ['cash-flow', 'Supermarket SEPA-Lastschrift'],
  ]) {
    await page.goto(`/#/${route}`);
    await expect(page.getByText(text).first()).toBeVisible();
    expect(await fitsWidth(page), route).toBeTruthy();
  }

  await page.goto('/#/assets');
  const rows = page.locator('.account-row');
  await expect(rows).toHaveCount(3);
  for (const row of await rows.all()) {
    const name = await row.locator('.grow > strong').boundingBox();
    const value = await row.locator('.end > strong').boundingBox();
    if (!name || !value) throw new Error('row without a name or an amount');
    const apart = name.x + name.width <= value.x + 1 || name.y + name.height <= value.y + 1;
    expect(apart).toBeTruthy();
    expect(name.width).toBeGreaterThan(60);
  }
});

test('on a phone, funds that share their first words are told apart by a second line', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  for (const [symbol, name] of [
    ['IWDA', 'iShares Core MSCI World UCITS ETF USD (Acc)'],
    ['EIMI', 'iShares Core MSCI Emerging Markets IMI UCITS ETF'],
  ]) {
    const added = await page.request.post('/api/holdings/add', {
      data: { symbol, name, currency: 'EUR', quantity: 10, price: 50, date: '2025-03-04' },
    });
    expect(added.ok()).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  const name = page.locator('.holdings-table .holding-line-name').filter({ hasText: 'Emerging' });
  await expect(name).toBeVisible();
  const lines = await name.evaluate(
    el => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight),
  );
  expect(Math.round(lines)).toBe(2);
});

test('names are whole on a computer too, and cards keep their edges and their space', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const cut = (where: string) =>
    page.locator(where).evaluateAll(all => all.filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent));
  await page.goto('/#/markets');
  await expect(page.locator('.market-tile-head strong').first()).toBeVisible();
  expect(await cut('.market-tile-head strong')).toEqual([]);
  await page.goto('/#/settings/appearance');
  await choose(page, 'Text size', 'Extra large');
  await page.goto('/#/cash-flow');
  await expect(page.locator('html')).toHaveAttribute('data-text-size', 'xlarge');
  await expect(page.locator('.list-row .grow strong').first()).toBeVisible();
  expect(await cut('.list-row .grow strong')).toEqual([]);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/planning/growth');
  const right = async (where: string) => {
    const box = (await page.locator(where).first().boundingBox())!;
    return Math.round(box.x + box.width);
  };
  await expect(page.locator('.stats.answer')).toBeVisible();
  expect(await right('.plan-tabs .select-trigger')).toBe(await right('.stats.answer'));
  await page.goto('/#/sources');
  const cards = page.locator('.content > .card');
  await expect(cards.nth(1)).toBeVisible();
  const [first, second] = [(await cards.nth(0).boundingBox())!, (await cards.nth(1).boundingBox())!];
  expect(second.y - (first.y + first.height)).toBeGreaterThanOrEqual(12);
  await page.goto('/#/settings/health');
  const tip = (await page.locator('.content .info-tip').first().boundingBox())!;
  const again = (await page.getByRole('button', { name: 'Run checks again' }).boundingBox())!;
  expect(tip.y).toBeLessThan(again.y + again.height);
  expect(tip.y + tip.height).toBeGreaterThan(again.y);
});
