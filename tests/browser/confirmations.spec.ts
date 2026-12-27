// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What can't be brought back is asked about first, with what is lost, and stepping back changes nothing.
import { expect, type Page, test } from './clock';
import { EMPTY, fitsWidth, loadWorkspace } from './setup';

test('removing a hand-entered buy asks first, a refusal is said, and buying more keeps what the holding is', async ({
  page,
}) => {
  await loadWorkspace(page, EMPTY);
  const buy = { symbol: 'EXON.DE', name: 'Example Shares', assetClass: 'Stock', exchange: 'XETRA', currency: 'EUR' };
  expect(
    (
      await page.request.post('/api/holdings/add', { data: { ...buy, quantity: 2, price: 10, date: '2026-10-01' } })
    ).ok(),
  ).toBeTruthy();
  const entries = async () => (await (await page.request.post('/api/holdings/entries', { data: {} })).json()).entries;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/sources');
  await page.getByRole('button', { name: 'Add a holding', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Add a holding' });
  await dialog.getByRole('button', { name: 'Example Shares', exact: true }).click();
  await expect(dialog.locator('.picked-asset')).toContainText('Stock');
  await expect(dialog.getByText('Paid in by')).toHaveCount(0);
  await dialog.getByLabel('How many').fill('1');
  await dialog.getByLabel('Price per unit').fill('11');

  const remove = dialog.getByRole('button', { name: /^Remove purchase of Example Shares/ });
  await remove.click();
  const ask = dialog.getByRole('group', { name: /can’t be undone/ });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(remove).toBeFocused();
  expect(await entries()).toHaveLength(1);
  // A refusal is said beside the entries, which stay.
  await page.route('**/api/holdings/remove', route => route.fulfill({ status: 500, json: { error: 'Not now.' } }));
  await remove.click();
  await ask.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Not now.');
  await page.unroute('**/api/holdings/remove');
  expect(await fitsWidth(page)).toBeTruthy();

  await dialog.getByRole('button', { name: 'Add holding', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const kept = await entries();
  expect(kept.map((e: { assetClass?: string }) => e.assetClass)).toEqual(['Stock', 'Stock']);
});

const signedIn = (page: Page) =>
  page.route('**/api/auth/status', route =>
    route.fulfill({
      json: {
        enabled: true,
        apiLevel: 1,
        twoFactor: false,
        password: true,
        oidc: null,
        signedIn: true,
        step: null,
        person: { id: 'admin', role: 'admin', name: null },
      },
    }),
  );

test('a new invite link for someone who joined says what it clears before it does', async ({ page }) => {
  await signedIn(page);
  const people = [
    { id: 'admin', role: 'admin', name: null, joined: true },
    { id: 'm1', role: 'member', name: 'Sam', joined: true, createdAt: '2026-09-01T00:00:00Z' },
    { id: 'm2', role: 'member', name: 'Sam', joined: false, createdAt: '2026-10-01T00:00:00Z' },
  ];
  await page.route('**/api/household', route => route.fulfill({ json: { available: true, people } }));
  const asked: string[] = [];
  await page.route('**/api/household/reinvite', route => {
    asked.push(route.request().postDataJSON().id);
    return route.fulfill({ json: { person: people[1], token: 'synthetic-token' } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/settings/household');
  const rows = page.locator('.household-people > li');
  await rows.nth(1).getByRole('button', { name: 'New invite link' }).click();
  const ask = rows.nth(1).getByRole('group', { name: /password and two-step code are cleared/ });
  await expect(ask).toBeVisible();
  expect(asked).toEqual([]);
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(rows.nth(1).getByRole('button', { name: 'New invite link' })).toBeFocused();
  // Someone who hasn't joined has nothing to lose.
  await rows.nth(2).getByRole('button', { name: 'New invite link' }).click();
  await expect(page.locator('.household-invite')).toContainText('synthetic-token');
  expect(asked).toEqual(['m2']);
  await rows.nth(1).getByRole('button', { name: 'New invite link' }).click();
  await ask.getByRole('button', { name: 'Clear and make a link' }).click();
  await expect.poll(() => asked).toEqual(['m2', 'm1']);
  // Removing asks as well, and can be stepped back from.
  await rows.nth(1).getByRole('button', { name: 'Remove Sam' }).click();
  await rows
    .nth(1)
    .getByRole('group', { name: /Their accounts and sources pass to you/ })
    .getByRole('button', { name: 'Cancel' })
    .click();
  await expect(rows.nth(1).getByRole('button', { name: 'Remove Sam' })).toBeFocused();
  expect(await fitsWidth(page)).toBeTruthy();
});

test('a saved plan is replaced or deleted only after saying what is lost', async ({ page }) => {
  await loadWorkspace(page);
  const plan = { currency: 'EUR', start: 1000, monthly: 100, rate: 5, raise: 0, years: 10 };
  expect((await page.request.post('/api/planning/projection/save', { data: plan })).ok()).toBeTruthy();
  const saved = async () => (await (await page.request.get('/api/planning/projection')).json()).projection;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/planning/growth');
  const card = page
    .locator('.card')
    .filter({ has: page.getByRole('heading', { name: 'Your plan against what happened' }) });
  await card.getByRole('button', { name: 'Replace with these numbers' }).click();
  await expect(card.getByRole('group', { name: /is replaced, and the comparison starts again today/ })).toBeVisible();
  await card.getByRole('button', { name: 'Cancel' }).click();
  expect((await saved()).start).toBe(1000);
  await card.getByRole('button', { name: 'Forget my plan' }).click();
  await expect(card.getByRole('group', { name: /its comparison are deleted/ })).toBeVisible();
  expect(await fitsWidth(page)).toBeTruthy();
  // A deletion that fails is said, and the plan stays.
  await page.route('**/api/planning/projection/clear', route =>
    route.fulfill({ status: 500, json: { error: 'Not now.' } }),
  );
  await card.getByRole('button', { name: 'Delete it' }).click();
  await expect(card.getByRole('alert')).toContainText('Not now.');
  await page.unroute('**/api/planning/projection/clear');
  await card.getByRole('button', { name: 'Forget my plan' }).click();
  await card.getByRole('button', { name: 'Delete it' }).click();
  await expect(card.getByRole('button', { name: 'Save as my plan' })).toBeVisible();
  expect(await saved()).toBeNull();
});
