// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A page's More on a phone is an action sheet from the bottom; the app's More keeps setup apart from the pages.
import { expect, test } from './clock';

test('on a phone a page’s More rises from the bottom, full width, with thumb-sized rows', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/cash-flow');
  await page.getByRole('button', { name: 'More actions', exact: true }).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  await page.waitForTimeout(300);
  const box = (await menu.boundingBox())!;
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  expect(box.x).toBeLessThanOrEqual(1);
  expect(box.width).toBeGreaterThanOrEqual(width - 1);
  expect(Math.abs(box.y + box.height - 844)).toBeLessThanOrEqual(1);
  for (const item of await menu.getByRole('menuitem').all()) {
    expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  }
  // Each choice still works from the sheet.
  await menu.getByRole('menuitem', { name: 'Reports' }).click();
  await expect(page).toHaveURL(/reports/);
});

test('on a wide screen a page’s More stays beside its button', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/#/cash-flow');
  const more = page.getByRole('button', { name: 'More actions', exact: true });
  const button = (await more.boundingBox())!;
  await more.click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  const box = (await menu.boundingBox())!;
  expect(box.width).toBeLessThan(400);
  expect(box.y).toBeGreaterThan(button.y);
  expect(box.y).toBeLessThan(button.y + button.height + 40);
});

test('the app’s More lists the other pages, then setup apart under its own name', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  await page
    .locator('.mobile-nav')
    .getByRole('button', { name: /^More pages/ })
    .click();
  const sheet = page.getByRole('dialog', { name: 'More', exact: true });
  const pages = sheet.getByRole('group', { name: 'Pages', exact: true });
  for (const name of ['Accounts & assets', 'Markets', 'Planning', 'Tools']) {
    await expect(pages.getByRole('button', { name, exact: true })).toBeVisible();
  }
  const setup = sheet.getByRole('group', { name: 'Setup' });
  for (const name of ['Sources', 'Settings']) {
    await expect(setup.getByRole('button', { name, exact: true })).toBeVisible();
    await expect(pages.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  await setup.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page).toHaveURL(/settings/);
});

test('the app’s More holds theme, detail and currency as rows, each choice centred in its button', async ({ page }) => {
  for (const width of [360, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/#/overview');
    await page
      .locator('.mobile-nav')
      .getByRole('button', { name: /^More pages/ })
      .click();
    const sheet = page.getByRole('dialog', { name: 'More', exact: true });
    const display = sheet.getByRole('group', { name: 'Display', exact: true });
    const theme = display.getByRole('group', { name: 'Theme', exact: true });
    const detail = display.getByRole('group', { name: 'Detail', exact: true });
    await expect(display.getByRole('combobox')).toBeVisible();
    // One control under another, the same width, each on its name's own row.
    const [a, b] = [(await theme.boundingBox())!, (await detail.boundingBox())!];
    expect(Math.abs(a.x - b.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(a.width - b.width)).toBeLessThanOrEqual(1);
    const name = (await display.getByText('Theme', { exact: true }).boundingBox())!;
    expect(Math.abs(name.y + name.height / 2 - (a.y + a.height / 2))).toBeLessThanOrEqual(2);
    for (const button of [...(await theme.getByRole('button').all()), ...(await detail.getByRole('button').all())]) {
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      const off = await button.evaluate(node => {
        const text = document.createRange();
        text.selectNodeContents(node);
        const [t, box] = [text.getBoundingClientRect(), node.getBoundingClientRect()];
        return Math.abs(t.left + t.width / 2 - (box.left + box.width / 2));
      });
      expect(off).toBeLessThanOrEqual(1.5);
    }
    expect(await sheet.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBeTruthy();
    await theme.getByRole('button', { name: 'Dark' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await theme.getByRole('button', { name: 'Light' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
  }
});

test('More is titled More, with what waits and the pages as labelled lists of full rows', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  await page.getByRole('button', { name: /^More pages/ }).click();
  const sheet = page.getByRole('dialog', { name: 'More', exact: true });
  const waiting = sheet.getByRole('group', { name: 'Waiting for a look' });
  await expect(waiting.getByText('Waiting for a look')).toBeVisible();
  await expect(
    sheet.getByRole('group', { name: 'Pages', exact: true }).getByText('Pages', { exact: true }),
  ).toBeVisible();
  const rows = await waiting.getByRole('button').all();
  expect(rows.length).toBeGreaterThanOrEqual(2);
  const boxes = await Promise.all(rows.map(row => row.boundingBox()));
  for (const box of boxes) {
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.x).toBeCloseTo(boxes[0]!.x, 0);
  }
});
