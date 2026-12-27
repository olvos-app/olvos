// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reports → Tax year: income, sales and what is missing, for the year chosen.
import { readFileSync } from 'node:fs';

import { taxCsv } from '../../server/storage/export.mjs';
import { taxReport } from '../../shared/investments/tax.mjs';
import { expect, test } from './clock';
import { amounts, choose } from './controls';
import { fitsWidth } from './setup';

test('tax years, unknowns and CSV remain usable with hidden amounts on a dark phone', async ({ page }) => {
  const report = (year = 2026, currency = 'EUR') =>
    taxReport(
      [
        {
          account: { id: 'tax-broker', name: 'Synthetic broker', currency, costBasisMethod: 'fifo' },
          coverage: { activityFrom: '2024-01-01', activityTo: '2026-10-20' },
          activities: [
            { kind: 'TradeOpen', symbol: 'ABC', date: '2025-01-01', quantity: '2', price: '10', currency },
            { kind: 'TradeClose', symbol: 'ABC', date: '2026-05-01', quantity: '1', price: '30', currency },
            { kind: 'Dividend', symbol: 'ABC', date: '2026-06-01', amount: null, currency },
          ],
        },
        // Kept by hand: its entered sale counts, and it is named beside the totals.
        {
          account: {
            id: 'tax-own',
            name: 'Own list',
            currency,
            costBasisMethod: 'fifo',
            source: { providerId: 'manual' },
          },
          coverage: null,
          activities: [
            { kind: 'TradeOpen', symbol: 'XYZ', date: '2026-02-01', quantity: '1', price: '5', currency },
            { kind: 'TradeClose', symbol: 'XYZ', date: '2026-03-01', quantity: '1', price: '7', currency },
          ],
        },
      ],
      { year, currency, now: '2026-10-20' },
    );
  await page.route('**/api/reports/tax', route => {
    const input = route.request().postDataJSON();
    return route.fulfill({ json: report(input.year, input.currency) });
  });
  await page.route('**/api/export/tax', route => {
    const input = route.request().postDataJSON();
    return route.fulfill({ json: { csv: taxCsv(report(input.year, input.currency)) } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto('/#/cash-flow/reports');
  await choose(page, 'Report view', 'Tax year');
  const region = page.getByRole('region', { name: 'Tax year report', exact: true });
  await expect(region.getByText('Figures to help you fill in a return, not tax advice.')).toBeVisible();
  // On a phone each sale is a row that opens to the rest of its columns.
  const sales = region.getByRole('list', { name: 'Tax disposals' });
  await expect(sales.getByText('ABC').first()).toBeVisible();
  // The leading amount says it is the gain, before it is opened.
  await expect(sales.locator('.phone-row-value').first()).toHaveText(/^Gain \/ loss\D*\d/);
  await sales.locator('summary').first().click();
  for (const name of ['Acquired / method', 'Quantity', 'Basis', 'Proceeds', 'Period']) {
    await expect(sales.getByText(name, { exact: true }).first()).toBeVisible();
  }
  await expect(
    region.getByText(/Includes Own list, kept by hand: those figures come from what you entered/),
  ).toBeVisible();
  await expect(region.getByRole('table', { name: 'Tax figures by account' })).toContainText('from what you entered');
  await region.getByText(/unknown or incomplete items?\b/).click();
  await expect(region.getByText(/saved amount or currency is unknown/)).toBeVisible();
  await region.getByRole('combobox', { name: 'Tax year', exact: true }).click();
  await page.getByRole('option', { name: '2025', exact: true }).click();
  await expect(region.getByText('No known disposals')).toBeVisible();
  await region.getByRole('combobox', { name: 'Tax year', exact: true }).click();
  await page.getByRole('option', { name: '2026', exact: true }).click();
  await amounts(page, 'Hide');
  // Every amount is masked, the ones folded away too.
  await expect(sales.locator('.phone-row-value strong').first()).toHaveText(/^\D*•+$/);
  await expect(sales.locator('dl').first()).not.toContainText(/[€$£]\s?\d/);
  const downloaded = page.waitForEvent('download');
  await region.getByRole('button', { name: 'Export CSV', exact: true }).click();
  expect((await downloaded).suggestedFilename()).toBe('olvos-tax-2026-01-01-to-2026-12-31.csv');
  expect(readFileSync(await (await downloaded).path(), 'utf8')).toMatch(/^entered,Own list,.*Kept by hand/m);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('an incomplete figure’s warning stays inside its tile on narrow screens, and its tables scroll from the keyboard', async ({
  page,
}) => {
  for (const width of [390, 288]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/#/cash-flow/reports');
    await choose(page, 'Report view', 'Tax year');
    const warnings = page.locator('.tax-summary .chip.warn');
    await expect(warnings.first()).toBeVisible();
    const spill = await page.locator('.tax-summary').evaluate(summary =>
      [...summary.querySelectorAll('.chip.warn')].some(chip => {
        const tile = chip.closest('.stat, .tax-summary > *')!.getBoundingClientRect();
        const box = chip.getBoundingClientRect();
        return box.left < tile.left - 0.5 || box.right > tile.right + 0.5;
      }),
    );
    expect(spill, `a warning past its tile at ${width}px`).toBe(false);
    expect(await fitsWidth(page)).toBe(true);
  }
  const regions = page.locator('.table-wrap[role="region"]');
  await expect(regions).not.toHaveCount(0);
  for (const region of await regions.all()) {
    await expect(region).toHaveAttribute('tabindex', '0');
    await expect(region).toHaveAttribute('aria-label', /.+/);
  }
});

test('Tax year keeps each sale’s day on one line on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/#/cash-flow/reports');
  await choose(page, 'Report view', 'Tax year');
  const day = page.locator('.phone-rows .tax-date').first();
  await expect(day).toBeVisible();
  // The text's own lines, not the cell's height, which follows the row's tallest cell.
  const lines = await day.evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return new Set([...range.getClientRects()].map(r => Math.round(r.top))).size;
  });
  expect(lines).toBe(1);
});
