// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A saved growth plan in Planning → Growth: save it, compare it with what happened, forget it.
import { expect, test } from './clock';

test('a growth plan can be saved, compared with what happened, and forgotten', async ({ page }) => {
  await page.goto('/#/planning/growth');
  const card = page
    .locator('.card')
    .filter({ has: page.getByRole('heading', { name: 'Your plan against what happened' }) });
  await expect(card).toContainText('Save these numbers to track your investments against them.');
  await card.getByRole('button', { name: 'Save as my plan', exact: true }).click();
  await expect(card.getByText('Planned by now', { exact: true })).toBeVisible();
  await expect(card.getByText('Your investments now', { exact: true })).toBeVisible();
  // Saved today, so where the plan expects the investments is where they are.
  await expect(card.getByText('On plan', { exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Replace with these numbers', exact: true })).toBeVisible();
  const saved = await (await page.request.get('/api/planning/projection')).json();
  expect(saved.projection.currency).toBeTruthy();
  expect(saved.projection.years).toBeGreaterThan(0);
  expect((await page.request.post('/api/planning/projection/save', { data: { currency: 'XXX' } })).status()).toBe(400);
  await card.getByRole('button', { name: 'Forget my plan', exact: true }).click();
  await card.getByRole('button', { name: 'Delete it', exact: true }).click();
  await expect(card.getByRole('button', { name: 'Save as my plan', exact: true })).toBeVisible();
  expect((await (await page.request.get('/api/planning/projection')).json()).projection).toBeNull();
});
