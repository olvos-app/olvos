// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Retirement replayed through past markets, one bar per starting year. The test server reads a synthetic workbook, never
// the public file.
import { expect, test } from './clock';
import { choose, openInputs } from './controls';
import { fitsWidth } from './setup';

test('the plan replayed from each past starting year, with the mix of stocks and bonds chosen', async ({ page }) => {
  await page.goto('/#/planning/retirement');
  const card = page
    .locator('.card')
    .filter({ has: page.getByRole('heading', { name: 'Would it have lasted in the past?' }) });
  await expect(card).toContainText(/\d+ of \d+ past starts would have lasted/);
  await expect(card).toContainText('80% in stocks, 20% in bonds');
  await expect(card.getByRole('slider', { name: /starting years last: one bar per year/ })).toBeVisible();
  const strip = card.locator('.past-strip');
  const marks = await strip.locator('i').count();
  expect(marks).toBeGreaterThan(30);
  await expect(card).toContainText(/since 1900/);
  await choose(card, 'Share in stocks', '40%');
  await expect(card).toContainText('40% in stocks, 60% in bonds');
  // Each start says its year and whether it lasted.
  await card.locator('.past-all > summary').click();
  await expect(card.locator('.past-all tbody tr')).toHaveCount(marks);
  await expect(card.locator('.past-all tbody tr').first()).toHaveText(/^1900(Short from \d+|.*\d)$/);
});

test('a plan whose chance and past years disagree says the two use different returns', async ({ page }) => {
  await page.goto('/#/planning/retirement');
  await openInputs(page);
  const card = page
    .locator('.card')
    .filter({ has: page.getByRole('heading', { name: 'Would it have lasted in the past?' }) });
  await expect(card).toContainText(/\d+ of \d+ past starts would have lasted/);
  const basis = card.getByText(/^Using your return after inflation/);
  // A return far above anything markets gave: the random scenarios last, many past starts don't.
  await page.locator('summary', { hasText: 'More assumptions' }).click();
  await page.getByRole('textbox', { name: /^Yearly return/ }).fill('25');
  await page.getByRole('textbox', { name: /^Monthly spending in retirement/ }).fill('20000');
  await expect(page.locator('.stat', { hasText: 'Chance it lasts' })).toContainText(/(9\d|100)%/);
  await expect(basis).toContainText(/your return after inflation \([\d.]+% a year\)/);
  await expect(basis).toContainText(/these years gave -?[\d.]+%/);
});

test('past starts are drawn on one plain scale, and each says its own figure by key, tap or table', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/planning/retirement');
  const card = page
    .locator('.card')
    .filter({ has: page.getByRole('heading', { name: 'Would it have lasted in the past?' }) });
  const pick = card.getByRole('slider');
  await pick.scrollIntoViewIfNeeded();
  await expect(card.locator('.past-reading')).toHaveText(/^Hardest start: \d{4}/);
  await pick.focus();
  await page.keyboard.press('Home');
  await expect(card.locator('.past-reading')).toHaveText(/^Starting in 1900: /);
  await expect(pick).toHaveAttribute('aria-valuetext', /^Starting in 1900: /);
  const box = (await card.locator('.past-plot').boundingBox())!;
  await page.mouse.click(box.x + box.width - 3, box.y + box.height / 2);
  await expect(card.locator('.past-reading')).toHaveText(/^Starting in 1969: /);
  // The table holds every start, and each lasting bar is as tall as its amount is of the largest.
  await card.locator('.past-all > summary').click();
  const cells = await card.locator('.past-all tbody td:last-child').allTextContents();
  const heights = await card
    .locator('.past-strip i')
    .evaluateAll(bars =>
      bars.map(bar => (bar.classList.contains('lasted') ? parseFloat((bar as HTMLElement).style.height) : null)),
    );
  expect(cells).toHaveLength(heights.length);
  const amounts = cells.map(text => (/Short from/.test(text) ? null : Number(text.replace(/[^\d.]/g, ''))));
  const most = Math.max(...amounts.filter(amount => amount !== null));
  amounts.forEach((amount, i) => {
    if (amount === null) expect(heights[i]).toBeNull();
    else expect(Math.abs(heights[i]! - (amount / most) * 100)).toBeLessThan(0.1);
  });
  expect(await fitsWidth(page)).toBeTruthy();
});
