// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A table row with one main action opens from a press anywhere on it, with motion on: pressing a button shrinks it,
// and the row's stretched click area must not shrink with it.
import { expect, type Locator, type Page, test } from './clock';
import { overviewView } from './controls';
import { atRest } from './setup';

test.use({ reducedMotion: 'no-preference' });

/** Press and release on the row's last cell, held a moment as a person would. */
async function pressRowEnd(page: Page, row: Locator) {
  await row.scrollIntoViewIfNeeded();
  // The page slides in when it opens: measure the row once it has settled.
  // (An animation taken away while it is waited for ends the wait for it too, rather than failing it.)
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => null))),
  );
  // Cards above the row may still be filling in: press once the row has stopped moving.
  const box = await atRest(page, async () => (await row.boundingBox())!);
  await page.mouse.move(box.x + box.width - 24, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(120);
  await page.mouse.up();
}

test('a holding and a transaction open from a press at the far end of their row', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/investments');
  await pressRowEnd(page, page.locator('tr:not(.held-shape *)', { has: page.locator('.holding-name') }).first());
  await expect(page).toHaveURL(/#\/investments\/holding/);
  await page.goto('/#/cash-flow');
  await pressRowEnd(page, page.locator('tr:not(.held-shape *)', { has: page.locator('.row-open') }).first());
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('wide rows and tiles take a press near their edge, on a phone and on a desktop', async ({ page }) => {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [route, selector] of [
      ['overview', '.list-row'],
      ['cash-flow', '.usual-row'],
      ['sources', '.catalog-item'],
    ] as const) {
      await page.goto(`/#/${route}`);
      // The short default has no list rows: Everything does.
      if (route === 'overview') await overviewView(page, 'Everything');
      const target = page.locator(`${selector}:not(.held-shape *)`).first();
      // Once the page has everything it asked for: a card still filling in moves the rows around it.
      await page.waitForLoadState('networkidle');
      await target.scrollIntoViewIfNeeded();
      // (An animation taken away while it is waited for ends the wait for it too, rather than failing it.)
      await page.evaluate(() =>
        Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => null))),
      );
      // A scroll isn't an animation the line above knows of: aimed once the row stands still.
      const box = await atRest(page, async () => (await target.boundingBox())!);
      // Count clicks that reach the target, without letting the app act on them.
      await target.evaluate(el => {
        (window as unknown as { hits: number }).hits = 0;
        window.addEventListener(
          'click',
          e => {
            if (el.contains(e.target as Node)) (window as unknown as { hits: number }).hits++;
            e.preventDefault();
            e.stopPropagation();
          },
          { capture: true, once: true },
        );
      });
      await page.mouse.move(box.x + box.width - 4, box.y + box.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(120);
      await page.mouse.up();
      expect(await page.evaluate(() => (window as unknown as { hits: number }).hits), `${route} at ${width}px`).toBe(1);
    }
  }
});
