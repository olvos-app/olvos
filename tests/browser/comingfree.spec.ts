// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Money coming free: locked accounts with the day or year they open, soonest first, in their own currency.
import type { Page } from '@playwright/test';

import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { loadWorkspace } from './setup';

const manual = (id: string, name: string, kind: string, amount: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  institution: 'Manual',
  kind,
  currency: 'EUR',
  amount,
  fx: '1',
  asOf: '2026-10-20',
  fxDate: '2026-10-20',
  ...extra,
});

test('locked money is listed by when it opens; an exact day can be set on the account', async ({ page }) => {
  await loadWorkspace(page, {
    version: 1,
    demo: false,
    accounts: [
      manual('everyday', 'Everyday', 'Cash', '1000.00'),
      manual('pension', 'Pension', 'Investments', '30000.00', { lockedUntil: 2046 }),
      manual('deposit', 'Term deposit', 'Cash', '5000.00', { lockedUntil: 2026, availableOn: '2026-11-05' }),
      manual('bond', 'Savings bond', 'Cash', '2000.00', { lockedUntil: 2028 }),
      manual('loan', 'Car loan', 'Debt', '900.00', { lockedUntil: 2030 }),
    ],
    transactions: [],
  });
  await page.goto('/#/assets');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Money coming free' }) });
  await expect(card).toContainText('Locked now: €37,000.00');
  await expect(card.getByRole('img', { name: 'From 2026 to 2046: where 3 amounts come free' })).toBeVisible();
  const rows = card.getByRole('listitem');
  // Soonest first: the day when it is known, only the year when it isn't, and never a debt.
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('Nov 5');
  await expect(rows.nth(0)).toContainText('in 16 days');
  await expect(rows.nth(0)).toContainText('Term deposit');
  await expect(rows.nth(0)).toContainText('€5,000.00');
  await expect(rows.nth(1)).toContainText('During 2028');
  await expect(rows.nth(1)).toContainText('in 2 years');
  await expect(rows.nth(1)).toContainText('The day isn’t known, only the year');
  await expect(rows.nth(2)).toContainText('During 2046');
  await expect(rows.nth(2)).toContainText('Pension');
  await expect(page.getByRole('button', { name: /Term deposit.*locked until Nov 5/ }).first()).toBeVisible();
  // Give the bond its exact day: the year follows from it.
  await rows.nth(1).getByRole('button', { name: 'Savings bond' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel(/Can’t be touched until/)).toHaveValue('2028');
  await dialog.getByLabel(/Exact day/).fill('2027-03-15');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(rows.nth(1)).toContainText('Mar 15, 2027');
  await expect(rows.nth(1)).toContainText('in 5 months');
  const kept = (await (await page.request.get('/api/workspace')).json()).accounts.find(
    (a: { id: string }) => a.id === 'bond',
  );
  expect([kept.lockedUntil, kept.availableOn]).toEqual([2027, '2027-03-15']);
});

type Workspace = ReturnType<typeof demoWorkspace>;
type Bond = { name: string; value: string; currency: string };

// The server marks US Treasuries with their maturity (server/markets/treasuries.mjs); one sample holding carries one.
async function withBond(page: Page, change: (workspace: Workspace) => void = () => {}) {
  const workspace = demoWorkspace();
  change(workspace);
  await loadWorkspace(page, workspace);
  const found: { bond: Bond | null } = { bond: null };
  await page.route('**/api/insights', async route => {
    const answer = await route.fetch();
    const body = await answer.json();
    for (const [id, insights] of Object.entries(body.accounts ?? {}) as [
      string,
      { holdings?: Record<string, unknown>[] },
    ][]) {
      const holding = insights.holdings?.[0];
      const account = workspace.accounts.find(a => a.id === id);
      if (!holding || !account || found.bond) continue;
      holding.maturity = '2027-03-31';
      found.bond = { name: String(holding.name), value: String(holding.value), currency: account.currency };
    }
    await route.fulfill({ response: answer, json: body });
  });
  // Read and drawn before a test looks: a bond that must not be listed is also absent while the page still loads.
  const read = page.waitForResponse('**/api/insights');
  await page.goto('/#/assets');
  await (await read).finished();
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  return found;
}
const card = (page: Page) =>
  page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Money coming free' }) });
const money = (amount: number, currency: string) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);

test('a bond that names the day it matures is listed on that day, at today’s value, under the account that holds it', async ({
  page,
}) => {
  const found = await withBond(page);
  await expect(card(page)).toBeVisible();
  const bond = found.bond!;
  const row = card(page).getByRole('listitem').filter({ hasText: bond.name });
  await expect(row).toContainText('Mar 31, 2027');
  await expect(row).toContainText(/Matures, held at /);
  await expect(row).toContainText(money(Number(bond.value), bond.currency));
  // Bonds can be sold any day: they have their own total, not the locked one.
  await expect(card(page)).toContainText('In bonds until they mature:');
  await expect(card(page)).not.toContainText('Locked now:');
});

test('a bond counts the account’s share', async ({ page }) => {
  const halved = await withBond(page, workspace => {
    for (const account of workspace.accounts) if (account.kind === 'Investments') Object.assign(account, { share: 50 });
  });
  await expect(card(page)).toBeVisible();
  const bond = halved.bond!;
  const row = card(page).getByRole('listitem').filter({ hasText: bond.name });
  await expect(row).toContainText(money(Number(bond.value) / 2, bond.currency));
});

test('a bond inside a locked account is not listed apart', async ({ page }) => {
  const locked = await withBond(page, workspace => {
    for (const account of workspace.accounts) {
      if (account.kind === 'Investments') Object.assign(account, { lockedUntil: 2030 });
    }
  });
  await expect(card(page)).toContainText('Locked now:');
  await expect(card(page)).toContainText('During 2030');
  await expect(card(page).getByRole('listitem').filter({ hasText: locked.bond!.name })).toHaveCount(0);
  await expect(card(page)).not.toContainText('In bonds until they mature:');
});
