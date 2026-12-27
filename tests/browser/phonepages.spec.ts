// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Phone pages lead with their answer: an account's value and largest holdings, Sources' ways to start.
import { expect, test } from './clock';
import { choose, chooseView } from './controls';
import { fitsWidth } from './setup';

test('an investment account’s summary is its value and largest holdings; returns and income have their own views', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments/ibkr');
  const largest = page.locator('.card', { has: page.getByRole('heading', { name: 'Largest holdings' }) });
  await expect(largest).toBeVisible();
  const rows = largest.locator('.list-row');
  expect(await rows.count()).toBeGreaterThan(0);
  expect(await rows.count()).toBeLessThanOrEqual(5);
  await expect(page.getByRole('heading', { name: 'Performance', exact: true })).toHaveCount(0);
  // All holdings is one tap from the summary.
  await largest.getByRole('button', { name: /^All \d+ holdings?$/ }).click();
  await expect(page).toHaveURL(/section=positions/);
  await choose(page, 'Source sections', 'Returns and risk');
  await expect(page).toHaveURL(/section=returns/);
  await expect(page.getByRole('heading', { name: 'Performance', exact: true })).toBeVisible();
  await choose(page, 'Source sections', 'Income and fees');
  await expect(page).toHaveURL(/section=income/);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('Sources starts with the ways in that need no connection, before the list of providers', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/sources');
  const starts = page.getByRole('group', { name: 'Without a connection' });
  await expect(starts).toBeVisible();
  for (const name of ['Add manually', 'A pension pot', 'Import a file']) {
    const tile = starts.getByRole('button', { name: new RegExp(`^${name}`) });
    await expect(tile).toBeVisible();
    expect((await tile.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  const search = page.getByRole('textbox', { name: /search/i }).first();
  expect((await starts.boundingBox())!.y).toBeLessThan((await search.boundingBox())!.y);
  // All three fit one row on a phone.
  const boxes = await Promise.all(
    ['Add manually', 'A pension pot', 'Import a file'].map(name =>
      starts.getByRole('button', { name: new RegExp(`^${name}`) }).boundingBox(),
    ),
  );
  expect(new Set(boxes.map(box => Math.round(box!.y))).size).toBe(1);
});

test('on a phone a listing shows its price and chart, then facts or financials and news, one at a time', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/markets/SMPL');
  await expect(page.getByRole('heading', { name: 'Price history' })).toBeVisible();
  const sections = page.getByRole('group', { name: 'Listing sections' });
  await expect(sections).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Key facts' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'In the news' })).toHaveCount(0);
  await sections.getByRole('button', { name: 'Financials and news' }).click();
  await expect(page.getByRole('heading', { name: 'In the news' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Key facts' })).toHaveCount(0);
  // Another listing opens on its facts again.
  await page.goto('/#/markets/EXON.DE');
  await expect(
    page.getByRole('group', { name: 'Listing sections' }).getByRole('button', { name: 'Facts' }),
  ).toHaveAttribute('aria-pressed', 'true');
});

test('on a wide screen a listing keeps every part in sight, with no section switch', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/markets/SMPL');
  await expect(page.getByRole('heading', { name: 'Key facts' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'In the news' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Listing sections' })).toHaveCount(0);
});

test('on a phone a report leads with its total, and its three choices show their whole names', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/#/cash-flow/reports');
  const answer = page.getByRole('group', { name: 'Spending' }).filter({ hasText: 'in this period' });
  await expect(answer).toContainText(/€[\d,]+\.\d{2}/);
  const cut = await page
    .locator('.report-choices .select-trigger span')
    .evaluateAll(spans => spans.filter(s => s.scrollWidth > s.clientWidth + 1).map(s => s.textContent));
  expect(cut).toEqual([]);
  // Save and Export stay on the title's row.
  const title = await page.locator('.card-head').filter({ hasText: 'Export' }).getByRole('heading').boundingBox();
  const save = await page.getByRole('button', { name: 'Save', exact: true }).boundingBox();
  expect(Math.abs(save!.y + save!.height / 2 - (title!.y + title!.height / 2))).toBeLessThan(12);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('on a narrow phone a holding’s figures are rows, each amount whole beside its name', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/#/investments');
  await page.locator('.list-row, tbody tr').first().click();
  const figures = page.locator('.holding-stats .stat');
  await expect(figures).toHaveCount(4);
  for (const figure of await figures.all()) {
    const box = (await figure.boundingBox())!;
    expect(box.height).toBeLessThan(80);
    const name = (await figure.locator('> span').first().boundingBox())!;
    const amount = (await figure.locator('> strong').boundingBox())!;
    // Name left, amount right, on one line.
    expect(amount.x).toBeGreaterThan(name.x + name.width - 1);
    expect(await figure.locator('> strong').evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy();
  }
});

test('on a phone an activity row is two lines: name and details left, amount and kind right', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  await chooseView(page, 'Activity');
  const row = page.locator('.activity-day li').first();
  const kind = (await row.locator('.activity-kind').boundingBox())!;
  const amount = (await row.locator('.num').boundingBox())!;
  const text = (await row.locator('.activity-text').boundingBox())!;
  expect(kind.y).toBeGreaterThan(amount.y);
  expect(kind.x).toBeGreaterThan(text.x + text.width - 1);
  expect((await row.boundingBox())!.height).toBeLessThan(text.height + 40);
});

test('on a phone each Settings group is a card of rows with a hairline between, each row a full touch target', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/settings');
  const group = page.locator('.settings-nav ul').first();
  const style = await group.evaluate(e => {
    const css = getComputedStyle(e);
    return { border: css.borderTopWidth, radius: parseFloat(css.borderTopLeftRadius) };
  });
  expect(style.border).toBe('1px');
  expect(style.radius).toBeGreaterThan(0);
  for (const row of await page.locator('.settings-nav-item').all()) {
    expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  }
  expect(await fitsWidth(page)).toBeTruthy();
});

for (const [tool, name] of [
  ['growth', 'End balance'],
  ['retirement', 'Does it work?'],
  ['goal', 'Reached in'],
  ['loan', 'Paid off in'],
]) {
  test(`Planning's ${tool} tool leads with ${name} on the answer panel`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/#/planning/${tool}`);
    const answer = page.locator('.stats > .stat-answer');
    await expect(answer).toHaveCount(1);
    await expect(answer).toContainText(name);
    expect(await fitsWidth(page)).toBeTruthy();
  });
}

test('the tab bar marks the current page with a tinted pill behind its icon', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  const nav = page.locator('.mobile-nav');
  const pill = (name: string) =>
    nav
      .getByRole('button', { name, exact: true })
      .locator('svg')
      .first()
      .evaluate(el => getComputedStyle(el).backgroundColor);
  await expect(nav.getByRole('button', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
  expect(await pill('Overview')).not.toBe('rgba(0, 0, 0, 0)');
  expect(await pill('Cash flow')).toBe('rgba(0, 0, 0, 0)');
});

test.describe('with a touch screen', () => {
  test.use({ hasTouch: true });

  test('a finger that lands on a menu button to scroll leaves it shut; a tap opens it', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#/overview');
    const view = page.locator('.hero').getByRole('button', { name: /^View: / });
    await view.scrollIntoViewIfNeeded();
    // What a browser sends when a touch on the button turns into a scroll: down, then cancelled, no click.
    await view.evaluate(el => {
      const at = { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0 };
      el.dispatchEvent(new PointerEvent('pointerdown', at));
      el.dispatchEvent(new PointerEvent('pointercancel', at));
    });
    await page.waitForTimeout(300);
    await expect(page.getByRole('menu')).toHaveCount(0);
    const box = (await view.boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
  });
});

test('while the day’s rates load, net worth waits instead of showing a smaller sum', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  await page.route('**/api/fx', async route => {
    await held;
    await route.continue();
  });
  await page.goto('/#/overview');
  const hero = page.locator('.hero-figure');
  await expect(hero.locator('.hero-value-pending')).toBeVisible();
  await expect(hero).not.toContainText('€');
  release();
  await expect(hero.locator('.hero-value')).toContainText('€137,945');
});

test('a phone reaches Simple and Advanced from the More sheet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  await page
    .locator('.mobile-nav')
    .getByRole('button', { name: /^More pages/ })
    .click();
  const sheet = page.getByRole('dialog');
  const advanced = sheet.getByRole('radio', { name: 'Advanced' }).or(sheet.getByRole('button', { name: 'Advanced' }));
  await expect(advanced.first()).toBeVisible();
  const box = (await advanced.first().boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
});

test('source tables and every settings section remain usable in both themes on phones', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments/ibkr');
  await expect(page.getByRole('heading', { name: 'Long-term portfolio', level: 1 })).toBeVisible();
  for (const theme of ['light', 'dark']) {
    await page.goto('/#/settings/appearance');
    await choose(page, 'Light or dark', theme === 'dark' ? 'Dark' : 'Light');
    await choose(page, 'Density', theme === 'dark' ? 'Compact' : 'Comfortable');
    for (const section of ['Appearance', 'Display', 'Categories', 'Security', 'Data & backups', 'About']) {
      await page.goto('/#/settings');
      await page
        .getByRole('navigation', { name: 'Settings sections' })
        .getByRole('button', { name: section, exact: true })
        .click();
      await expect.poll(() => fitsWidth(page), { message: section }).toBeTruthy();
    }
    await page.goto('/#/investments/ibkr');
    for (const section of ['Open positions', 'Closed positions', 'Cash activity']) {
      await choose(page, 'Source sections', section);
      await expect(page.getByRole('table')).toBeVisible();
      await expect(page.getByRole('table').locator('tbody tr').first()).toBeVisible();
      if (section === 'Open positions') {
        await expect
          .poll(() =>
            page.locator('.positions-table').evaluate(table => table.getBoundingClientRect().right <= innerWidth),
          )
          .toBeTruthy();
      }

      await expect.poll(() => fitsWidth(page), { message: section }).toBeTruthy();
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/sources');
  await expect
    .poll(() =>
      page
        .locator('.content')
        .evaluate(
          content =>
            content.getBoundingClientRect().left >= document.querySelector('.sidebar')!.getBoundingClientRect().right,
        ),
    )
    .toBeTruthy();
});
