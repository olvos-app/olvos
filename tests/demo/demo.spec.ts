// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The live demo shows the sample data on every page, asks nobody but its own website, and forgets on a reload.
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
    await expect(main).not.toContainText(/could not|couldn’t/i);
  }
  expect(errors).toEqual([]);
  expect(outside).toEqual([]);
});

test('past exchange rates come with the demo, and Markets says why it has no prices', async ({ page }) => {
  await page.goto('./#/planning');
  const main = page.locator('main');
  await expect(main).toContainText('Year so far');
  await expect(main).not.toContainText('exchange rate is missing');
  await page.goto('./#/markets');
  await expect(main).toContainText('The live demo doesn’t fetch prices');
  await expect(main).not.toContainText('isn’t answering');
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

test('the banner leads to getting Olvos', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('link', { name: 'Get Olvos' })).toHaveAttribute('href', '/#run');
});
