// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Investments → Allocation: gauges by source, class, region and sector, and the holdings as a treemap, Simple too.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { choose, chooseView } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

for (const width of [1280, 390]) {
  test(`the allocation view shows five gauges and the composition at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/investments');
    await page.reload();
    await chooseView(page, 'Allocation');
    for (const title of ['Sources', 'Asset classes']) {
      const gauge = page.getByRole('region', { name: title, exact: true });
      await expect(gauge).toBeVisible();
      await expect(gauge.getByRole('img')).toHaveAttribute('aria-label', new RegExp(`^${title}: largest is `));
    }
    // The sample has no country, sector or currency facts: one card for the three, no ring around "Unknown", one line
    // of how the whole splits between the reasons, each kept apart and labelled, not spread over known ones.
    for (const title of ['Regions', 'Sectors', 'Currencies']) {
      await expect(page.getByRole('region', { name: title, exact: true })).toHaveCount(0);
    }
    const gauge = page.getByRole('region', { name: 'Regions, sectors and currencies', exact: true });
    // Part of it doesn't apply (coins, metals, cash): only where it applies is it called not known.
    await expect(gauge.getByRole('img')).toHaveAttribute(
      'aria-label',
      'Regions, sectors and currencies: not known yet where it applies',
    );
    await expect(gauge).toContainText('Not known yet for any holding it applies to.');
    await expect(gauge.locator('svg.gauge')).toHaveCount(0);
    await expect(gauge).toContainText('Unknown');
    await expect(gauge).toContainText('Funds, not broken down');
    await expect(gauge).toContainText('Doesn’t apply: coins, metals, cash');
    const composition = page.getByRole('region', { name: 'Composition', exact: true });
    expect(await composition.locator('.treemap-cell').count()).toBeGreaterThan(3);
    expect(await fitsWidth(page)).toBeTruthy();
  });
}

test('Simple offers Essentials and Allocation as its two views on Investments', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/investments');
  await page.getByRole('button', { name: 'Display options', exact: true }).click();
  await choose(page, 'Detail', 'Simple');
  await page.keyboard.press('Escape');
  // Two views: two buttons.
  const views = page.getByRole('group', { name: 'Page view', exact: true });
  await expect(views.getByRole('button')).toHaveText(['Essentials', 'Allocation']);
  await views.getByRole('button', { name: 'Allocation', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Asset classes', exact: true })).toBeVisible();
});

// A point on a gauge's arc just past its left end, where the largest part starts: in the ring's own units (a
// radius of 80 around 100,100 in a 200 by 112 box), scaled to where the ring is drawn.
const onArc = (box: { x: number; y: number; width: number; height: number }) => {
  const angle = (200 * Math.PI) / 180;
  return {
    x: box.x + ((100 + 80 * Math.cos(angle)) / 200) * box.width,
    y: box.y + ((100 + 80 * Math.sin(angle)) / 112) * box.height,
  };
};

test('a gauge answers a pointer: the part lifts, the rest dim, and a card names its amount and share', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/investments');
  await chooseView(page, 'Allocation');
  const gauge = page.getByRole('region', { name: 'Asset classes', exact: true });
  const ring = gauge.getByRole('group', { name: 'Asset classes: point at a part, or use the arrow keys' });
  // The largest is named in the ring's middle and leads the list under it.
  const largest = (await gauge.locator('.gauge-centre span').textContent())!.trim();
  await expect(gauge.locator('.gauge-legend li').first()).toContainText(largest);
  // The mouse on the ring's left end: the largest part, which starts there.
  const box = (await ring.locator('svg').boundingBox())!;
  const point = onArc(box);
  await page.mouse.move(point.x, point.y);
  const card = gauge.locator('.part-card');
  await expect(card).toContainText(largest);
  await expect(card).toContainText('%');
  await expect(gauge.locator('.ring-part.is-dim').first()).toBeAttached();
  await page.mouse.move(box.x + box.width / 2, box.y - 120);
  await expect(card).toBeHidden();
  // The keys step through the parts, said aloud; Escape clears.
  await ring.focus();
  await page.keyboard.press('ArrowRight');
  await expect(ring.locator('[aria-live]')).toContainText(largest);
  await page.keyboard.press('ArrowRight');
  await expect(ring.locator('[aria-live]')).not.toContainText(largest);
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
});

test('on a phone a tap opens a part’s card, a second tap or a tap elsewhere closes it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  await chooseView(page, 'Allocation');
  const gauge = page.getByRole('region', { name: 'Asset classes', exact: true });
  const svg = gauge.locator('svg.gauge');
  // In the middle of the screen, clear of the phone's bars.
  await svg.evaluate(el => el.scrollIntoView({ block: 'center' }));
  const box = (await svg.boundingBox())!;
  const left = onArc(box);
  await page.mouse.click(left.x, left.y);
  const card = gauge.locator('.part-card');
  await expect(card).toBeVisible();
  expect(await fitsWidth(page)).toBeTruthy();
  // Above the ring, never over the figures in its middle.
  const cardBox = (await card.boundingBox())!;
  const figures = (await gauge.locator('.gauge-centre strong').boundingBox())!;
  expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(figures.y);
  await page.mouse.click(left.x, left.y);
  await expect(card).toBeHidden();
  await page.mouse.click(left.x, left.y);
  await expect(card).toBeVisible();
  await page.getByRole('heading', { name: 'Asset classes', exact: true }).click();
  await expect(card).toBeHidden();
});

test('fund holdings by currency that could not be read say so, and a retry reads them again', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/funds/overlap', route =>
    ++reads === 1
      ? route.fulfill({ status: 500, json: { error: 'Unavailable' } })
      : route.fulfill({ json: { funds: {}, names: {}, pairs: [] } }),
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/investments');
  await chooseView(page, 'Allocation');
  const failed = page.getByRole('alert').filter({ hasText: 'Couldn’t load what your funds hold, by currency.' });
  await expect(failed).toBeVisible();
  await failed.getByRole('button', { name: 'Try again' }).click();
  await expect(failed).toBeHidden();
});

test('a ring draws the four largest sectors and the rest as one, each listed under it; the full list still names every one', async ({
  page,
}) => {
  await page.goto('/#/investments');
  const voo = await page.locator('[data-holding]').filter({ hasText: 'VOO' }).first().getAttribute('data-holding');
  // A fund's saved holdings, each in its own sector and country: eight named parts for the ring.
  const sectors = [
    'Technology',
    'Health care',
    'Financials',
    'Energy',
    'Utilities',
    'Materials',
    'Industrials',
    'Real estate',
  ];
  const countries = ['US', 'GB', 'DE', 'FR', 'JP', 'CA', 'NL', 'CH'];
  const before = await (await page.request.get('/api/instruments')).json();
  const saved = await page.request.post('/api/instruments/save', {
    data: {
      keys: [voo],
      expectedRevision: before.revision,
      facts: {
        asOf: '2026-10-01',
        reference: 'Synthetic factsheet',
        payments: [],
        constituents: sectors.map((sector, i) => ({
          name: `Synthetic holding ${i + 1}`,
          isin: '',
          sector,
          country: countries[i],
          weight: String(12 - i),
        })),
      },
    },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  await page.reload();
  await chooseView(page, 'Allocation');
  // Regions are drawn on the world: each country the fund names shaded, and no ring.
  const regions = page.getByRole('region', { name: 'Regions', exact: true });
  await expect(regions.locator('.spending-map path.spent')).toHaveCount(countries.length);
  await expect(regions.locator('.spending-map path.spent title').first()).toHaveText(/: .+%$/);
  await expect(regions.locator('.gauge-ring')).toHaveCount(0);
  const gauge = page.getByRole('region', { name: 'Sectors', exact: true });
  // Four named sectors, one "4 others", and the three parts that say what isn't known or doesn't apply: unknown,
  // no sector, and funds not broken down. Eleven parts in all, drawn as eight.
  await expect(gauge.locator('.ring-part')).toHaveCount(8);
  // Every part drawn is listed, the others last.
  for (const card of [gauge, regions]) {
    await expect(card.locator('.gauge-legend li')).toHaveCount(8);
    await expect(card.locator('.gauge-legend li').last()).toContainText('4 others');
  }
  await gauge.getByRole('button', { name: /^Show all \d+$/ }).click();
  const list = page.getByRole('dialog', { name: 'Sectors' }).locator('.share-list > li');
  await expect(list).toHaveCount(11);
  for (const sector of sectors) await expect(list.filter({ hasText: sector })).toHaveCount(1);
  await expect(list.filter({ hasText: /others?$/ })).toHaveCount(0);
  await expect(list.filter({ hasText: 'No sector: coins, metals, cash' })).toHaveCount(1);
});

test('a breakdown that applies to nothing held says so, never that it is unknown', async ({ page }) => {
  const sample = demoWorkspace();
  // Only the crypto wallet: no country, sector or currency applies to a coin.
  const workspace = { ...sample, accounts: sample.accounts.filter(a => a.id === 'crypto'), transactions: [] };
  await loadWorkspace(page, workspace);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/#/investments');
  await chooseView(page, 'Allocation');
  const title = 'Regions, sectors and currencies';
  const gauge = page.getByRole('region', { name: title, exact: true });
  await expect(gauge.getByRole('img')).toHaveAttribute('aria-label', `${title}: doesn’t apply to anything you hold`);
  await expect(gauge).toContainText('Doesn’t apply to anything you hold.');
  await expect(gauge).not.toContainText('Unknown');
  await expect(gauge).not.toContainText('not known');
  expect(await fitsWidth(page)).toBeTruthy();
});

test('Everything splits by source once: the Portfolios table, without the same ring in Allocation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/#/investments');
  await chooseView(page, 'Everything');
  await expect(page.getByRole('heading', { name: 'Portfolios', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Asset classes', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Sources', exact: true })).toHaveCount(0);
  // The month's figure on Day by day says what it measures.
  await expect(page.locator('.gain-calendar-sum')).toContainText('Gained or lost, money added left out');
});

test('the composition says each return in words, and what usual means is a tap away', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  await chooseView(page, 'Allocation');
  const parts = page.locator('.composition-card .treemap-wrap > .sr-only > li');
  await expect(parts.first()).toHaveText(/%, open return ([+-][\d.,]+%|unknown)$/);
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Everything');
  await page.getByRole('button', { name: 'What is Usual?' }).click();
  await expect(page.locator('.info-pop .usual-amount').first()).toHaveText(/€[\d.,]+$/);
});

test('Composition gives each of ten holdings its own colour', async ({ page }) => {
  await page.goto('/#/investments');
  await chooseView(page, 'Everything');
  const card = page.locator('.composition-card');
  await card.scrollIntoViewIfNeeded();
  const tiles = card.locator('.treemap-cell rect');
  await expect(tiles.first()).toBeVisible();
  const colours = await tiles.evaluateAll(els => els.map(e => getComputedStyle(e).fill));
  expect(colours.length).toBeGreaterThan(8);
  expect(new Set(colours).size).toBe(colours.length);
});
