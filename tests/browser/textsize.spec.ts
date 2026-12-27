// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings → Appearance → Text size scales every rem-based size, and the font can be the device's own; both survive a
// reload.
import { expect, test } from './clock';
import { choose, chosen } from './controls';
import { fitsWidth } from './setup';

test('a larger text size scales the whole type scale and is remembered', async ({ page }) => {
  await page.goto('/#/settings/appearance');
  const root = () => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
  const body = () => page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize));
  expect(await root()).toBe(16);
  const before = await body();
  await choose(page, 'Text size', 'Large');
  await expect.poll(root).toBe(18);
  expect(await body()).toBeGreaterThan(before);
  await page.reload();
  await expect.poll(root).toBe(18);
  await expect.poll(() => chosen(page, 'Text size')).toBe('Large');
  await choose(page, 'Text size', 'Small');
  await expect.poll(root).toBe(15);
  await choose(page, 'Text size', 'Default');
  await expect.poll(root).toBe(16);
});

test("the device's font replaces Olvos's own and is remembered", async ({ page }) => {
  await page.goto('/#/settings/appearance');
  const family = () => page.evaluate(() => getComputedStyle(document.body).fontFamily);
  expect(await family()).toMatch(/^"?Manrope/);
  const fonts = page.getByRole('group', { name: 'Font', exact: true });
  await fonts.getByRole('button', { name: 'Your device’s', exact: true }).click();
  await expect.poll(family).toMatch(/^system-ui/);
  await page.reload();
  await expect.poll(family).toMatch(/^system-ui/);
  await fonts.getByRole('button', { name: 'Olvos', exact: true }).click();
  await expect.poll(family).toMatch(/^"?Manrope/);
});

test('at 360 px with extra large text the tab names stay whole and a card’s link goes under its title', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('olvos-text-size', 'xlarge'));
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/#/overview');
  const tabs = page.locator('.mobile-nav button > span:not(.count)');
  await expect(tabs.first()).toBeVisible();
  for (const tab of await tabs.all()) {
    expect(await tab.evaluate(e => e.scrollWidth <= e.clientWidth + 1), await tab.textContent()).toBeTruthy();
  }
  const head = page
    .locator('.widget .widget-head')
    .filter({ has: page.locator('.widget-link') })
    .first();
  const title = await head.locator('h2').boundingBox();
  const link = await head.locator('.widget-link').boundingBox();
  expect(link && title && link.y >= title.y + title.height - 1).toBeTruthy();
});

test('at Extra large text an account row puts its amount under the name, which keeps the width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/settings/appearance');
  await choose(page, 'Text size', 'Extra large');
  await expect(page.locator('html')).toHaveAttribute('data-text-size', 'xlarge');
  await page.goto('/#/assets');
  const row = page.locator('.account-row').filter({ hasText: 'Long-term portfolio' });
  const shape = await row.evaluate(el => {
    const name = el.querySelector('.grow')!.getBoundingClientRect();
    const end = el.querySelector('.end')!.getBoundingClientRect();
    return { below: end.top >= name.bottom - 1, share: name.width / el.getBoundingClientRect().width };
  });
  expect(shape.below).toBeTruthy();
  expect(shape.share).toBeGreaterThan(0.6);
  expect(await fitsWidth(page)).toBeTruthy();
  // Overview's view picker reads its whole name, on its own line under the title.
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/#/overview');
  const picker = page.locator('.overview-head .named-view-choice .select-trigger');
  await expect(picker).toBeVisible();
  expect(
    await picker.evaluate(el => [...el.querySelectorAll('span')].every(s => s.scrollWidth <= s.clientWidth + 1)),
  ).toBeTruthy();
  // Where it sits keeps each part's name on one line, its amount under it.
  const part = page.locator('.hero-move').filter({ hasText: 'Other assets' });
  await expect(part).toBeVisible();
  const share = await part.evaluate(
    el => el.querySelector('.hero-move-name')!.getBoundingClientRect().width / el.getBoundingClientRect().width,
  );
  expect(share).toBeGreaterThan(0.6);
  // Cash flow's Accounts card too: whole names, nothing cut.
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/#/cash-flow');
  const names = page
    .locator('.card', { has: page.getByRole('heading', { name: 'Accounts', exact: true }) })
    .locator('.list-row .grow strong');
  await expect(names.first()).toBeVisible();
  for (const cut of await names.evaluateAll(els => els.map(el => el.scrollWidth > el.clientWidth + 1))) {
    expect(cut).toBeFalsy();
  }
});

test('at Extra large text on a phone the sample banner puts its button under its title', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/settings/appearance');
  await choose(page, 'Text size', 'Extra large');
  await page.goto('/#/overview');
  const banner = page.locator('.demo-banner');
  const shape = await banner.evaluate(el => {
    const title = el.querySelector('.grow')!.getBoundingClientRect();
    const button = el.querySelector('button')!.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el.querySelector('strong')!);
    return {
      below: button.top >= title.bottom - 1,
      lines: new Set([...range.getClientRects()].map(r => Math.round(r.top))).size,
    };
  });
  expect(shape.below).toBeTruthy();
  expect(shape.lines).toBeLessThanOrEqual(2);
});

test('at Extra large text a planning tool gives each answer its own row on a phone, so labels never set figures apart', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 844 });
  await page.goto('/#/settings/appearance');
  await choose(page, 'Text size', 'Extra large');
  await page.goto('/#/planning/retirement');
  const chance = page.locator('.stat').filter({ hasText: 'Chance it lasts' }).first();
  const atAge = page
    .locator('.stat')
    .filter({ hasText: /^At \d+/ })
    .first();
  await expect(chance).toBeVisible();
  const [a, b] = [(await atAge.boundingBox())!, (await chance.boundingBox())!];
  expect(Math.abs(a.x - b.x)).toBeLessThan(1);
  expect(b.y).toBeGreaterThan(a.y + a.height - 1);
});

test('at 360 px with Extra large text, Markets today names every index in full', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/#/settings/appearance');
  await choose(page, 'Text size', 'Extra large');
  await page.goto('/#/markets');
  const names = page.locator('.market-tile-head strong');
  await expect(names.first()).toBeVisible();
  const cut = await names.evaluateAll(els =>
    els.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.textContent),
  );
  expect(cut).toEqual([]);
  expect(await fitsWidth(page)).toBeTruthy();
});
