// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A tab left open finds out the server now has a newer app, and offers to reload instead of running the old one.
import { expect, test } from './clock';

test('an open tab offers a reload once the server has a newer app, and can put it off', async ({ page }) => {
  // The page's own requests for "/" (not the first navigation) answer with a page that loads a different app file.
  await page.route(
    url => url.pathname === '/',
    async route => {
      if (route.request().resourceType() === 'document') return route.continue();
      const response = await route.fetch();
      const html = (await response.text()).replace(/\/assets\/index-[\w-]+\.js/, '/assets/index-newer.js');
      await route.fulfill({ response, body: html });
    },
  );
  await page.goto('/#/overview');
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible();
  const notice = page.getByRole('region', { name: 'New version' });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(notice).toContainText('Olvos has been updated');
  await expect(notice.getByRole('button', { name: 'Reload' })).toBeVisible();
  await notice.getByRole('button', { name: 'Later' }).click();
  await expect(notice).toHaveCount(0);
});
