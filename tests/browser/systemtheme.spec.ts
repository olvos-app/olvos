// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Set to System, the theme follows the device while the app is open, on every screen; the Android app says when the
// phone changes, since its web view can still answer the old way at that moment.
import { expect, test } from './clock';

test('set to System, the theme follows the device while open, also when the Android app says so', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/#/overview');
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  await expect.poll(theme).toBe('light');
  // Up before the device changes: the browser's own message then arrives before the Android app's below.
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(theme).toBe('dark');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('olvos:scheme', { detail: { dark: false } })));
  await expect.poll(theme).toBe('light');
  // Light or Dark chosen: the device no longer decides.
  await page.evaluate(() => localStorage.setItem('olvos-theme', 'dark'));
  await page.reload();
  await expect.poll(theme).toBe('dark');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('olvos:scheme', { detail: { dark: false } })));
  await expect.poll(theme).toBe('dark');
  await page.evaluate(() => localStorage.removeItem('olvos-theme'));
});
