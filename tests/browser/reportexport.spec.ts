// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A report's export describes the dates and choices on screen: never the previous answer under new labels, whichever
// order the answers arrive in, and never after a failed read.
import type { Download, Page, Route } from '@playwright/test';

import { expect, test } from './clock';
import { choose } from './controls';
import { fitsWidth } from './setup';

type Asked = { show: string; by: string; over: string; from: string; to: string; currency: string };

// Each answer names its own request in its one row, so a row shows which question it answers.
const answer = (asked: Asked) => ({
  ...asked,
  columns: [],
  rows: [{ name: `Row ${asked.show} ${asked.from}`, total: 12.5, cells: {} }],
  more: 0,
  total: 12.5,
  columnTotals: {},
  pending: 0,
});

/** Answers report reads: the test holds a read (`hold`) or fails it (`fail`) by its show and start date. */
function serve(page: Page) {
  const held = new Map<string, () => void>();
  const plan = new Map<string, 'hold' | 'fail'>();
  void page.route('**/api/reports/run', async (route: Route) => {
    const asked = route.request().postDataJSON() as Asked;
    const key = `${asked.show} ${asked.from}`;
    const what = plan.get(key);
    plan.delete(key);
    if (what === 'fail') return route.fulfill({ status: 500, json: { error: 'Synthetic failure' } });
    if (what === 'hold') await new Promise<void>(resolve => held.set(key, resolve));
    return route.fulfill({ json: answer(asked) });
  });
  return {
    hold: (key: string) => plan.set(key, 'hold'),
    fail: (key: string) => plan.set(key, 'fail'),
    release: async (key: string) => {
      await expect.poll(() => held.has(key)).toBe(true);
      const landed = page.waitForResponse(
        response =>
          response.url().endsWith('/api/reports/run') &&
          (({ show, from }: Asked) => `${show} ${from}`)(response.request().postDataJSON() as Asked) === key,
      );
      held.get(key)!();
      held.delete(key);
      await (await landed).finished();
    },
  };
}

async function text(download: Download) {
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString();
}

const exportButton = (page: Page) => page.getByRole('button', { name: 'Export this report as CSV' });
const previous = (page: Page) =>
  page.getByRole('button', { name: 'Previous period', exact: true }).locator('visible=true').first();
async function exported(page: Page) {
  const download = page.waitForEvent('download');
  await exportButton(page).click();
  const file = await download;
  return { name: file.suggestedFilename(), csv: await text(file) };
}

for (const [label, width, height] of [
  ['phone', 390, 844],
  ['desktop', 1440, 900],
] as const) {
  test.describe(`report export on a ${label}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height });
    });

    test('new dates: Export waits for their answer, then names and heads the file with them', async ({ page }) => {
      const reads = serve(page);
      await page.goto('/#/cash-flow/reports');
      await expect(page.getByText('Row spending 2026-10-01')).toBeVisible();
      await expect(exportButton(page)).toBeEnabled();
      reads.hold('spending 2026-09-01');
      await previous(page).click();
      // Straight away: October's rows are gone and Export can't write them under September.
      await expect(exportButton(page)).toBeDisabled();
      await expect(page.getByText('Row spending 2026-10-01')).toHaveCount(0);
      await expect(page.getByRole('status').filter({ hasText: 'Loading report…' })).toBeVisible();
      let early = 0;
      page.on('download', () => early++);
      await exportButton(page).click({ force: true });
      expect(early).toBe(0);
      await reads.release('spending 2026-09-01');
      await expect(page.getByText('Row spending 2026-09-01')).toBeVisible();
      const file = await exported(page);
      expect(file.name).toBe('olvos-report-spending-by-category-total-2026-09-01-to-2026-09-30-EUR.csv');
      expect(file.csv.split('\n')[0]).toBe('Category,Total');
      expect(file.csv).toContain('Row spending 2026-09-01,12.50');
      expect(file.csv).not.toContain('2026-10-01');
      expect(await fitsWidth(page)).toBeTruthy();
    });

    test('a slow earlier answer arriving after a newer one changes nothing', async ({ page }) => {
      const reads = serve(page);
      await page.goto('/#/cash-flow/reports');
      await expect(page.getByText('Row spending 2026-10-01')).toBeVisible();
      reads.hold('income 2026-10-01');
      await choose(page, 'Show', 'Income');
      await expect(exportButton(page)).toBeDisabled();
      await choose(page, 'Show', 'Income minus spending');
      await expect(page.getByText('Row net 2026-10-01')).toBeVisible();
      await reads.release('income 2026-10-01');
      // The late answer has landed; once the page has drawn again it must not have replaced the newer one.
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      await expect(page.getByText('Row income 2026-10-01')).toHaveCount(0);
      await expect(page.getByText('Row net 2026-10-01')).toBeVisible();
      const file = await exported(page);
      expect(file.name).toBe('olvos-report-net-by-category-total-2026-10-01-to-2026-10-31-EUR.csv');
      expect(file.csv.split('\n')[0]).toBe('Category,Total');
      expect(file.csv).toContain('Row net 2026-10-01');
      expect(file.csv).not.toContain('Row income');
    });

    test('a failed read: Export stays off until a retry answers', async ({ page }) => {
      const reads = serve(page);
      await page.goto('/#/cash-flow/reports');
      await expect(page.getByText('Row spending 2026-10-01')).toBeVisible();
      reads.fail('spending 2026-09-01');
      await previous(page).click();
      await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t load this report.' })).toBeVisible();
      await expect(exportButton(page)).toBeDisabled();
      await expect(page.getByText(/^Row spending/)).toHaveCount(0);
      await page.getByRole('button', { name: 'Try again', exact: true }).click();
      await expect(page.getByText('Row spending 2026-09-01')).toBeVisible();
      await expect(exportButton(page)).toBeEnabled();
      expect((await exported(page)).name).toBe(
        'olvos-report-spending-by-category-total-2026-09-01-to-2026-09-30-EUR.csv',
      );
    });
  });
}

test('tax year: a failed read keeps the year and offers a retry, and Export waits', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let failNext = false;
  await page.route('**/api/reports/tax', async route => {
    const input = route.request().postDataJSON() as { year?: number; currency: string };
    if (failNext) {
      failNext = false;
      return route.fulfill({ status: 500, json: { error: 'Synthetic failure' } });
    }
    const year = input.year ?? 2026;
    const empty = { gains: '0', losses: '0', net: '0', income: '0', withheld: '0', fees: '0' };
    const figures = { ...empty, known: empty };
    return route.fulfill({
      json: {
        yearStart: '01-01',
        holdingDays: null,
        year,
        years: [2026, 2025],
        yearFrom: `${year}-01-01`,
        yearTo: `${year}-12-31`,
        currency: input.currency,
        total: figures,
        accounts: [],
        disposals: [],
        income: [],
        unknowns: [],
        entered: [],
      },
    });
  });
  await page.goto('/#/cash-flow/reports');
  await choose(page, 'Report view', 'Tax year');
  const region = page.getByRole('region', { name: 'Tax year report', exact: true });
  const exportTax = region.getByRole('button', { name: 'Export CSV', exact: true });
  await expect(exportTax).toBeEnabled();
  failNext = true;
  await choose(page, 'Tax year', '2025');
  await expect(region.getByRole('alert').filter({ hasText: 'Couldn’t load this report.' })).toBeVisible();
  await expect(region.getByRole('combobox', { name: 'Tax year', exact: true })).toHaveText(/2025/);
  await expect(exportTax).toBeDisabled();
  await region.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(region.getByText(/1 Jan 2025|Jan 1, 2025/)).toBeVisible();
  await expect(exportTax).toBeEnabled();
});
