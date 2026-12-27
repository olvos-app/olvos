// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Hidden amounts also hide percentages of your own money: shares of a whole, rates of income or assets, progress.
import { expect, test } from './clock';
import { choose, chooseView, overviewView } from './controls';
import { loadWorkspace } from './setup';

test('hidden amounts hide shares and rates of your money on every page that shows them', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const hide = () => page.getByRole('button', { name: 'Hide amounts', exact: true }).first().click();
  const show = () => page.getByRole('button', { name: 'Show amounts', exact: true }).first().click();
  await page.goto('/#/assets');
  const owned = page.locator('.owned-kinds');
  await expect(owned).toContainText(/\d%/);
  await hide();
  // Accounts & assets: what you own by kind, as text and as equal parts of the bar.
  await expect(owned).not.toContainText(/\d%/);
  const widths = await owned
    .locator('.share-bar i')
    .evaluateAll(parts => parts.map(p => p.getBoundingClientRect().width));
  expect(widths.length).toBeGreaterThan(1);
  expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(2);
  await show();

  // Each share is seen first, so its absence afterwards is the hiding and not a page still loading.
  for (const [address, place, share] of [
    ['/#/overview', '.key-numbers', /\d%/],
    ['/#/cash-flow', '.stat-answer', /\d+% of money in/],
    ['/#/planning/growth', 'main .stats', /\d+% of the total/],
  ] as const) {
    await page.goto(address);
    if (address === '/#/overview') await overviewView(page, 'Everything');
    const figures = page.locator(place).first();
    await expect(figures).toContainText(share);
    await hide();
    await expect(figures).not.toContainText(share);
    await expect(figures).toContainText('•');
    await show();
  }
});

test('an asset’s page hides your share of it with the amounts', async ({ page }) => {
  await loadWorkspace(page, {
    version: 1,
    demo: false,
    accounts: [
      {
        id: 'flat',
        name: 'Flat',
        institution: 'Manual',
        kind: 'Property',
        currency: 'EUR',
        amount: '200000.00',
        asOf: '2026-01-01',
        fx: '1',
        fxDate: '2026-01-01',
        share: 40,
      },
    ],
    transactions: [],
  });
  await page.goto('/#/assets/flat');
  const share = page.locator('.stat', { hasText: 'Your share' });
  await expect(share).toContainText('40%');
  await page.getByRole('button', { name: 'Hide amounts', exact: true }).first().click();
  await expect(share).toContainText('•');
  await expect(share).not.toContainText('40%');
  await page.getByRole('button', { name: 'Show amounts', exact: true }).first().click();
  await loadWorkspace(page);
});

test('with amounts hidden, each part in Where it sits stays level with its amount and gives no share away', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  await page.getByRole('button', { name: 'Hide amounts' }).first().click();
  const rows = page.locator('.hero-move');
  await expect(rows.first()).toBeVisible();
  await expect(page.locator('.hero-parts')).not.toContainText(/\d+% of what you own/);
  for (const row of await rows.all()) {
    const [name, amount] = await Promise.all([
      row.locator('.hero-move-name').boundingBox(),
      row.locator('.hero-move-end').boundingBox(),
    ]);
    expect(Math.abs(name!.y + name!.height / 2 - (amount!.y + amount!.height / 2))).toBeLessThan(3);
    expect(Math.abs(name!.height - amount!.height)).toBeLessThan(8);
  }
});

test('hidden amounts hide the savings rate, the monthly change of your net worth and how much of it has facts', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const hide = () => page.getByRole('button', { name: 'Hide amounts', exact: true }).first().click();
  const show = () => page.getByRole('button', { name: 'Show amounts', exact: true }).first().click();

  await page.goto('/#/cash-flow');
  await chooseView(page, 'Trends');
  const months = page.locator('.card.by-month');
  await months.getByRole('button', { name: 'Kept', exact: true }).click();
  const bar = months.getByRole('group', { name: 'Savings rate by month', exact: true }).getByRole('button').first();
  await bar.focus();
  await expect(months).toContainText(/\d%/);
  await hide();
  await bar.focus();
  await expect(months.locator('.month-readout')).toContainText('•');
  await expect(months).not.toContainText(/\d%/);
  await show();

  await page.goto('/#/cash-flow/reports');
  await choose(page, 'Report view', 'Net worth');
  const worth = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Net worth by month' }) });
  await expect(worth).toContainText(/\d%/);
  await hide();
  await expect(worth).not.toContainText(/\d%/);
  await show();

  await page.goto('/#/investments');
  const voo = await page.locator('[data-holding]').filter({ hasText: 'VOO' }).first().getAttribute('data-holding');
  const { revision } = await (await page.request.get('/api/instruments')).json();
  const parts = [{ name: 'Synthetic part', isin: '', sector: 'Technology', country: 'US', weight: '60' }];
  const saved = await page.request.post('/api/instruments/save', {
    data: {
      keys: [voo],
      facts: { asOf: '2026-10-01', reference: 'Synthetic factsheet', payments: [], constituents: parts },
      expectedRevision: revision,
    },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  await page.reload();
  await chooseView(page, 'Facts and overlap');
  const known = page.locator('.research-stats');
  await expect(known).toContainText(/\d%/);
  await hide();
  await expect(known).not.toContainText(/\d%/);
  await show();
  const after = await (await page.request.get('/api/instruments')).json();
  await page.request.post('/api/instruments/save', {
    data: { keys: Object.keys(after.entries), facts: null, expectedRevision: after.revision },
  });
});
