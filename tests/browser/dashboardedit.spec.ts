// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Arranging Overview on a wide screen: cards move only while customising and only by their title bar, resize from their
// right edge, keep their size and place after a reload and through a narrow window, and Cancel puts them back.
import { expect, type Locator, type Page, test } from './clock';
import { chooseView } from './controls';
import { fitsWidth } from './setup';

const card = (page: Page, id: string) => page.locator(`[data-widget="${id}"]`);
// Where a card is on the page, not in the window: a drag may scroll the page.
const box = (page: Page, id: string) =>
  card(page, id).evaluate(element => {
    const found = element.getBoundingClientRect();
    return { x: Math.round(found.x), y: Math.round(found.y + scrollY), width: Math.round(found.width) };
  });
async function drag(page: Page, from: { x: number; y: number }, by: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  // In steps, as a hand moves: the grid starts a drag only after the pointer has travelled a little.
  await page.mouse.move(from.x + by.x / 2, from.y + by.y / 2, { steps: 8 });
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 8 });
  await page.mouse.up();
}
/** Drags from a point inside an element (in the window as it is now), `at` from its top left. */
async function dragFrom(page: Page, element: Locator, at: { x: number; y: number }, by: { x: number; y: number }) {
  await element.scrollIntoViewIfNeeded();
  const found = await element.boundingBox();
  expect(found).not.toBeNull();
  await drag(page, { x: found!.x + at.x, y: found!.y + at.y }, by);
}
const customize = (page: Page) => page.getByRole('button', { name: 'Customise', exact: true }).click();

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto('/#/overview');
  await chooseView(page, 'Investing', page, 'Overview view');
  await expect(card(page, 'allocation')).toBeVisible();
});

test('outside customising nothing moves; while customising only the title bar drags', async ({ page }) => {
  const before = await box(page, 'allocation');
  await expect(page.locator('.drag-handle')).toHaveCount(0);
  await expect(page.locator('.react-resizable-handle:visible')).toHaveCount(0);
  // A drag across the card's body outside customising scrolls or selects, never moves it.
  await dragFrom(page, card(page, 'allocation'), { x: before.width / 2, y: 120 }, { x: -300, y: 200 });
  expect(await box(page, 'allocation')).toEqual(before);

  await customize(page);
  const editing = await box(page, 'allocation');
  // The body is not a handle, even while customising.
  await dragFrom(page, card(page, 'allocation'), { x: editing.width / 2, y: 140 }, { x: -300, y: 300 });
  expect(await box(page, 'allocation')).toEqual(editing);
  // The title bar is.
  await dragFrom(page, card(page, 'allocation').locator('.drag-handle'), { x: 40, y: 12 }, { x: 0, y: 500 });
  await expect.poll(async () => (await box(page, 'allocation')).y).toBeGreaterThan(editing.y + 100);
});

test('a card moved and resized keeps its place after Done, a reload and a narrow window; Cancel puts it back', async ({
  page,
}) => {
  // Measured outside customising too: its toolbar moves every card down while it is open.
  const viewed = await box(page, 'allocation');
  await customize(page);
  const start = await box(page, 'allocation');
  // Narrowed from its right edge, the only edge that resizes (it sits in the right column, so it can't grow).
  const edge = card(page, 'allocation').locator('xpath=..').locator('.react-resizable-handle-e');
  const handle = card(page, 'allocation').locator('.drag-handle');
  await dragFrom(page, edge, { x: 9, y: 40 }, { x: -200, y: 0 });
  await expect.poll(async () => (await box(page, 'allocation')).width).toBeLessThan(start.width - 100);
  await dragFrom(page, handle, { x: 40, y: 12 }, { x: 0, y: 500 });
  await expect.poll(async () => (await box(page, 'allocation')).y).toBeGreaterThan(start.y + 100);
  const arranged = await box(page, 'allocation');

  // Cancel: back as it was before customising.
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect.poll(() => box(page, 'allocation')).toEqual(viewed);

  // Again, and kept this time.
  await customize(page);
  await dragFrom(page, edge, { x: 9, y: 40 }, { x: -200, y: 0 });
  await dragFrom(page, handle, { x: 40, y: 12 }, { x: 0, y: 500 });
  await expect.poll(async () => (await box(page, 'allocation')).width).toBeLessThan(start.width - 100);
  const kept = await box(page, 'allocation');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.locator('.drag-handle')).toHaveCount(0);
  await page.reload();
  await expect(card(page, 'allocation')).toBeVisible();
  await expect.poll(async () => (await box(page, 'allocation')).width).toBe(kept.width);
  expect((await box(page, 'allocation')).y).toBeGreaterThan(viewed.y + 100);

  // A window too narrow for two columns stacks the cards full width; wide again, the saved arrangement is back.
  await page.setViewportSize({ width: 900, height: 1100 });
  await expect.poll(async () => (await box(page, 'allocation')).width).toBeGreaterThan(kept.width);
  expect(await fitsWidth(page)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 1100 });
  await expect.poll(async () => (await box(page, 'allocation')).width).toBe(kept.width);
  expect(arranged.width).toBeLessThan(start.width);
});

// Dragging isn't the only way on a wide screen: each card moves a place in reading order by its own buttons, by
// keyboard alone, and the new order is kept after Done and a reload.
test('on a wide screen a card moves by keyboard, with no dragging', async ({ page }) => {
  const order = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-widget]')]
        .filter(element => element.getBoundingClientRect().height > 0)
        .sort((a, b) => {
          const [ra, rb] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
          return Math.round(ra.top) - Math.round(rb.top) || ra.left - rb.left;
        })
        .map(element => element.dataset.widget),
    );
  await expect(card(page, 'allocation')).toBeVisible();
  await customize(page);
  const before = await order();
  const first = before[0]!;
  const second = before[1]!;
  const down = card(page, first).getByRole('button', { name: /^Move .* down$/ });
  await expect(card(page, first).getByRole('button', { name: /^Move .* up$/ })).toBeDisabled();
  await down.focus();
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => {
      const now = await order();
      return now.indexOf(first) > now.indexOf(second);
    })
    .toBe(true);
  const moved = await order();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.reload();
  await expect(card(page, first)).toBeVisible();
  expect((await order()).slice(0, 2)).toEqual(moved.slice(0, 2));
});
