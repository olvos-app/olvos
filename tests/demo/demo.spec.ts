// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The live demo shows the sample data on every page, asks nobody but its own website, and forgets on a reload.
import { readFileSync } from 'node:fs';

import { expect, type Page, test } from '@playwright/test';

const PAGES = ['overview', 'assets', 'cash-flow', 'investments', 'markets', 'planning', 'sources', 'tools', 'settings'];

const post = (page: Page, path: string, body: object) =>
  page.evaluate(
    async ([to, sent]) => {
      const answer = await fetch(`/api/${to}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: sent,
      });
      return { status: answer.status, text: await answer.text() };
    },
    [path, JSON.stringify(body)],
  );

test('every page opens with sample data, and nothing leaves the website', async ({ page, baseURL }) => {
  const outside: string[] = [];
  const errors: string[] = [];
  page.on('request', request => {
    if (!/^(blob|data):/.test(request.url()) && !request.url().startsWith(String(baseURL))) outside.push(request.url());
  });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./');
  const main = page.locator('main');
  await expect(main).toContainText('This is the live demo');
  await expect(main).toContainText(/€\d/);
  for (const name of PAGES) {
    await page.goto(`./#/${name}`);
    await expect(main.getByRole('heading').first()).toBeVisible();
    await expect(main).not.toContainText(/could not|couldn’t (?!be checked)/i);
  }
  expect(errors).toEqual([]);
  expect(outside).toEqual([]);
});

test('every page opens on Everything, and the holdings have their logos', async ({ page }) => {
  const main = page.locator('main');
  for (const name of ['overview', 'assets', 'cash-flow', 'investments']) {
    await page.goto(`./#/${name}`);
    await expect(main.getByText('Everything', { exact: true }).first(), name).toBeVisible();
    // Nothing for the visitor to set up first.
    await expect(main).not.toContainText(/No goals yet|No budgets yet|Nothing connected/);
  }
  const holdings = main.getByRole('table').filter({ hasText: 'Vanguard S&P 500 ETF' }).first();
  const row = holdings.getByRole('row').filter({ hasText: 'AAPL' });
  await row.scrollIntoViewIfNeeded();
  // A logo is fetched as its row comes into view, so it is drawn a moment after the scroll.
  const drawn = () => row.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth);
  await expect.poll(drawn).toBeGreaterThan(0);
});

test('past exchange rates come with the demo, and Markets has made-up prices that say so', async ({ page }) => {
  await page.goto('./#/planning');
  const main = page.locator('main');
  await expect(main).toContainText('Year so far');
  await expect(main).not.toContainText('exchange rate is missing');
  await page.goto('./#/markets');
  await expect(main).toContainText('The demo’s prices and dates are made up');
  await expect(main).toContainText('10 of 10 holdings with a price today');
  await expect(main.getByRole('heading', { name: 'Coming up for what you hold' })).toBeVisible();
  await expect(main.getByRole('heading', { name: 'Signals on what you follow' })).toBeVisible();
  await expect(main).not.toContainText(/No price|isn’t answering|Yahoo/);
  // A listing's own page says it too, beside its chart.
  await page.goto('./#/markets/AAPL');
  await expect(main.getByRole('heading', { name: 'Apple' })).toBeVisible();
  await expect(main).toContainText('The demo’s prices and dates are made up');
  await expect(main).toContainText('Sample data');
  await expect(main).not.toContainText(/No prices|isn’t answering|Yahoo/);
});

test('a change is kept until the page is reloaded', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('main')).toContainText(/€\d/);
  const notes = () => page.evaluate(() => fetch('/api/timeline/notes').then(answer => answer.text()));
  const saved = await post(page, 'timeline/notes/save', { date: '2026-01-15', text: 'A synthetic note' });
  expect(saved.status).toBe(200);
  expect(await notes()).toContain('A synthetic note');
  await page.reload();
  await expect(page.locator('main')).toContainText(/€\d/);
  expect(await notes()).not.toContain('A synthetic note');
});

test('what is typed is gone when the page is left', async ({ page }) => {
  await page.goto('./#/planning/growth');
  const amount = page.locator('main input[inputmode]').first();
  await expect(amount).toBeAttached();
  // A phone keeps the assumptions folded under the answer.
  if (!(await amount.isVisible())) await page.locator('main .plan-inputs > summary').first().click();
  // WebKit can lose a fill made while the page's own figures arrive; key presses are not lost.
  await expect(async () => {
    await amount.fill('123456');
    await amount.blur();
    expect(await page.evaluate(() => localStorage.getItem('olvos-planning'))).toContain('123456');
  }).toPass();
  await expect(page.locator('main')).toContainText('€');
  // A plain file of the same website, which sees what the browser itself kept.
  await page.goto('./favicon.svg');
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
});

test('what only reads the sample is not refused', async ({ page }) => {
  await page.goto('./#/overview');
  await expect(page.locator('main')).toContainText(/€\d/);
  expect((await post(page, 'sources/details', { connectionId: 'demo:none' })).status).not.toBe(403);
});

test('there is no way on to real data, only to installing Olvos', async ({ page }) => {
  await page.goto('./#/sources');
  const main = page.locator('main');
  await main
    .getByRole('button', { name: /SimpleFIN/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('input, textarea')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Start with my own data' }).click();
  await expect(dialog.getByRole('link', { name: 'Install Olvos' })).toHaveAttribute('href', '/#run');
  await expect(dialog.getByRole('button', { name: /Start fresh|Restore/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  for (const section of ['data', 'assistant', 'market', 'alerts', 'tokens', 'household', 'beneficiaries']) {
    await page.goto(`./#/settings/${section}`);
    await expect(main).toContainText('The live demo leaves this out');
    await expect(main.locator('input[type="password"], input[type="file"]')).toHaveCount(0);
  }
  for (const path of ['workspace/reset', 'erase', 'backups/restore', 'sources/connect', 'market-providers/key']) {
    expect((await post(page, path, {})).status, path).toBe(403);
  }
  await expect(main).toContainText('This is the live demo');
});

const LANDING = readFileSync(new URL('../../docs/.vitepress/theme/Landing.vue', import.meta.url), 'utf8');
const LINKS = [...LANDING.matchAll(/open: '([^']+)',\s+panel: '([^']+)',/g)];
test('every question on the front page opens the panel it promises', async ({ page }) => {
  expect(LINKS).toHaveLength(9);
  for (const [, open, panel] of LINKS) {
    await page.goto(`./?panel=${encodeURIComponent(panel)}#/${open}`);
    const heading = page.locator('main').getByRole('heading', { name: panel, exact: true });
    await expect(heading, panel).toBeFocused({ timeout: 15_000 });
    // In view, and clear of a phone's top bar.
    await expect.poll(async () => (await heading.boundingBox())!.y, panel).toBeGreaterThan(60);
    await expect(heading, panel).toBeInViewport();
  }
});

test('a sample whose rates are too old says so, also in a tab left open', async ({ page }) => {
  const main = page.locator('main');
  await page.goto('./#/overview');
  await expect(main).toContainText(/€\d/);
  await page.clock.setFixedTime(Date.now() + 9 * 86_400_000);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(main).toContainText('This sample is out of date');
  await expect(main).not.toContainText('€');
  await main.getByRole('button', { name: 'Reload' }).click();
  await expect(main).toContainText('This sample is out of date');
  await expect(main.getByRole('link', { name: 'Install Olvos' })).toHaveAttribute('href', '/#run');
  await page.clock.setFixedTime(new Date());
  await main.getByRole('button', { name: 'Reload' }).click();
  await expect(main).toContainText(/€\d/);
});

test('the banner leads to installing Olvos, and back to where the visitor came from', async ({ page }) => {
  const back = page.getByRole('link', { name: 'Back to website' });
  await page.goto('./');
  await expect(page.getByRole('link', { name: 'Install Olvos' })).toHaveAttribute('href', '/#run');
  await expect(back).toHaveAttribute('href', '/');
  await page.goto('./?panel=Risk#/investments');
  await expect(back).toHaveAttribute('href', '/#questions');
});

test('inside the front page, the way back is that page’s own', async ({ page }) => {
  await page.goto('./');
  await page.setContent(`<iframe src="${page.url()}" style="width: 100%; height: 700px"></iframe>`);
  const demo = page.frameLocator('iframe');
  await expect(demo.getByRole('link', { name: 'Install Olvos' })).toBeVisible();
  await expect(demo.getByRole('link', { name: 'Back to website' })).toHaveCount(0);
});

test('inside the front page, a sample that is out of date leads the whole page to installing Olvos', async ({
  page,
}) => {
  await page.goto('./');
  const address = page.url();
  await page.clock.setFixedTime(Date.now() + 9 * 86_400_000);
  await page.setContent(`<iframe src="${address}" style="width: 100%; height: 700px"></iframe>`);
  const demo = page.frameLocator('iframe');
  await expect(demo.locator('main')).toContainText('This sample is out of date');
  await demo.getByRole('link', { name: 'Install Olvos' }).click();
  // The website's front page isn't served here, so its address leads back to the demo.
  await expect(page).toHaveURL(/#run$/);
  await expect(page.locator('iframe')).toHaveCount(0);
});
