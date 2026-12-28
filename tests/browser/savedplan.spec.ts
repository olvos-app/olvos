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

test('the past of a saved plan is read again when it fails, and goes when the plan is replaced', async ({ page }) => {
  const plan = { currency: 'EUR', start: 50_000, monthly: 500, rate: 5, raise: 0, years: 20 };
  let projection = { ...plan, savedOn: '2026-06-15' };
  await page.route('**/api/planning/projection', route => route.fulfill({ json: { projection } }));
  await page.route('**/api/planning/projection/save', route => {
    projection = { ...projection, savedOn: '2026-10-20' };
    return route.fulfill({ json: { projection } });
  });
  let broken = true;
  await page.route('**/api/insights', route =>
    broken && (route.request().postDataJSON() as { from: string }).from === '2026-06-15'
      ? route.fulfill({ status: 502, json: { error: 'No answer' } })
      : route.continue(),
  );
  await page.goto('/#/planning/growth');
  const card = page
    .locator('.card')
    .filter({ has: page.getByRole('heading', { name: 'Your plan against what happened' }) });
  await expect(card.getByText('Planned by now', { exact: true })).toBeVisible();
  const again = card.getByRole('button', { name: 'Try again' });
  await expect(again).toBeVisible();
  broken = false;
  await again.click();
  const chart = card.locator('.band-chart');
  await expect(chart).toBeVisible();
  await expect(again).toHaveCount(0);
  await card.getByRole('button', { name: 'Replace with these numbers', exact: true }).click();
  await card.getByRole('button', { name: 'Replace it', exact: true }).click();
  await expect(card).toContainText(/Saved .*20/);
  await expect(chart).toHaveCount(0);
});

test('a plan saved in another currency names its monthly amount in that currency', async ({ page }) => {
  const projection = {
    currency: 'USD',
    start: 50_000,
    monthly: 500,
    rate: 5,
    raise: 0,
    years: 20,
    savedOn: '2026-06-15',
  };
  await page.route('**/api/planning/projection', route => route.fulfill({ json: { projection } }));
  await page.goto('/#/planning/growth');
  const card = page
    .locator('.card')
    .filter({ has: page.getByRole('heading', { name: 'Your plan against what happened' }) });
  await expect(card).toContainText('The plan was saved in USD.');
  await card.getByRole('button', { name: /Your plan against what happened figures/ }).click();
  await expect(page.locator('.card-notes')).toContainText(/\$500/);
});
