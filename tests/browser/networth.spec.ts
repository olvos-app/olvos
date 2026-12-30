// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Net worth over time: days no account is known for leave a gap until estimated, and an estimate is always marked.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { choose } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

test('an account with only today in its history leaves a gap, said, until missing history is estimated', async ({
  page,
}) => {
  let cut = '';
  await page.route('**/api/insights', async route => {
    const real = await route.fetch();
    const body = await real.json();
    const [id, history] = Object.entries(body.accounts as Record<string, { series: { date: string }[] }>).find(
      ([, h]) => h.series.length > 2,
    )!;
    cut = id;
    history.series = history.series.slice(-1);
    await route.fulfill({ response: real, json: body });
  });
  await page.goto('/#/overview');
  const gap = page.getByRole('note').filter({ hasText: /no value recorded/ });
  await expect(gap).toBeVisible();
  expect(cut).not.toBe('');
  await gap.getByRole('button', { name: 'Estimate missing history' }).click();
  const chart = page.locator('.hero-chart');
  await expect(chart).toBeVisible();
  await expect(chart.getByText('Estimated', { exact: true })).toHaveCount(1);
  await expect(page.getByRole('note').filter({ hasText: /no value recorded/ })).toHaveCount(0);
});

// A day reads as an estimate as soon as any part of it is one: one small account's worked-out balances dash the line
// as a mostly estimated total does, so an estimate is never folded into a precise-looking figure.
for (const [label, mark] of [
  ['a small estimated account still marks the net worth line estimated', 'smallest'],
  ['a mostly estimated total draws the net worth line dashed', 'all'],
  ['a wholly recorded history is drawn whole, with nothing marked estimated', 'none'],
] as const) {
  test(label, async ({ page }) => {
    // "Mostly": without the hand-valued flat and gold, which are recorded and would outweigh everything estimated.
    const workspace = demoWorkspace();
    if (mark === 'all') {
      workspace.accounts = workspace.accounts.filter(a => !['Property', 'Metals', 'Debt'].includes(a.kind));
    }
    const kept = new Set(workspace.accounts.map(a => a.id));
    workspace.transactions = workspace.transactions.filter(row => kept.has(row.accountId));
    await loadWorkspace(page, workspace);
    await page.route('**/api/insights', async route => {
      const real = await route.fetch();
      const body = await real.json();
      const all = Object.values(
        body.accounts as Record<string, { series: { total: string; estimated?: boolean }[] }>,
      ).filter(h => h.series.length > 2);
      for (const history of all) for (const point of history.series) delete point.estimated;
      const size = (h: { series: { total: string }[] }) => Math.abs(Number(h.series.at(-1)!.total));
      const smallest = all.filter(h => size(h) > 0).sort((a, b) => size(a) - size(b))[0];
      const marked = { all, smallest: [smallest], none: [] }[mark];
      for (const history of marked) for (const point of history.series) point.estimated = true;
      for (const cash of Object.values((body.cash ?? {}) as Record<string, { series: { estimated?: boolean }[] }>)) {
        for (const point of cash.series) point.estimated = mark === 'all';
      }
      await route.fulfill({ response: real, json: body });
    });
    await page.goto('/#/overview');
    const chart = page.locator('.hero-chart');
    await expect(chart).toBeVisible();
    const line = chart.locator('path[stroke-dasharray]');
    await expect(chart.getByRole('slider')).toBeVisible();
    if (mark === 'none') {
      await expect(chart.getByText('Estimated', { exact: true })).toHaveCount(0);
      await expect(line).toHaveCount(0);
    } else {
      await expect(chart.getByText('Estimated', { exact: true })).toHaveCount(1);
      await expect(line).not.toHaveCount(0);
    }
  });
}

// Estimated early days and recorded later ones: the chart draws both, its legend names both, and a reading says which
// a day is, so an estimate is never read as recorded or the other way round.
for (const [width, scheme] of [
  [390, 'dark'],
  [1280, 'light'],
] as const) {
  test(`a history estimated early and recorded later reads each day as what it is, at ${width} px`, async ({
    page,
  }) => {
    let split = '';
    await page.route('**/api/insights', async route => {
      const real = await route.fetch();
      const body = await real.json();
      const histories = [
        ...Object.values(body.accounts as Record<string, { series: { date: string; estimated?: boolean }[] }>),
        ...Object.values((body.cash ?? {}) as Record<string, { series: { date: string; estimated?: boolean }[] }>),
      ];
      const dates = [...new Set(histories.flatMap(h => h.series.map(p => p.date)))].sort();
      split = dates[Math.floor(dates.length / 2)];
      for (const history of histories) {
        for (const point of history.series) {
          if (point.date < split) point.estimated = true;
          else delete point.estimated;
        }
      }
      await route.fulfill({ response: real, json: body });
    });
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/overview');
    const chart = page.locator('.hero-chart');
    await expect(chart.getByText('Estimated', { exact: true })).toHaveCount(1);
    await expect(chart.getByText('Recorded', { exact: true })).toHaveCount(1);
    // The longest range shows both halves, once it has arrived.
    const slider = chart.getByRole('slider');
    const shorter = await slider.getAttribute('max');
    await choose(page, 'Chart range', 'All');
    await expect(slider).not.toHaveAttribute('max', shorter!);
    const tip = chart.locator('.plot-tooltip');
    await slider.focus();
    // The first day is an estimate: read as one, with no recorded value said to be unknown beside it.
    await page.keyboard.press('Home');
    await expect(slider).toHaveAttribute('aria-valuetext', /Estimated: €[\d,.]+$/);
    await expect(slider).not.toHaveAttribute('aria-valuetext', /Recorded/);
    await expect(tip).toContainText('Estimated');
    await expect(tip).not.toContainText('Recorded');
    // The last day is recorded: read as recorded, with no estimate said to be unknown beside it.
    await page.keyboard.press('End');
    await expect(slider).toHaveAttribute('aria-valuetext', /Recorded: €[\d,.]+$/);
    await expect(slider).not.toHaveAttribute('aria-valuetext', /Estimated/);
    await expect(tip).not.toContainText('Estimated');
    expect(await fitsWidth(page)).toBeTruthy();
  });
}

test('a day read on the chart stays that day when a longer range arrives', async ({ page }) => {
  let hold = false;
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  await page.route('**/api/insights', async route => {
    if (hold) await held;
    await route.fallback();
  });
  await page.goto('/#/overview');
  const slider = page.locator('.hero-chart').getByRole('slider');
  await expect(slider).toBeVisible();
  const shorter = await slider.getAttribute('max');
  hold = true;
  await choose(page, 'Chart range', 'All');
  await slider.focus();
  await page.keyboard.press('Home');
  const read = (await slider.getAttribute('aria-valuetext'))!;
  release();
  await expect(slider).not.toHaveAttribute('max', shorter!);
  await expect(slider).toHaveAttribute('aria-valuetext', read);
  await expect(slider).not.toHaveValue('0');
});
