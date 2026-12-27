// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings → Securities: every security held, searchable and filterable, each opening its own page.
import { expect, test } from './clock';

test('securities can be searched, filtered by kind and opened', async ({ page }) => {
  await page.goto('/#/settings/securities');
  const card = page
    .locator('.settings-card')
    .filter({ has: page.getByRole('heading', { name: 'Securities', exact: true }) });
  await expect(card.getByText(/^\d+ securities held$/)).toBeVisible();
  const rows = card.locator('tbody tr');
  expect(await rows.count()).toBeGreaterThan(3);
  await card.getByRole('textbox', { name: 'Search securities' }).fill('aapl');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Apple');
  await card.getByRole('textbox', { name: 'Search securities' }).fill('nothing like this');
  await expect(rows).toHaveCount(0);
  await expect(card).toContainText('No security matches “nothing like this”.');
  await card.getByRole('textbox', { name: 'Search securities' }).fill('');
  // On a phone the filters fold behind a Filters button.
  const filters = card.getByRole('button', { name: 'Filters', exact: true });
  if ((await filters.isVisible()) && (await filters.getAttribute('aria-expanded')) !== 'true') await filters.click();
  await card.getByRole('combobox', { name: 'Kind' }).click();
  await page.getByRole('option', { name: 'Crypto', exact: true }).click();
  await expect(rows.first()).toContainText('Crypto');
  for (const kind of await rows.locator('td:nth-child(2)').allTextContents()) expect(kind).toBe('Crypto');
  await card.getByRole('button', { name: 'Open Bitcoin' }).click();
  await expect(page).toHaveURL(/#\/investments\/holding/);
  await expect(page.getByRole('heading', { name: 'Bitcoin' }).first()).toBeVisible();
});
