// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A hand-valued asset has its own page: value, change, the steps it took, and the values entered.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { dialogStepsGone } from './controls';
import { loadWorkspace } from './setup';

test('a property opens its own page, which survives a reload and draws its history once there are two values', async ({
  page,
}) => {
  // The sample's apartment with only today's value, so it has no history yet.
  const sample = demoWorkspace();
  const once = {
    ...sample,
    accounts: sample.accounts.map(a => (a.id === 'home' ? { ...a, valuations: undefined } : a)),
  };
  await loadWorkspace(page, once);
  await page.goto('/#/assets');
  // The row opens the asset's page; Edit is a button of its own.
  await page.getByRole('button', { name: /^Apartment\b/ }).click();
  await expect(page).toHaveURL(/#\/assets\/home$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Apartment' })).toBeVisible();
  await expect(page.getByText('Property', { exact: false }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Value over time' })).toHaveCount(0);
  await expect(page.getByText(/its history draws here/)).toBeVisible();

  await page.getByRole('button', { name: 'Update value', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').first().fill('176000');
  await dialog.locator('input[type=date]').fill('2026-03-01');
  await dialog.getByRole('button', { name: 'Save value' }).click();
  // Said as saved; and every past value reads the same way: day (and change), value, delete.
  await expect(dialog.getByRole('status')).toContainText(/Saved .*176,000.* for (1 Mar|Mar 1)/);
  const past = dialog.getByRole('list', { name: /values/i }).getByRole('listitem');
  await expect(past).toHaveCount(2);
  const tops = await past.evaluateAll(rows =>
    rows.map(row => [...row.children].map(child => Math.round(child.getBoundingClientRect().left))),
  );
  expect(tops[0].slice(-2)).toEqual(tops[1].slice(-2));
  await dialog.getByRole('button', { name: 'Done' }).click();

  await dialogStepsGone(page);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Apartment' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Value over time' })).toBeVisible();
  await expect(page.locator('.stat').filter({ hasText: 'Change' })).toContainText('9,000');
  await expect(page.getByRole('list', { name: 'Values you entered' }).getByRole('listitem')).toHaveCount(2);

  // The page's own way back on a wide screen; on a phone or tablet the top bar's, as a phone app keeps it: one of them.
  const back = page
    .getByRole('button', { name: 'All accounts', exact: true })
    .or(page.getByRole('button', { name: 'Back to Accounts & assets', exact: true }))
    .filter({ visible: true });
  await expect(back).toHaveCount(1);
  await back.click();
  await expect(page).toHaveURL(/#\/assets$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Accounts & assets' })).toBeVisible();
});

test('one value entered years ago is a dated value, not a flat line over the years', async ({ page }) => {
  const sample = demoWorkspace();
  const home = sample.accounts.find(a => a.id === 'home')!;
  // The only record: today's value is the one saved in 2023.
  const once = {
    ...sample,
    accounts: sample.accounts.map(a =>
      a.id === 'home' ? { ...a, asOf: '2023-04-01', valuations: [{ date: '2023-04-01', amount: home.amount }] } : a,
    ),
  };
  await loadWorkspace(page, once);
  await page.goto('/#/assets/home');
  await expect(page.getByRole('heading', { level: 1, name: 'Apartment' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Values you entered' }).getByRole('listitem')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Value over time' })).toHaveCount(0);
  await expect(page.getByText(/its history draws here/)).toBeVisible();
});

test('a newer value than the saved ones is a dated record too: the list, change and chart agree with the panel', async ({
  page,
}) => {
  const sample = demoWorkspace();
  const twice = {
    ...sample,
    accounts: sample.accounts.map(a =>
      a.id === 'home'
        ? {
            ...a,
            amount: '200000.00',
            asOf: '2026-10-20',
            share: undefined,
            valuations: [{ date: '2023-10-19', amount: '100000.00' }],
          }
        : a,
    ),
  };
  await loadWorkspace(page, twice);
  await page.goto('/#/assets/home');
  const values = page.getByRole('list', { name: 'Values you entered' }).getByRole('listitem');
  await expect(values).toHaveCount(2);
  await expect(values.first()).toContainText('200,000');
  await expect(values.last()).toContainText('100,000');
  await expect(page.locator('.stat').filter({ hasText: 'Change' })).toContainText('100,000');
  await expect(page.getByRole('heading', { name: 'Value over time' })).toBeVisible();
});

test('the same value on two dates is two records, drawn as a history', async ({ page }) => {
  const sample = demoWorkspace();
  const same = {
    ...sample,
    accounts: sample.accounts.map(a =>
      a.id === 'home'
        ? {
            ...a,
            amount: '150000.00',
            asOf: '2026-10-20',
            valuations: [
              { date: '2025-10-20', amount: '150000.00' },
              { date: '2026-10-20', amount: '150000.00' },
            ],
          }
        : a,
    ),
  };
  await loadWorkspace(page, same);
  await page.goto('/#/assets/home');
  await expect(page.getByRole('list', { name: 'Values you entered' }).getByRole('listitem')).toHaveCount(2);
  await expect(page.getByRole('heading', { name: 'Value over time' })).toBeVisible();
});

test('values that never moved show no change tile, and the line says since when it is the same', async ({ page }) => {
  const sample = demoWorkspace();
  const home = sample.accounts.find(a => a.id === 'home')!;
  const same = {
    ...sample,
    accounts: sample.accounts.map(a =>
      a.id === 'home'
        ? {
            ...a,
            asOf: '2026-09-01',
            valuations: [
              { date: '2026-03-01', amount: home.amount },
              { date: '2026-09-01', amount: home.amount },
            ],
          }
        : a,
    ),
  };
  await loadWorkspace(page, same);
  await page.goto('/#/assets/home');
  await expect(page.getByRole('heading', { level: 1, name: 'Apartment' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Values you entered' }).getByRole('listitem')).toHaveCount(2);
  await expect(page.locator('.stat').filter({ hasText: 'Change' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Value over time' })).toBeVisible();
  await expect(page.getByText(/^The same since Mar 1/)).toBeVisible();
  await expect(page.getByText(/moves in steps/)).toHaveCount(0);
});

test('figure tiles: net worth since last month, and a finished month against usual, as chips', async ({ page }) => {
  await page.goto('/#/assets');
  await expect(page.locator('.stat').filter({ hasText: 'Net worth' }).locator('.stat-trend')).toContainText(
    /since|Same as end of/,
  );
  await page.goto('/#/cash-flow');
  await expect(page.locator('.cash-summary .stat-trend')).toHaveCount(0);
  await page.getByRole('button', { name: 'Previous period' }).first().click();
  await expect(
    page.locator('.cash-summary .stat').filter({ hasText: 'Money out' }).locator('.stat-trend'),
  ).toContainText(/usual/);
});

test('a group with one account doesn’t repeat its amount in the header', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/assets');
  const groups = page.locator('main section.card:has(.group-head)');
  await expect(groups.first()).toBeVisible();
  let single = 0;
  for (const group of await groups.all()) {
    const rows = await group.locator('.account-row').count();
    await expect(group.locator('.group-head .num')).toHaveCount(rows > 1 ? 1 : 0);
    if (rows === 1) single++;
  }
  expect(single).toBeGreaterThan(0);
  await expect(page.locator('main')).not.toContainText('Click one');
});
