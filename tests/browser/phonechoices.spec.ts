// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Choices on a phone: a long set is one chooser, not a row running off the screen; a chart's range keeps three
// shortcuts, the chosen range always named, and every range in More. On a wide screen nothing changes.
import { expect, type Page, test } from './clock';
import { fitsWidth } from './setup';

const range = (page: Page) => page.getByRole('group', { name: 'Chart range' });

test('on a phone the net worth range is three shortcuts and More, and a range from More is named on it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  const shown = range(page).getByRole('button');
  await expect(shown).toHaveText(['1M', '3M', '1Y']);
  // Each is a finger's width.
  for (const button of await shown.all()) {
    const box = (await button.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
  }
  const more = page.getByRole('combobox', { name: 'More choices: Chart range' });
  await expect(more).toHaveText('More');
  await more.click();
  await page.getByRole('option', { name: 'YTD' }).click();
  // The shortcuts stay as they were, none pressed; More names the range picked from it.
  await expect(shown).toHaveText(['1M', '3M', '1Y']);
  for (const button of await shown.all()) await expect(button).toHaveAttribute('aria-pressed', 'false');
  await expect(more).toHaveText('YTD');
  // One line: More sits beside the ranges.
  const top = (await range(page).boundingBox())!;
  const moreBox = (await more.boundingBox())!;
  expect(Math.abs(moreBox.y + moreBox.height / 2 - (top.y + top.height / 2))).toBeLessThan(8);
  // A shortcut again: More goes back to saying More.
  await range(page).getByRole('button', { name: '1M' }).click();
  await expect(range(page).getByRole('button', { name: '1M' })).toHaveAttribute('aria-pressed', 'true');
  await expect(more).toHaveText('More');
  expect(await fitsWidth(page)).toBe(true);
});

test('on a wide screen every range is a button and there is no More', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/overview');
  await expect(range(page).getByRole('button')).toHaveText(['1M', '3M', '6M', 'YTD', '1Y', 'All']);
  await expect(page.getByRole('combobox', { name: 'More choices: Chart range' })).toBeHidden();
});

test("on a phone Planning's tools are one chooser that keeps the place", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/planning');
  const tools = page.getByRole('group', { name: 'Planning' });
  await expect(tools).toBeHidden();
  const chooser = page.getByRole('combobox', { name: 'Planning' });
  await expect(chooser).toBeVisible();
  const first = await chooser.textContent();
  await chooser.click();
  const options = page.getByRole('option');
  expect(await options.count()).toBeGreaterThanOrEqual(4);
  await options.nth(1).click();
  await expect(chooser).not.toHaveText(first!);
  await expect(page).toHaveURL(/#\/planning\/[a-z]+/);
  const box = (await chooser.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(await fitsWidth(page)).toBe(true);
  // On a wide screen the same tools are buttons again.
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(tools).toBeVisible();
  await expect(chooser).toBeHidden();
});
