// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Cash flow's top row in the app's look: what was kept leads on the filled panel, money in and out beside it as tiles,
// each figure still opening what it is made of, at a desktop width and on a phone, in light and dark.
import { expect, test } from './clock';
import { amounts, chooseView } from './controls';
import { fitsWidth } from './setup';

for (const [width, scheme] of [
  [1280, 'light'],
  [390, 'dark'],
] as const) {
  test(`kept leads on the filled panel, money in and out beside it, at ${width}px in ${scheme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/#/cash-flow');
    const row = page.locator('.cash-summary');
    const tiles = row.locator(':scope > .stat');
    await expect(tiles.first()).toHaveClass(/stat-answer/);
    await expect(tiles.first()).toContainText('Kept');
    await expect(tiles.nth(1)).toContainText('Money in');
    await expect(tiles.nth(2)).toContainText('Money out');
    // The answer is a filled field, the tiles the plain surface with a hairline and no shadow.
    const look = (i: number) =>
      tiles.nth(i).evaluate(e => {
        const s = getComputedStyle(e);
        return { image: s.backgroundImage, shadow: s.boxShadow };
      });
    expect((await look(0)).image).toContain('gradient');
    expect((await look(1)).image).toBe('none');
    expect((await look(1)).shadow).toBe('none');
    // The figures still open what they are made of.
    await tiles.nth(1).locator('.figure-explain').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const [answer, inTile, outTile] = await Promise.all([0, 1, 2].map(i => tiles.nth(i).boundingBox()));
    if (width < 600) {
      // The answer takes the row; money in and out share the one under it, their names on one line.
      expect(answer!.width).toBeGreaterThan(inTile!.width * 1.8);
      expect(Math.abs(inTile!.y - outTile!.y)).toBeLessThan(2);
      expect(inTile!.y).toBeGreaterThan(answer!.y + answer!.height - 2);
      for (const i of [1, 2]) {
        // The name sits on the round sign's one row (28 px); wrapped, it would be two lines of text.
        const name = (await tiles.nth(i).locator(':scope > span').first().boundingBox())!;
        expect(name.height).toBeLessThanOrEqual(30);
      }
    } else {
      expect(Math.abs(answer!.y - inTile!.y)).toBeLessThan(2);
    }
    expect(await fitsWidth(page)).toBeTruthy();
    await amounts(page, 'Hide');
    await expect(tiles.first().locator('strong')).not.toHaveText(/\d/);
    await amounts(page, 'Show');
  });
}

test('on a phone, with nothing moved to investments, money in and out still share their row', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  // The month's answer as it comes, without the fourth figure.
  await page.route('**/api/cashflow', async route => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, contributions: 0 } });
  });
  await page.goto('/#/cash-flow');
  const tiles = page.locator('.cash-summary:not(.cash-summary-loading) > .stat');
  await expect(tiles.first()).toHaveClass(/stat-answer/);
  await expect(tiles).toHaveCount(3);
  const [inTile, outTile] = await Promise.all([tiles.nth(1).boundingBox(), tiles.nth(2).boundingBox()]);
  expect(Math.abs(inTile!.y - outTile!.y)).toBeLessThan(2);
  expect(Math.abs(inTile!.width - outTile!.width)).toBeLessThan(2);
});

test('on a phone the page’s actions sit on one line, and a switch draws no bar of its own', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.route('**/api/cashflow', async route => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, toReview: 84 } });
  });
  await page.goto('/#/cash-flow');
  const chip = page.locator('.page-head .attention-chip');
  await expect(chip).toBeVisible();
  const middles = await page.locator('.page-head .page-actions > *').evaluateAll(all =>
    all
      .filter(e => e.getClientRects().length)
      .map(e => {
        const box = e.getBoundingClientRect();
        return { middle: box.top + box.height / 2, height: box.height };
      }),
  );
  for (const each of middles) expect(Math.abs(each.middle - middles[0].middle)).toBeLessThan(2);
  expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // A switch scrolls sideways only, with its bar hidden.
  await chooseView(page, 'Review');
  const look = await page
    .locator('#cash-flow-months .segmented')
    .first()
    .evaluate(e => ({ y: getComputedStyle(e).overflowY, bar: getComputedStyle(e).scrollbarWidth }));
  expect(look).toEqual({ y: 'hidden', bar: 'none' });
});

for (const [width, size] of [
  [360, 'default'],
  [390, 'xlarge'],
] as const) {
  test(`long amounts keep every digit at ${width}px with ${size} text, each tile on its own row`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(value => localStorage.setItem('olvos-text-size', value), size);
    await page.route('**/api/cashflow', async route => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({
        response,
        json: { ...body, income: 1234567.89, spending: 987654.32, saved: 246913.57 },
      });
    });
    await page.goto('/#/cash-flow');
    const tiles = page.locator('.cash-summary:not(.cash-summary-loading) > .stat');
    await expect(tiles.first()).toHaveClass(/stat-answer/);
    await expect(tiles.nth(1).locator('strong .figure-explain > span').first()).toHaveText('€1,234,567.89');
    await expect(tiles.nth(2).locator('strong .figure-explain > span').first()).toHaveText('€987,654.32');
    const clipped = await tiles
      .locator(':scope > strong')
      .evaluateAll(all => all.filter(e => e.scrollWidth > e.clientWidth + 1).length);
    expect(clipped).toBe(0);
    const [inTile, outTile] = await Promise.all([tiles.nth(1).boundingBox(), tiles.nth(2).boundingBox()]);
    expect(outTile!.y).toBeGreaterThan(inTile!.y + inTile!.height - 2);
    expect(await fitsWidth(page)).toBeTruthy();
  });
}

for (const width of [390, 1280]) {
  test(`money moved to investments is said on the panel, and the page barely moves as the totals arrive at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/api/cashflow', async route => {
      await new Promise(done => setTimeout(done, 800));
      await route.continue();
    });
    await page.goto('/#/cash-flow');
    const next = page.locator('.page-views');
    await expect(page.locator('.cash-summary-loading')).toBeVisible();
    const waiting = (await next.boundingBox())!.y;
    const tiles = page.locator('.cash-summary:not(.cash-summary-loading) > .stat');
    await expect(tiles.first().locator('.stat-also')).toHaveText('€500.00 moved to investments, not spending');
    // Three tiles, whatever the month holds.
    await expect(tiles).toHaveCount(3);
    await page.waitForTimeout(300);
    expect(Math.abs((await next.boundingBox())!.y - waiting)).toBeLessThanOrEqual(16);
  });
}

for (const width of [360, 1280]) {
  test(`adding a payment is the one main action, the rest in More, at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.route('**/api/cashflow', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), toReview: 84 } });
    });
    await page.goto('/#/cash-flow');
    const add = page.getByRole('button', { name: 'Add a payment', exact: true });
    const more = page.getByRole('button', { name: 'More actions', exact: true });
    await expect(add).toBeVisible();
    await expect(add).toHaveText(width < 600 ? 'Add' : 'Add a payment', { useInnerText: true });
    const title = (await page.getByRole('heading', { name: 'Cash flow', level: 1 }).boundingBox())!;
    const [addBox, moreBox] = await Promise.all([add.boundingBox(), more.boundingBox()]);
    if (width < 600) {
      // Beside the title, on its line; the review, the accounts and Customise in the row under it, all on screen.
      for (const box of [addBox!, moreBox!]) {
        expect(Math.abs(box.y + box.height / 2 - (title.y + title.height / 2))).toBeLessThan(8);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
      const row = page.locator('.page-head .page-actions');
      expect(await row.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy();
      await expect(row.locator('.attention-chip')).toBeVisible();
    }
    await more.click();
    await expect(page.getByRole('menuitem')).toHaveText(['Find a transaction', 'Reports', 'Import']);
    await page.keyboard.press('Escape');
    await add.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await fitsWidth(page)).toBeTruthy();
  });
}

test('on a phone where the month went comes before its payments, and a payment is two lines', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/cash-flow');
  const categories = page.locator('.cash-categories');
  const list = page.locator('.cash-transactions');
  await expect(list.locator('tbody tr').first()).toBeVisible();
  const [above, below] = await Promise.all([categories.boundingBox(), list.boundingBox()]);
  expect(above!.y + above!.height).toBeLessThanOrEqual(below!.y);
  // The document agrees with the screen, so the keyboard and a screen reader meet the summary first too.
  const order = await page
    .locator('.cash-categories, .cash-transactions')
    .evaluateAll(nodes => nodes.map(node => (node.classList.contains('cash-categories') ? 'summary' : 'payments')));
  expect(order).toEqual(['summary', 'payments']);
  // The accounts follow the payments.
  const accounts = page.locator('.card', { has: page.getByRole('heading', { name: 'Accounts', exact: true }) });
  expect((await accounts.boundingBox())!.y).toBeGreaterThan(below!.y + below!.height - 1);
  // A row's category sits beside its date line, under the amount, so a short name keeps the row to two lines.
  const row = list.locator('tbody tr', { hasText: 'Pharmacy' });
  const chip = row.locator('td.amount .row-category');
  await expect(chip).toBeVisible();
  expect((await row.boundingBox())!.height).toBeLessThan(80);
  expect(await fitsWidth(page)).toBeTruthy();
  // A search being typed survives the page growing past a phone's width and back, its field still in use.
  const search = list.getByRole('searchbox').or(list.getByRole('textbox')).first();
  await search.fill('pharm');
  await page.setViewportSize({ width: 1000, height: 844 });
  await expect(list.locator('tbody tr').first()).toContainText('Pharmacy');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(search).toHaveValue('pharm');
  await expect(search).toBeFocused();
});
