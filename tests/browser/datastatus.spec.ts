// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Where the figures come from, on a phone: an investment's saved history is said there as on a wide screen, also
// while it is being read and when it can't be.
import type { Page } from '@playwright/test';

import { expect, test } from './clock';
import { fitsWidth } from './setup';

async function open(page: Page) {
  await page.locator('.data-status-link').first().click();
  const sheet = page.getByRole('dialog', { name: 'Where the figures come from', exact: true });
  await expect(sheet).toBeVisible();
  return sheet.locator('td[data-label="History in view"]').first();
}

for (const width of [390, 1280]) {
  test(`the history behind a value is shown at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    let state: 'held' | 'failed' | 'open' = 'held';
    let release: () => void = () => {};
    const held = new Promise<void>(resolve => (release = resolve));
    await page.route('**/api/insights', async route => {
      if (state === 'held') await held;
      if (state === 'failed') return route.fulfill({ status: 500, json: { error: 'Synthetic failure' } });
      return route.fallback();
    });
    await page.goto('/#/investments');
    const history = await open(page);
    await expect(history).toBeVisible();
    await expect(history).toHaveText('Checking…');
    state = 'failed';
    release();
    await expect(history).toHaveText('Couldn’t load');
    state = 'open';
    await page.reload();
    await expect(await open(page)).toHaveText(/\d.* – .*\d/);
    await expect(history).toBeVisible();
    expect(await fitsWidth(page)).toBeTruthy();
  });
}
