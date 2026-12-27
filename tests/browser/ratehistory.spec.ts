// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The converter draws what one currency was worth in the other over time, and says so when there is nothing to draw.
import { expect, test } from './clock';
import { chartStyle } from './controls';

test('converter: the rate over time for the two currencies chosen, by span, with a table of the days', async ({
  page,
}) => {
  const asked: { from: string; to: string; months: number }[] = [];
  await page.route('**/api/fx/series', async route => {
    const query = route.request().postDataJSON();
    asked.push(query);
    // Five years asked for: nothing kept that far back.
    const points =
      query.months === 60
        ? []
        : [
            { date: '2026-08-03', rate: 0.91 },
            { date: '2026-09-01', rate: 0.9 },
            { date: '2026-10-19', rate: 0.925 },
          ];
    await route.fulfill({ json: { points } });
  });
  await page.goto('/#/tools');
  const history = page.getByRole('region', { name: '1 USD in EUR' });
  await expect(history.getByRole('img', { name: '1 USD in EUR' })).toBeVisible();
  expect(asked[0]).toMatchObject({ from: 'USD', to: 'EUR', months: 12 });
  await chartStyle(history, 'Table');
  await expect(history.getByRole('row').last()).toContainText('0.9250');
  await history.getByRole('button', { name: '5Y' }).click();
  await expect(history).toContainText('No rates kept this far back: try a shorter range.');
  expect(asked.some(query => query.months === 60)).toBeTruthy();
  await history.getByRole('button', { name: '3M' }).click();
  await page.getByRole('button', { name: 'Swap the currencies' }).click();
  await expect(page.getByRole('region', { name: '1 EUR in USD' })).toBeVisible();
  await expect.poll(() => asked.at(-1)).toMatchObject({ from: 'EUR', to: 'USD', months: 3 });
});

test('converter: with no past rates at all, one line says so and no ranges are offered', async ({ page }) => {
  await page.route('**/api/fx/series', route => route.fulfill({ json: { points: [] } }));
  await page.goto('/#/tools');
  const history = page.getByRole('region', { name: '1 USD in EUR' });
  await expect(history).toContainText('No past rates for these two yet.');
  await expect(history.getByRole('button', { name: '5Y' })).toHaveCount(0);
  await expect(history.getByRole('group', { name: /span|range/i })).toHaveCount(0);
});

test('converter: a range with no rates while another has some keeps the ranges and says to try a longer one', async ({
  page,
}) => {
  await page.route('**/api/fx/series', async route => {
    const query = route.request().postDataJSON();
    const points =
      query.months === 60
        ? [
            { date: '2024-01-02', rate: 0.91 },
            { date: '2025-01-02', rate: 0.93 },
          ]
        : [];
    await route.fulfill({ json: { points } });
  });
  await page.goto('/#/tools');
  const history = page.getByRole('region', { name: '1 USD in EUR' });
  await expect(history).toContainText('No rates in this range: try a longer one.');
  await history.getByRole('button', { name: '5Y' }).click();
  await expect(history.getByRole('img', { name: '1 USD in EUR' })).toBeVisible();
});
