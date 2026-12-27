// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Accounts & assets shows what you own by kind once: the bar and its legend. The group cards carry their totals, and a
// search narrows the rows without changing the mix.
import { expect, test } from './clock';
import { chooseView } from './controls';
import { EMPTY, fitsWidth, loadWorkspace } from './setup';

for (const width of [390, 1440]) {
  test(`each share of what you own shows once at ${width}px, and a search leaves the mix as it is`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/assets');
    const mix = page.getByRole('img', { name: /^What you own, by kind: / });
    await expect(mix).toBeVisible();
    const label = (await mix.getAttribute('aria-label'))!;
    const shares = [...label.matchAll(/(\d+)%/g)].map(m => `${m[1]}%`);
    expect(shares.length).toBeGreaterThan(1);
    const groups = page.locator('section.card[aria-label]');
    await expect(groups.first()).toBeVisible();
    // No group repeats its share of the whole: the legend has it.
    await expect(groups.filter({ hasText: /%/ })).toHaveCount(0);
    await expect(page.getByText(/% of assets/)).toHaveCount(0);
    const property = groups.filter({ has: page.getByRole('heading', { name: 'Property', exact: true }) });
    await expect(property).toContainText('€185,000.00');

    await page.getByRole('searchbox', { name: 'Search accounts' }).fill('apartment');
    await expect(groups).toHaveCount(1);
    await expect(mix).toHaveAttribute('aria-label', label);
    expect(await fitsWidth(page)).toBeTruthy();
  });
}

test('one kind of asset still shows its whole share', async ({ page }) => {
  const account = {
    id: 'cash',
    name: 'Everyday',
    institution: 'Example Bank',
    kind: 'Cash',
    currency: 'EUR',
    amount: '1200.00',
    fx: '1',
    asOf: '2026-10-01',
    fxDate: '2026-10-01',
  };
  await loadWorkspace(page, { version: 1, demo: false, accounts: [account], transactions: [] });
  await page.goto('/#/assets');
  await expect(page.getByRole('img', { name: 'What you own, by kind: Cash 100%' })).toBeVisible();
  await expect(page.locator('.owned-kinds-legend')).toContainText('100%');
});

test('a ring with more parts than it names offers all of them, with full amounts', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  const held = [
    ['STKA', 'Stock', 1800],
    ['ETFB', 'ETF', 1300],
    ['BNDX', 'Bond', 900],
    ['CRYZ', 'Crypto', 700],
    ['FNDX', 'Fund', 500],
    ['OPTQ', 'Option', 200],
  ] as const;
  for (const [symbol, assetClass, price] of held) {
    const added = await page.request.post('/api/holdings/add', {
      data: { symbol, name: `${symbol} sample`, assetClass, currency: 'EUR', quantity: 2, price, date: '2026-10-01' },
    });
    expect(added.ok()).toBeTruthy();
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/investments');
  await chooseView(page, 'Allocation');
  const classes = page.getByRole('region', { name: 'Asset classes', exact: true });
  // The largest first, the small ones as one line last, and together the whole.
  const rows = classes.locator('.gauge-legend li');
  await expect(rows).toHaveCount(5);
  await expect(rows.first()).toContainText('Stocks');
  await expect(rows.last()).toContainText('2 others');
  const listed = await rows.locator('.num').allTextContents();
  expect(Math.abs(listed.reduce((sum, share) => sum + parseFloat(share), 0) - 100)).toBeLessThanOrEqual(2);
  await classes.getByRole('button', { name: 'Show all 6', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Asset classes' });
  await expect(sheet.locator('.share-list li')).toHaveCount(6);
  // Each with its full amount, not the card's short €3.6K.
  await expect(sheet.locator('.share-list li').first()).toContainText('Stocks');
  await expect(sheet.locator('.share-list li').first()).toContainText('€3,600.00');
  await expect(sheet.locator('.share-list li').last()).toContainText('€400.00');
  const shares = await sheet.locator('.share-list li span:last-child').allTextContents();
  expect(Math.abs(shares.reduce((sum, share) => sum + parseFloat(share), 0) - 100)).toBeLessThan(0.5);
  await expect(sheet.locator('.share-bar i')).toHaveCount(6);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('region', { name: 'Sources', exact: true }).locator('.gauge-all')).toHaveCount(0);
});
