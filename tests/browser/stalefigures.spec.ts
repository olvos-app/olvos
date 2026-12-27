// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A figure that couldn't be read again keeps the last one, said so beside it with a retry; one never read shows the
// card with the retry instead of no card.
import { expect, test } from './clock';
import { cashFlowAction, choose, chooseView } from './controls';

test('a money flow report never read says so in its card, and retries in place', async ({ page }) => {
  let failing = true;
  await page.route('**/api/reports/flow', route =>
    failing ? route.fulfill({ status: 500, json: { error: 'down' } }) : route.fallback(),
  );
  await page.goto('/#/cash-flow');
  await cashFlowAction(page, 'Reports');
  await choose(page, 'Report view', 'Money flow');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Money flow' }) });
  await expect(card.getByRole('alert')).toHaveText(/Couldn’t load the money flow/);
  failing = false;
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(card.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('img', { name: /In: Salary/ })).toBeVisible();
});

test('a money flow report that can’t be read again keeps its last figures, said beside them', async ({ page }) => {
  let failing = false;
  await page.route('**/api/reports/flow', route =>
    failing ? route.fulfill({ status: 500, json: { error: 'down' } }) : route.fallback(),
  );
  await page.goto('/#/cash-flow');
  await cashFlowAction(page, 'Reports');
  await choose(page, 'Report view', 'Money flow');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Money flow' }) });
  const drawing = card.getByRole('img', { name: /In: Salary/ });
  await expect(drawing).toBeVisible();
  const last = await drawing.getAttribute('aria-label');
  failing = true;
  // Back online, every figure is read again where it stands.
  await page.context().setOffline(true);
  await page.context().setOffline(false);
  await expect(card.getByRole('alert')).toHaveText(/Couldn’t load the money flow/);
  await expect(drawing).toHaveAttribute('aria-label', last!);
  failing = false;
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(card.getByRole('alert')).toHaveCount(0);
  await expect(drawing).toBeVisible();
});

for (const [name, address, view, path, title, what] of [
  ['what drove the period', '/#/investments', 'Everything', 'contributions', 'What drove this period', 'what drove'],
  ['the day by day calendar', '/#/investments', 'Returns', 'returns', 'Day by day', 'your returns'],
  ['categories over time', '/#/cash-flow', 'Trends', 'spending/months', 'Categories over time', 'your spending'],
] as const) {
  test(`${name} says when it couldn’t be read, and keeps its last figures when a refresh fails`, async ({ page }) => {
    let failing = true;
    await page.route(`**/api/${path}`, route =>
      failing ? route.fulfill({ status: 500, json: { error: 'down' } }) : route.fallback(),
    );
    await page.goto(address);
    await chooseView(page, view);
    const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
    const alert = card.getByRole('alert');
    await expect(alert).toContainText(`Couldn’t load ${what}`);
    await expect(card).not.toContainText('€');
    failing = false;
    await alert.getByRole('button', { name: 'Try again' }).click();
    await expect(alert).toHaveCount(0);
    await expect(card).toContainText('€');
    failing = true;
    await page.context().setOffline(true);
    await page.context().setOffline(false);
    await expect(alert).toContainText(`Couldn’t load ${what}`);
    await expect(card).toContainText('€');
  });
}
