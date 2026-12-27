// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// An amount to keep on a cash account: set on the account, held against its line and the whole forecast.
import { expect, test } from './clock';
import { accountAction, chooseView } from './controls';

test('an amount to keep on an account: the forecast says when the account, and all cash, would hold less', async ({
  page,
}) => {
  const reserveOf = async () =>
    (await (await page.request.get('/api/workspace')).json()).accounts.find(
      (a: { name: string }) => a.name === 'Everyday account',
    ).reserve;
  await page.goto('/#/assets');
  await accountAction(page, 'Everyday account', 'Edit');
  const dialog = page.getByRole('dialog');
  const keep = dialog.getByLabel(/Keep at least \(EUR\)/);
  await expect(keep).toBeHidden();
  await dialog.getByText('More options', { exact: true }).click();
  await expect(keep).toHaveValue('');
  await expect(dialog).toContainText('The forecast warns below it.');
  // More than every account holds together: below it from the first day, while still above zero.
  await keep.fill('900 000,50');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await reserveOf()).toBe('900000.50');

  await page.goto('/#/cash-flow');
  await chooseView(page, 'Coming up');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Cash forecast' }) });
  await expect(card.getByText('Below what you keep', { exact: true })).toBeVisible();
  await expect(card.getByRole('alert')).toHaveText(
    'Your cash could fall below the €900,000.50 you want to keep around Oct 20. It stays above zero.',
  );
  await expect(card).toContainText('Keeping €900,000.50');
  const part = card.getByRole('region', { name: 'Account by account' });
  const row = part.getByRole('listitem').filter({ hasText: 'Everyday account' });
  await expect(row.getByRole('status')).toHaveText(
    /^Below the €900,000\.50 you keep here from Oct 20; at its lowest, on \w+ \d+, it is €[\d,.]+ under\.$/,
  );
  await expect(part.getByRole('status')).toHaveCount(1);

  // A single account under its own amount is still shown, even when all cash together looks fine (income that
  // lands elsewhere can keep the total up).
  await page.route('**/api/forecast', async route => {
    const answer = await (await route.fetch()).json();
    await route.fulfill({ json: { ...answer, belowReserve: null, accounts: [answer.accounts[0]] } });
  });
  await card.getByRole('button', { name: '60 days' }).click();
  await expect(card.getByText('Stays above what you keep', { exact: true })).toBeVisible();
  await expect(part.getByRole('listitem')).toHaveCount(1);
  await expect(row.getByRole('status')).toContainText('Below the €900,000.50 you keep here');
  await page.unroute('**/api/forecast');

  // A small amount it never touches: said in passing, no warning.
  await page.goto('/#/assets');
  await accountAction(page, 'Everyday account', 'Edit');
  await expect(keep).toHaveValue('900000.50');
  await keep.fill('1');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Coming up');
  await expect(card.getByText('Stays above what you keep', { exact: true })).toBeVisible();
  await expect(card.getByRole('alert')).toHaveCount(0);
  await expect(row).toContainText('stays above the €1.00 you keep here');
  await expect(part.getByRole('status')).toHaveCount(0);

  await page.goto('/#/assets');
  await accountAction(page, 'Everyday account', 'Edit');
  await keep.fill('');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await reserveOf()).toBeUndefined();
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Coming up');
  await expect(card.getByText('Stays at or above zero', { exact: true })).toBeVisible();
  await expect(card).not.toContainText('Keeping');
});

test('an amount to keep or a share that isn’t a number is refused, never taken for an empty field', async ({
  page,
}) => {
  const everyday = async () =>
    (await (await page.request.get('/api/workspace')).json()).accounts.find(
      (a: { name: string }) => a.name === 'Everyday account',
    );
  const before = await everyday();
  await page.goto('/#/assets');
  await accountAction(page, 'Everyday account', 'Edit');
  const dialog = page.getByRole('dialog');
  await dialog.getByText('More options', { exact: true }).click();
  await dialog.getByLabel(/Keep at least \(EUR\)/).fill('1,2,3');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toContainText('“Keep at least” isn’t a number. Enter an amount, or leave it empty.');
  await dialog.getByLabel(/Keep at least \(EUR\)/).fill('');
  await dialog.getByLabel('Your share (%)', { exact: true }).fill('5O');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toContainText('Your share is a number from 1 to 100, or empty for all of it.');
  const after = await everyday();
  expect([after.reserve, after.share]).toEqual([before.reserve, before.share]);
});
