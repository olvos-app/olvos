// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Search on a phone is a screen of its own: the field pinned at the top beside Cancel, results scrolling under it.
import { expect, test } from './clock';
import { fitsWidth } from './setup';

test('on a phone search fills the screen, Cancel and Back leave it, and focus goes back to Search', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  const open = page
    .locator('.topbar')
    .getByRole('button', { name: /Search/ })
    .first();
  await open.click();
  const search = page.getByRole('dialog', { name: /search/i });
  await expect(search).toBeVisible();
  const box = (await search.boundingBox())!;
  // The whole screen (beside a classic scrollbar, where a browser keeps one).
  expect(box.width).toBeGreaterThanOrEqual((await page.evaluate(() => document.documentElement.clientWidth)) - 1);
  expect(box.height).toBeGreaterThanOrEqual(843);
  const cancel = search.getByRole('button', { name: 'Cancel', exact: true });
  const field = search.getByRole('combobox');
  const [cancelBox, fieldBox] = await Promise.all([cancel.boundingBox(), field.boundingBox()]);
  // Beside the field, at the top, big enough for a thumb.
  expect(Math.abs(cancelBox!.y + cancelBox!.height / 2 - (fieldBox!.y + fieldBox!.height / 2))).toBeLessThan(6);
  expect(cancelBox!.y).toBeLessThan(80);
  expect(cancelBox!.height).toBeGreaterThanOrEqual(44);
  await cancel.click();
  await expect(search).toBeHidden();
  await expect(open).toBeFocused();
  // Back closes it as Cancel does, and the page stays.
  await open.click();
  await expect(search).toBeVisible();
  await page.goBack();
  await expect(search).toBeHidden();
  await expect(page).toHaveURL(/#\/overview/);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('on a wide screen search stays a panel, with its keyboard shortcuts and no Cancel', async ({ page }) => {
  test.skip(test.info().project.use.hasTouch === true, 'a touch screen has no keyboard to press them on');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/#/overview');
  await page
    .locator('.sidebar')
    .getByRole('button', { name: /Search/ })
    .first()
    .click();
  const search = page.getByRole('dialog', { name: /search/i });
  await expect(search).toBeVisible();
  await expect(search.getByRole('button', { name: 'Cancel', exact: true })).toBeHidden();
  expect((await search.boundingBox())!.width).toBeLessThanOrEqual(620);
  await expect(search.locator('.palette-keys').first()).toBeVisible();
});
