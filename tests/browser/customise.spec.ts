// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Customise: adding, moving and hiding cards and sections, and leaving it with what was changed.
import { expect, test } from './clock';

test('customise: drag a section to a new place, and it stays there', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Touch reorders with the arrows; native drag is for a mouse');
  await page.goto('/#/cash-flow');
  await page.getByRole('button', { name: 'Customise', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Customise this page', exact: true });
  const rows = dialog.getByRole('list', { name: 'Sections' }).getByRole('listitem');
  const names = async () => (await rows.allTextContents()).map(t => t.trim());
  const before = await names();
  // Drop the third section on the first: both are on screen at once, so the drag needn't scroll.
  const moved = [before[2], before[0], before[1], ...before.slice(3)];
  await rows.nth(2).dragTo(rows.first());
  await expect.poll(names).toEqual(moved);
  await page.keyboard.press('Escape');
  await page.reload();
  await page.getByRole('button', { name: 'Customise', exact: true }).click();
  await expect.poll(names).toEqual(moved);
});

for (const shorter of ['left', 'right'] as const) {
  test(`overview: a widget added in Customise goes under the shorter column, the ${shorter} one`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const tall = shorter === 'left' ? 6 : 0;
    await page.addInitScript(
      layout => localStorage.setItem('olvos-overview-layout-v4', JSON.stringify(layout)),
      [
        { i: 'accounts', x: tall, y: 0, w: 6, h: 10 },
        { i: 'holdings', x: tall, y: 10, w: 6, h: 10 },
        { i: 'keys', x: 6 - tall, y: 0, w: 6, h: 10 },
      ],
    );
    await page.goto('/#/overview');
    await page.getByRole('button', { name: 'Customise', exact: true }).click();
    await page
      .getByRole('toolbar', { name: 'Customise overview' })
      .getByRole('button', { name: 'Net worth milestones', exact: true })
      .click();
    const at = (id: string) => page.locator(`[data-widget="${id}"]`).boundingBox();
    await expect(page.locator('[data-widget="milestones"]')).toBeVisible();
    await expect.poll(async () => (await at('milestones'))!.x).toBeCloseTo((await at('keys'))!.x, 0);
    expect((await at('milestones'))!.y).toBeGreaterThan((await at('keys'))!.y);
  });
}

test('the Customise dialog’s view picker and Saved views sit on one line, the same height, apart', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/cash-flow');
  await page.evaluate(() => localStorage.setItem('olvos-detail', 'advanced'));
  await page.reload();
  await page.getByRole('button', { name: 'Customise', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Customise this page', exact: true });
  const picker = (await dialog.getByRole('combobox', { name: 'Page view', exact: true }).boundingBox())!;
  const saved = (await dialog.getByRole('button', { name: /^Saved views/ }).boundingBox())!;
  expect(Math.abs(picker.height - saved.height)).toBeLessThan(2);
  expect(Math.abs(picker.y - saved.y)).toBeLessThan(2);
  expect(saved.x - (picker.x + picker.width)).toBeGreaterThanOrEqual(8);
});

test('a dropdown’s arrow is centred on its text', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/cash-flow');
  const trigger = page.locator('.select-trigger').first();
  await expect(trigger).toBeVisible();
  const [text, arrow] = await trigger.evaluate(node =>
    [
      node.querySelector('span')!.getBoundingClientRect(),
      node.querySelector('.select-chevron svg')!.getBoundingClientRect(),
    ].map(r => r.top + r.height / 2),
  );
  expect(Math.abs(text! - arrow!)).toBeLessThan(1);
});

test('Back during Customise ends it on Overview and keeps what was changed, as Done does', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/cash-flow');
  await page.goto('/#/overview');
  await page.getByRole('button', { name: /Customise/ }).click();
  const bar = page.getByRole('toolbar', { name: 'Customise overview' });
  await expect(bar).toBeVisible();
  const first = page.locator('.widget').first();
  const removed = await first.getAttribute('data-widget');
  await first.getByRole('button', { name: /^Remove / }).click();
  await expect(page.locator(`.widget[data-widget="${removed}"]`)).toHaveCount(0);
  await page.goBack();
  await expect(bar).toHaveCount(0);
  await expect(page).toHaveURL(/#\/overview/);
  await expect(page.locator(`.widget[data-widget="${removed}"]`)).toHaveCount(0);
  // The step is gone with it: the next Back leaves Overview.
  await page.goBack();
  await expect(page).toHaveURL(/#\/cash-flow/);
});

test('Customise on a phone: its bar stays clear of the cards, cards move up and down, an added one comes into view', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  await page.getByRole('button', { name: /Customise/ }).click();
  const bar = page.getByRole('toolbar', { name: 'Customise overview' });
  await expect(bar).toBeVisible();
  // Along the bottom, above the tab bar: the first card's Remove is never under it.
  const first = page.locator('.widget').first();
  const remove = first.getByRole('button', { name: /^Remove / });
  await remove.scrollIntoViewIfNeeded();
  const [barBox, removeBox] = [(await bar.boundingBox())!, (await remove.boundingBox())!];
  expect(removeBox.y + removeBox.height).toBeLessThan(barBox.y);
  expect(barBox.y + barBox.height).toBeLessThanOrEqual(844 - 60);
  // No grip where nothing drags; the first card moves down a place.
  await expect(first.locator('.lucide-grip-vertical')).toHaveCount(0);
  const firstId = await first.getAttribute('data-widget');
  await expect(first.getByRole('button', { name: /^Move .* up$/ })).toBeDisabled();
  await first.getByRole('button', { name: /^Move .* down$/ }).click();
  await expect(page.locator('.widget').nth(1)).toHaveAttribute('data-widget', firstId!);
  // A card added from the bar is brought into view.
  const add = bar.locator('.dash-edit-add button').first();
  const added = (await add.textContent())!.trim();
  await add.click();
  await expect(page.locator('.widget').last().locator('.widget-chrome')).toContainText(added);
  await expect(page.locator('.widget').last()).toBeInViewport();
});

test('Planning’s Customise names each tool as its chooser does', async ({ page }) => {
  await page.goto('/#/planning');
  await page.getByRole('button', { name: 'Customise', exact: true }).click();
  const customize = page.getByRole('dialog', { name: 'Customise this page', exact: true });
  await expect(customize).toBeVisible();
  for (const name of ['Month', 'Goal', 'Debt']) await expect(customize).toContainText(name);
  for (const name of ['Investment plan', 'Goals']) await expect(customize).not.toContainText(name);
});
