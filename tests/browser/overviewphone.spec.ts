// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The Overview's cards on a phone: a card's way on never squeezes its title or figure onto two lines, a plan line's
// amount sits under its name, and the risk card's figures keep their labels whole. Wider screens keep their layout.
import type { Locator, Page } from '@playwright/test';

import { expect, test } from './clock';
import { overviewView } from './controls';
import { fitsWidth } from './setup';

const card = (page: Page, name: string) =>
  page.locator('.widget').filter({ has: page.getByRole('heading', { name, exact: true, level: 2 }) });

const box = async (l: Locator) => (await l.boundingBox())!;

/** How many lines a piece of text takes. */
const lines = (l: Locator) =>
  l.evaluate(e => {
    const style = getComputedStyle(e);
    const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.25;
    return Math.round(e.getBoundingClientRect().height / line);
  });

test('on a phone every card keeps its link beside its title, whole, never over it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  await overviewView(page, 'Everything');
  await expect(page.locator('.dashboard .widget-link').first()).toBeVisible();
  const middle = (b: { y: number; height: number }) => b.y + b.height / 2;
  for (const head of await page.locator('.dashboard .widget-head:has(> .widget-link)').all()) {
    const heading = head.locator('h2');
    const name = (await heading.textContent()) ?? '';
    const [title, way] = [await box(heading), await box(head.locator('.widget-link'))];
    // Beside the title's first line, a finger tall, never under it and never over it: a long title wraps instead.
    const firstLine = { y: title.y, height: Math.min(title.height, 24) };
    expect(Math.abs(middle(firstLine) - middle(way)), name).toBeLessThan(12);
    expect(way.x, name).toBeGreaterThanOrEqual(title.x + title.width);
    expect(way.height, name).toBeGreaterThanOrEqual(44);
    expect(await lines(heading), name).toBeLessThanOrEqual(2);
    // The link says where it goes in full.
    expect(await head.locator('.widget-link').evaluate(e => e.scrollWidth <= e.clientWidth + 1), name).toBeTruthy();
  }
  // A long subtitle wraps under the title instead.
  const bills = card(page, 'Upcoming bills').locator('.widget-head');
  const [title, subtitle] = [await box(bills.locator('h2')), await box(bills.locator('p'))];
  expect(subtitle.y).toBeGreaterThanOrEqual(title.y + title.height - 1);
  expect(await bills.locator('p').evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy();
  expect(await fitsWidth(page)).toBeTruthy();
});

test('on a phone a plan line’s amount stands on its name’s line, and the risk figures keep their labels whole', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  await overviewView(page, 'Everything');
  const row = card(page, 'Investment plan').locator('.plan-row').first();
  await expect(row).toBeVisible();
  const [name, amount] = [await box(row.locator('.plan-row-what strong')), await box(row.locator('.plan-row-action'))];
  expect(amount.x).toBeGreaterThan(name.x + name.width - 1);
  expect(await lines(row.locator('.plan-row-what strong'))).toBe(1);
  const tiles = card(page, 'Risk & drawdown').locator('.risk-widget-stats > *');
  await expect(tiles).toHaveCount(3);
  for (const tile of await tiles.all()) {
    expect(await lines(tile.locator(':scope > span').first())).toBeLessThanOrEqual(1);
  }
  // Two a row, the third across.
  const [a, , c] = await Promise.all((await tiles.all()).map(box));
  expect(Math.round(c.width)).toBeGreaterThan(Math.round(a.width) * 1.5);
});

test('on a wide screen a card keeps its link beside the heading and a plan line its amount on the right', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/overview');
  await overviewView(page, 'Everything');
  const head = card(page, 'Upcoming bills').locator('.widget-head');
  await expect(head.locator('.widget-link')).toBeVisible();
  // (both in one reading: the cards above may still be settling)
  const apart = await head.evaluate(e => {
    const top = (selector: string) => e.querySelector(selector)!.getBoundingClientRect().y;
    return Math.abs(top('h2') - top('.widget-link'));
  });
  expect(apart).toBeLessThan(12);
  const row = card(page, 'Investment plan').locator('.plan-row').first();
  const [name, amount] = [await box(row.locator('.plan-row-what')), await box(row.locator('.plan-row-action'))];
  expect(amount.x).toBeGreaterThan(name.x + name.width - 1);
});

test('Back from a card’s link returns to where you were on Overview', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  await page.getByRole('combobox', { name: 'Overview view' }).click();
  await page.getByRole('option', { name: 'Everything' }).click();
  const link = page.locator('.widget').nth(6).locator('.widget-link').first();
  await link.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(1000);
  await link.click();
  await expect(page).not.toHaveURL(/#\/overview$/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/overview$/);
  await expect.poll(() => page.evaluate(() => window.scrollY), { timeout: 4000 }).toBeGreaterThan(before - 40);
  expect(await page.evaluate(() => window.scrollY)).toBeLessThan(before + 40);
});

test('Where it sits has its link level with its title, as every Overview card', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  const head = page.locator('.hero-parts > .card-head');
  const [title, link] = await Promise.all([
    head.locator('h2').boundingBox(),
    head.locator('.widget-link').boundingBox(),
  ]);
  expect(Math.abs(title!.y + title!.height / 2 - (link!.y + link!.height / 2))).toBeLessThan(1.5);
});
