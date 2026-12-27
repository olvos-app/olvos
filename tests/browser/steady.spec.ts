// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A page holds its shape while it loads: what is on its way has its room kept, so nothing under it jumps when it
// arrives.
import { expect, type Page, test } from './clock';
import { chooseView, overviewView } from './controls';
import { atRest, loadWorkspace } from './setup';

/** Every read answers late, so the page can be looked at while it is still waiting. */
async function slowReads(page: Page, ms: number) {
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (!/\/api\/(auth|preferences|settings|fx|workspace)/.test(path)) await new Promise(done => setTimeout(done, ms));
    await route.fallback();
  });
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
});

test('the net worth chart has its room before it arrives', async ({ page }) => {
  await slowReads(page, 700);
  await page.goto('/#/overview');
  const graph = page.locator('.hero-graph');
  const meta = page.locator('.hero-meta');
  await expect(graph.locator('.hero-chart-loading')).toBeVisible();
  await expect(meta).not.toContainText('two days of history');
  await expect(meta).not.toContainText('missing exchange rates');
  const waiting = { graph: (await graph.boundingBox())!, meta: (await meta.boundingBox())! };
  await expect(graph.locator('.time-chart')).toBeVisible();
  const drawn = { graph: (await graph.boundingBox())!, meta: (await meta.boundingBox())! };
  expect(
    Math.abs(drawn.graph.height - waiting.graph.height),
    `chart waiting ${waiting.graph.height}, drawn ${drawn.graph.height}`,
  ).toBeLessThanOrEqual(6);
  expect(
    Math.abs(drawn.meta.height - waiting.meta.height),
    `change line waiting ${waiting.meta.height}, drawn ${drawn.meta.height}`,
  ).toBeLessThanOrEqual(2);
  expect(Math.abs(drawn.graph.y - waiting.graph.y), 'the chart stays where it was').toBeLessThanOrEqual(2);
});

test('on a later visit, Cash flow’s sections stay where they were while their cards load', async ({ page }) => {
  const tops = () =>
    page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll<HTMLElement>('.stack > .scroll-target[id]')].map(el => [
          el.id,
          Math.round(el.getBoundingClientRect().top + window.scrollY),
        ]),
      ),
    );
  await page.goto('/#/cash-flow');
  // Every section, not only the opening view's few.
  await chooseView(page, 'Everything');
  await page.waitForLoadState('networkidle');
  const settled = await atRest(page, tops);
  expect(Object.keys(settled).length).toBeGreaterThan(3);
  const last = Object.keys(settled).at(-1)!;
  expect(settled[last]).toBeGreaterThan(600);

  await slowReads(page, 900);
  await page.reload();
  await expect(page.locator('.cash-summary-loading')).toBeVisible();
  const waiting = await tops();
  // Before the cards have anything to show, each section is already about where it will be. (A card whose own
  // loading state is a little taller than what it ends up as accounts for the slack.)
  for (const id of Object.keys(settled)) {
    expect(
      Math.abs((waiting[id] ?? -9999) - settled[id]),
      `${id}: waiting ${waiting[id]}, settled ${settled[id]}`,
    ).toBeLessThanOrEqual(24);
  }
  await expect(page.locator('.cash-summary')).toBeVisible();
  await page.waitForLoadState('networkidle');
  const after = await atRest(page, tops);
  for (const id of Object.keys(settled)) {
    expect(Math.abs(after[id] - settled[id]), `${id} after loading`).toBeLessThanOrEqual(12);
  }
});

test('on a first visit, Cash flow’s pace and by-month cards hold their room while their figures load', async ({
  page,
}) => {
  // The view with both cards, then a fresh load of it.
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Everything');
  await page.route('**/api/cashflow/months', async route => {
    await new Promise(done => setTimeout(done, 1500));
    await route.fallback();
  });
  await page.goto('about:blank');
  await page.goto('/#/cash-flow');
  const pace = page.locator('#cash-flow-pace');
  const months = page.locator('#cash-flow-months');
  // The cards' own frames are there first, with their titles and month names, and say they are loading.
  await expect(pace.getByRole('heading', { name: / estimate$/ })).toBeVisible();
  await expect(pace.getByRole('status')).toBeVisible();
  await expect(months.getByRole('status')).toBeVisible();
  const waiting = { pace: (await pace.boundingBox())!.height, months: (await months.boundingBox())!.height };
  await expect(months.getByRole('status')).toHaveCount(0);
  await expect(pace.getByRole('img')).toBeVisible();
  const drawn = { pace: (await pace.boundingBox())!.height, months: (await months.boundingBox())!.height };
  expect(Math.abs(drawn.pace - waiting.pace), `pace waiting ${waiting.pace}, drawn ${drawn.pace}`).toBeLessThanOrEqual(
    40,
  );
  expect(
    Math.abs(drawn.months - waiting.months),
    `by month waiting ${waiting.months}, drawn ${drawn.months}`,
  ).toBeLessThanOrEqual(16);
});

test('Overview’s Everything view barely moves while its figures load, on a wide screen', async ({
  page,
  browserName,
  isMobile,
}) => {
  test.skip(
    browserName !== 'chromium' || isMobile,
    'layout shift entries are Chromium only; a wide screen is a desktop’s',
  );
  await loadWorkspace(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/overview');
  await overviewView(page, 'Everything');
  await page.addInitScript(() => {
    const w = window as unknown as { shift: number };
    w.shift = 0;
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) w.shift += (entry as unknown as { value: number }).value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await page.reload();
  await expect(page.locator('.hero-since')).toContainText('since');
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => (window as unknown as { shift: number }).shift)).toBeLessThan(0.01);
});
