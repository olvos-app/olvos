// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Charts and data confidence use isolated synthetic accounts; failures must not masquerade as empty history.
import { expect, test } from './clock';
import {
  amounts,
  chartStyle,
  chartStyles,
  chartTools,
  choose,
  chooseView,
  closeChartTools,
  overviewView,
} from './controls';
import { fitsWidth } from './setup';

test.use({ hasTouch: true });

for (const colorScheme of ['light', 'dark'] as const) {
  test(`history can be read and pinned with keyboard or touch in ${colorScheme}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.goto('/#/overview');
    const chart = page.getByRole('group', { name: 'Net worth over the chosen range', exact: true });
    const slider = chart.getByRole('slider');
    await expect(chart.locator('.plot-tooltip')).toHaveCount(0);
    await expect(chart.locator('.plot-values span')).toHaveCount(3);
    await slider.focus();
    await slider.press('Home');
    await expect(slider).toHaveValue('0');
    const first = await slider.getAttribute('aria-valuetext');
    await slider.press('End');
    await expect(slider).not.toHaveAttribute('aria-valuetext', first!);
    await expect(chart.locator('.plot-tooltip')).toBeVisible();
    for (const reading of await chart.locator('.plot-tooltip .plot-reading:has(.plot-reading-label)').all()) {
      const label = await reading.locator('.plot-reading-label').boundingBox();
      const value = await reading.locator('b').boundingBox();
      expect(label).not.toBeNull();
      expect(value).not.toBeNull();
      expect(label!.x + label!.width).toBeLessThanOrEqual(value!.x + 1);
    }
    await slider.press('Escape');
    await slider.blur();
    await expect(chart.locator('.plot-tooltip')).toHaveCount(0);
    await chart.locator('.plot-body').tap({ position: { x: 20, y: 50 } });
    await expect(chart.locator('.plot-tooltip')).toBeVisible();
    await page
      .getByRole('button', { name: /^Values dated/ })
      .first()
      .click();
    // The date line opens the same sheet as the figure: one list of accounts, not two.
    const status = page.getByRole('dialog', { name: 'What makes up your net worth' });
    await expect(status).toContainText('Typed by hand');
    await expect(status).toContainText('latest saved value');
    await expect(status).not.toContainText('live price feed');
    expect(await fitsWidth(page)).toBeTruthy();
    await status.locator('.dialog-close').click();
    await expect(status).toHaveCount(0);
    await amounts(page, 'Hide');
    await expect(chart.locator('.plot-values')).not.toContainText(/\d/);
    await expect(chart.locator('.plot-reading b')).not.toContainText(/\d/);
  });
}

test('failed history has a retry, with no stale results presented as the new period', async ({ page }) => {
  await page.route('**/api/insights', route =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Temporarily unavailable' }),
    }),
  );
  await page.goto('/#/investments');
  await expect(page.getByRole('alert')).toContainText('Could not load portfolio history');
  await page.unroute('**/api/insights');
  await page.getByRole('button', { name: 'Retry history', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('cell', { name: /AAPL/ })).toBeVisible();
});

test('overview change uses chart endpoints even when the latest saved total differs', async ({ page }) => {
  await page.route('**/api/insights', async route => {
    const response = await route.fetch();
    const data = await response.json();
    for (const account of Object.values(data.accounts) as {
      series: { date: string; total: string; invested: string }[];
    }[]) {
      account.series = [
        { date: '2026-10-01', total: '100.00', invested: '100.00' },
        { date: '2026-10-15', total: '120.00', invested: '100.00' },
      ];
    }
    await route.fulfill({ json: data });
  });
  await page.goto('/#/overview');
  const meta = page.locator('.hero-meta');
  await expect(meta.locator('.delta')).toHaveClass(/up/);
  await expect(page.locator('.hero-value')).not.toHaveText('€200.00');
  // The badge's history range is in the Net worth info tip: the chart's endpoints, not the period.
  await page.getByRole('button', { name: 'What is Net worth?' }).click();
  const tip = page.locator('.info-pop');
  await expect(tip).toContainText('Oct 1 – Oct 15');
  await expect(tip).not.toContainText('31');
});

test('a pinned reading stays after the pointer leaves, and Escape clears it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/overview');
  const chart = page.getByRole('group', { name: 'Net worth over the chosen range', exact: true });
  const slider = chart.getByRole('slider');
  // Before a reading: the scale and the keys; with one, its reading too. Every id names one element.
  const ids = async () => ((await slider.getAttribute('aria-describedby')) ?? '').split(' ').filter(Boolean);
  expect(await ids()).toHaveLength(2);
  await expect(slider).toHaveAccessibleDescription(/^Scale from .+ to .+\. Focus the chart/);
  await chart.locator('.plot-body').click({ position: { x: 40, y: 40 } });
  await page.mouse.move(0, 0);
  await expect(chart.locator('.plot-tooltip')).toBeVisible();
  expect(await ids()).toHaveLength(3);
  for (const id of await ids()) expect(await page.locator(`[id="${id}"]`).count()).toBe(1);
  await page.keyboard.press('Escape');
  await expect(chart.locator('.plot-tooltip')).toHaveCount(0);
  expect(await ids()).toHaveLength(2);
});

for (const theme of ['light', 'dark'] as const) {
  test(`chart representations preserve readings, privacy and saved choices in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: theme === 'dark' ? 390 : 1280, height: 900 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.goto('/#/overview');
    const chart = page.getByRole('group', { name: 'Net worth over the chosen range', exact: true });
    const controls = chart.getByRole('group', { name: /chart type/ });
    expect(await chartStyles(controls)).not.toContain('Candles');
    for (const mode of ['Line', 'Steps', 'Bars', 'Area']) {
      await chartStyle(controls, mode);
      await expect(controls.locator('.chart-view')).toHaveAccessibleName(`View: ${mode}`);
      if (mode === 'Bars') expect(await chart.locator('.plot-column').count()).toBeGreaterThan(1);
      await chart.getByRole('slider').focus();
      await chart.getByRole('slider').press('Home');
      await expect(chart.locator('.plot-tooltip')).toBeVisible();
      await chart.getByRole('slider').press('Escape');
    }
    await chartStyle(controls, 'Table');
    await expect(chart.getByRole('table')).toBeVisible();
    await page.reload();
    await expect(chart.getByRole('table')).toBeVisible();
    await amounts(page, 'Hide');
    await expect(chart.locator('tbody td').first()).not.toContainText(/\d/);
    await chartStyle(controls, 'Bars');
    await expect(chart.locator('.plot-values')).not.toContainText(/\d/);
    expect(await fitsWidth(page)).toBeTruthy();
  });
}

test('monthly and allocation charts offer alternatives without changing the values', async ({ page }) => {
  await page.goto('/#/settings/components');
  const monthly = page.getByRole('group', { name: 'Monthly values: chart type', exact: true });
  await chartStyle(monthly, 'Table');
  const table = page.getByRole('table', { name: 'Monthly values', exact: true });
  await expect(table.getByRole('row')).toHaveCount(4);
  await expect(table).toContainText('1,000');
  await table.getByRole('button', { name: 'January', exact: true }).click();
  await chartStyle(monthly, 'Line');
  await expect(page.getByRole('group', { name: 'Monthly values', exact: true }).getByRole('slider')).toHaveAttribute(
    'aria-valuetext',
    /January/,
  );
  await chartStyle(monthly, 'Columns');
  await expect(page.getByRole('group', { name: 'Monthly values', exact: true }).getByRole('button')).toHaveCount(3);
  await page.goto('/#/overview');
  await overviewView(page, 'Investing');
  const allocation = page.locator('.allocation-chart').first();
  await chartStyle(allocation, 'Bars');
  expect(await allocation.locator('.allocation-bar').count()).toBeGreaterThan(0);
  await expect(allocation.locator('.allocation-total')).toBeVisible();
  await chartStyle(allocation, 'Treemap');
  const tiles = allocation.locator('.treemap-cell');
  expect(await tiles.count()).toBeGreaterThan(1);
  // Every part is on the map and in words, whether or not its tile has room for its figures.
  expect(await tiles.count()).toBe(await allocation.locator('.treemap-wrap > .sr-only > li').count());
  await expect(allocation.locator('.treemap-name').first()).toBeVisible();
  await page.reload();
  await expect(page.locator('.allocation-chart').first().locator('.treemap-cell').first()).toBeVisible();
  // Investments' portfolios carry an open return, so their treemap can be tinted by it.
  await page.goto('/#/investments');
  // The portfolio ring is in the Holdings view; Everything shows the Portfolios table instead.
  await chooseView(page, 'Holdings');
  const classes = page.locator('.allocation-chart', {
    has: page.getByRole('group', { name: 'Portfolio allocation: chart type' }),
  });
  await chartStyle(classes, 'Treemap');
  await classes.getByRole('button', { name: 'By return', exact: true }).click();
  await expect(classes.getByRole('button', { name: 'By return', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(classes.locator('.treemap-caption')).toContainText('Open return');
  expect(await classes.locator('.treemap-cell').count()).toBe(
    await classes.locator('.treemap-wrap > .sr-only > li').count(),
  );
  await page.reload();
  await expect(
    page
      .locator('.allocation-chart', { has: page.getByRole('group', { name: 'Portfolio allocation: chart type' }) })
      .getByRole('button', { name: 'By return', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
});

test('Markets candles use reported OHLC, read out the latest bar, and remember the chart type', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/markets/EXON.DE');
  const chart = page.locator('.price-chart').first();
  const plot = chart.locator('.price-chart-plot');
  // On a phone the chart type is one of the Chart tools.
  const pick = async (name: string) => {
    await chartTools(chart);
    await choose(page, 'Chart type', name);
    await closeChartTools(chart);
  };
  await expect(plot).toHaveAttribute('data-ready', 'true');
  // A listing with open, high and low offers candles, one bar a day.
  await expect(plot).toHaveAttribute('data-look', 'area');
  const read = chart.locator('.price-chart-read');
  await expect(read).not.toContainText('High');
  await pick('Candles');
  await expect(plot).toHaveAttribute('data-look', 'candles');
  await expect(plot).toHaveAttribute('data-bars', '30');
  for (const word of ['Open', 'High', 'Low', 'Close']) await expect(read).toContainText(word);
  const latest = await read.textContent();
  // Off the plot, where closing the tools left it: Safari can report a resting pointer late, as a bar being read.
  await page.mouse.move(2, 2);
  await plot.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(read).not.toHaveText(latest!);
  await expect(read).toHaveAttribute('aria-live', 'polite');
  await page.keyboard.press('Home');
  const first = await read.textContent();
  await page.keyboard.press('ArrowLeft');
  await expect(read).toHaveText(first!);
  await page.keyboard.press('Escape');
  await expect(read).toHaveText(latest!);
  const box = (await plot.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.4);
  await page.mouse.move(box.x + box.width * 0.32, box.y + box.height * 0.4);
  await page.mouse.click(box.x + box.width * 0.32, box.y + box.height * 0.4);
  await page.mouse.move(2, 2);
  await expect(read).not.toHaveText(latest!);
  await plot.focus();
  await page.keyboard.press('Escape');
  await expect(read).toHaveText(latest!);
  await expect(plot.locator('canvas').first()).toBeVisible();
  await pick('Bars');
  await expect(plot).toHaveAttribute('data-look', 'bars');
  await page.reload();
  await expect(plot).toHaveAttribute('data-look', 'bars');
  await pick('Candles');
  expect(await fitsWidth(page)).toBeTruthy();
});
