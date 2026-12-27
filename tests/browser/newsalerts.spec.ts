// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The news tone and signals alerts in Settings → Alerts: off until switched on, kept, and switched off again.
// (What raises it is covered in tests/server/operations/alerts.test.mjs and tests/server/markets/news.test.mjs.)
import { expect, test } from './clock';

test('the news tone alert is off by default, says what it needs, and keeps its switch', async ({ page }) => {
  await page.goto('/#/settings/alerts');
  const kind = page.getByRole('switch', { name: 'News tone', exact: true });
  await expect(kind).not.toBeChecked();
  await expect(page.getByText('Needs headline tone in Market data.')).toBeVisible();
  await kind.click();
  await expect(kind).toBeChecked();
  await page.goto('about:blank');
  await page.goto('/#/settings/alerts');
  await expect(kind).toBeChecked();
});

test('the signals alert is off by default, says what raises it, and keeps its switch', async ({ page }) => {
  await page.goto('/#/settings/alerts');
  const kind = page.getByRole('switch', { name: 'Signals', exact: true });
  await expect(kind).not.toBeChecked();
  await expect(
    page.getByText('Crosses its 200-day average, or falls a further tenth from its year’s high'),
  ).toBeVisible();
  await kind.click();
  await expect(kind).toBeChecked();
  await page.goto('about:blank');
  await page.goto('/#/settings/alerts');
  await expect(kind).toBeChecked();
});
