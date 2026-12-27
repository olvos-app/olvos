// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The installed app opens without a connection: the service worker keeps the app's own files (never data), the page
// says it's offline instead of the browser's error, and the figures come back when the connection does.
import { expect, test } from './clock';

test.use({ serviceWorkers: 'allow' });

test('without a connection the app still opens and says so; back online it reads again', async ({ page, context }) => {
  await page.goto('/#/overview');
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
  expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBeTruthy();
  const kept = await page.evaluate(async () => {
    const names = await caches.keys();
    const urls = await Promise.all(
      names.map(async name => (await (await caches.open(name)).keys()).map(r => new URL(r.url).pathname)),
    );
    return urls.flat();
  });
  expect(kept.length).toBeGreaterThan(0);
  expect(kept.filter(path => path.startsWith('/api/'))).toEqual([]);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText(/You’re offline/)).toBeVisible();
  await expect(page.getByText(/Failed to fetch|Load failed|NetworkError/)).toHaveCount(0);

  await context.setOffline(false);
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible({ timeout: 10_000 });

  await context.setOffline(true);
  await expect(page.getByRole('status').filter({ hasText: /You’re offline: figures are as they were/ })).toBeVisible();
  await expect(page.locator('.hero-value')).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText(/You’re offline: figures are as they were/)).toHaveCount(0);
});

test('a file opened in a tab never takes the place of the app’s page offline', async ({ page, context }) => {
  await page.goto('/#/overview');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await page.goto('/icon-192.png');
  await page.goto('/#/overview');
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText(/You’re offline/)).toBeVisible();
  await context.setOffline(false);
});

// Losing the connection while using the app: every page says so in words, never the browser's own error or a broken
// page (a page whose code hadn't arrived yet waits for the connection), and once back online each reads again.
test('going offline on each page says so, never the browser’s error, and reads again once back', async ({
  page,
  context,
}) => {
  const pages = [
    ['cash-flow', 'Cash flow'],
    ['investments', 'Investments'],
    ['planning', 'Planning'],
    ['markets', 'Markets'],
  ] as const;
  await page.goto('/#/overview');
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
  for (const [path, title] of pages) {
    await context.setOffline(true);
    // Moving within the app, as the menu does: the page itself is already loaded.
    await page.evaluate(to => (location.hash = to), `#/${path}`);
    await expect(page.getByText(/You’re offline/).first(), path).toBeVisible();
    await expect(
      page.getByText(/This site can’t be reached|Failed to fetch|Load failed|NetworkError/),
      path,
    ).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'This page couldn’t be shown' }), path).toHaveCount(0);
    await context.setOffline(false);
    await expect(page.getByRole('heading', { name: title, exact: true, level: 1 }), path).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByText(/You’re offline/), path).toHaveCount(0, { timeout: 10_000 });
  }
});
