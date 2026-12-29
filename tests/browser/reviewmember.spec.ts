// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A household member's contribution review: their own and joint buys at their share, never the admin's, in the card
// as the plan against actual read answers it. A server of its own with sign-in on.

import type { APIRequestContext, Page } from '@playwright/test';

import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { addPerson, ownServer } from './ownserver';
import { fitsWidth } from './setup';

const ADMIN = 'synthetic horse battery';
const MEMBER = 'another synthetic phrase';
let base = '';
let memberId = '';
let stop = () => {};
let store: Awaited<ReturnType<typeof ownServer>>['store'];

type Row = {
  id: string;
  name: string;
  currency?: string;
  actual: string | null;
  due: string;
  status: string;
  reasons: string[];
  buys: { accountId: string; amount: string | null }[];
};
type Actual = { currency: string; monthResult: { actual: string | null; status: string; rows: Row[] } };

test.beforeAll(async ({ playwright }) => {
  const own = await ownServer({ OLVOS_PASSWORD: ADMIN });
  ({ base, stop } = own);
  store = own.store;
  const api = await playwright.request.newContext({ baseURL: base });
  await api.post('/api/auth/login', { data: { password: ADMIN } });
  memberId = await addPerson(api, 'Sam', MEMBER);
  await api.dispose();
});
test.afterAll(() => stop());

const step = (page: Page, name: string) => page.locator('.contribution-review li').filter({ hasText: name });

async function signIn(page: Page, password: string) {
  // A fresh load each time: nothing read under the last sign-in stays in the page.
  await page.goto(`${base}/#/planning/month`);
  await page.reload();
  await page.locator('input[type="password"]').fill(password);
  await page.locator('input[type="password"]').press('Enter');
  // Signed in on Planning; the review itself shows only once there is a plan or an allowance.
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Planning', level: 1 })).toBeVisible();
}

/** Changes accounts' owners as the admin would in Accounts: what the page read, and the account as it is to be. */
async function setOwners(request: APIRequestContext, owners: Record<string, Record<string, number>>) {
  const { demo, accounts } = await (await request.get(`${base}/api/workspace`)).json();
  const change = accounts
    .filter((account: { id: string }) => account.id in owners)
    .map((account: { id: string }) => ({ was: account, now: { ...account, owners: owners[account.id] } }));
  const changed = await request.post(`${base}/api/workspace/change`, { data: { demo, change } });
  expect(changed.ok(), await changed.text()).toBeTruthy();
}

async function planActual(request: APIRequestContext) {
  const answer = await request.post(`${base}/api/plan/actual`, { data: { month: '2026-10', tolerance: 5 } });
  expect(answer.ok()).toBeTruthy();
  return (await answer.json()) as Actual;
}

test('a member’s review counts their own buys whole and joint ones at their share, never the admin’s', async ({
  page,
}) => {
  // The sample's synthetic history is the evidence: its broker shared half and half, its wallet the member's own.
  store.save(demoWorkspace());
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, ADMIN);
  await setOwners(page.request, { ibkr: { admin: 50, [memberId]: 50 }, crypto: { [memberId]: 100 } });
  await page.request.post(`${base}/api/auth/logout`, { data: {} });

  await signIn(page, MEMBER);
  // The member's own plan: their half of the sample's monthly index buy, and the wallet's weekly coin.
  const lines = [
    { name: 'Example index', symbol: 'VOO', accountIds: ['ibkr'], perBuy: 200, every: 'month', day: 1 },
    { name: 'Example coin', symbol: 'BTC', accountIds: ['crypto'], perBuy: 25, every: 'week', day: 1 },
  ];
  const saved = await page.request.post(`${base}/api/plan/save`, { data: { currency: 'USD', lines } });
  expect(saved.ok()).toBeTruthy();
  const answer = await planActual(page.request);
  const row = (name: string) => answer.monthResult.rows.find(item => item.name === name)!;
  expect(answer.currency).toBe('USD');
  // The broker's $400 on the 1st at the member's half; the wallet's three $25 Mondays whole.
  expect(row('Example index')).toMatchObject({ currency: 'USD', actual: '200.00', status: 'on-plan', reasons: [] });
  expect(row('Example index').buys.map(buy => buy.amount)).toEqual(['200.00']);
  expect(row('Example coin')).toMatchObject({ currency: 'USD', actual: '75.00', status: 'on-plan', reasons: [] });
  expect(answer.monthResult).toMatchObject({ actual: '275.00', status: 'on-plan' });

  // The card says what the read says, in the plan's dollars, each line at the same figure as the plan against actual.
  await page.reload();
  const recorded = step(page, 'What was recorded');
  await expect(recorded).toContainText('$275.00 bought so far: On plan (tolerance 5%).');
  const line = (id: string) => page.locator(`.plan-actual-line[data-line="${id}"] summary`);
  await expect(line(row('Example index').id)).toContainText('$200.00 bought, $200.00 due');
  await expect(line(row('Example coin').id)).toContainText('$75.00 bought, $75.00 due');
  await expect(page.locator('.contribution-review')).not.toContainText('$400.00');
  // Hidden amounts: no figure of money left in the review or the lines.
  await page.getByRole('button', { name: 'Hide amounts' }).first().click();
  for (const card of [page.locator('.contribution-review'), page.locator('.plan-actual')]) {
    await expect(card).not.toContainText(/[$€]\s?\d/);
    await expect(card).not.toContainText(/275|200\.00|75\.00/);
  }
  await page.getByRole('button', { name: 'Show amounts' }).first().click();

  // The wallet becomes the admin's alone: its buys, the same coin on the same days, no longer count for the member.
  await page.request.post(`${base}/api/auth/logout`, { data: {} });
  await signIn(page, ADMIN);
  await setOwners(page.request, { crypto: { admin: 100 } });
  // The admin's own plan: the whole monthly index buy, read in the household's view.
  const own = { name: 'Example index', symbol: 'VOO', accountIds: ['ibkr'], perBuy: 400, every: 'month', day: 1 };
  expect(
    (await page.request.post(`${base}/api/plan/save`, { data: { currency: 'USD', lines: [own] } })).ok(),
  ).toBeTruthy();
  const admin = await planActual(page.request);
  expect(admin.monthResult.rows.map(item => [item.name, item.actual, item.status])).toEqual([
    ['Example index', '400.00', 'on-plan'],
  ]);
  await page.reload();
  await expect(recorded).toContainText('$400.00 bought so far: On plan (tolerance 5%).');
  await expect(page.locator('.contribution-review')).not.toContainText('$275.00');

  await page.request.post(`${base}/api/auth/logout`, { data: {} });
  await signIn(page, MEMBER);
  const after = await planActual(page.request);
  const coin = after.monthResult.rows.find(item => item.name === 'Example coin')!;
  expect(coin.actual).toBeNull();
  expect(coin.status).toBe('unknown');
  expect(coin.buys).toEqual([]);
  expect(after.monthResult.actual).toBeNull();
  expect(after.monthResult.rows.find(item => item.name === 'Example index')?.actual).toBe('200.00');
  await expect(recorded).toContainText('Not known for 1 line.');
  await recorded.getByRole('button', { name: 'What is What was recorded?' }).click();
  await expect(page.locator('.info-pop')).toContainText(coin.reasons[0]);
  await page.keyboard.press('Escape');
  await expect(recorded).toHaveAttribute('aria-current', 'step');
  await expect(line(coin.id)).toContainText('$75.00 due');
  await expect(line(coin.id)).not.toContainText('bought');
  await expect(page.locator('.contribution-review')).not.toContainText(/\$(275|400)\.00/);
});

test('hand-kept buys: a joint account’s at the member’s share, the admin’s left out, and the total said unknown', async ({
  page,
}) => {
  // Past the sample, with nothing kept yet: every account here is kept by hand.
  store.save({ ...demoWorkspace(), demo: false, accounts: [], transactions: [] });
  await page.setViewportSize({ width: 390, height: 844 });
  const buy = (request: APIRequestContext, data: Record<string, unknown>) =>
    request.post(`${base}/api/holdings/add`, {
      data: { assetClass: 'Fund', currency: 'EUR', price: 20, date: '2026-10-05', ...data },
    });
  await signIn(page, ADMIN);
  // A pot the admin keeps for both, half each, and one the admin keeps alone holding the member's fund too.
  const joint = await buy(page.request, {
    symbol: 'EXJOINT',
    name: 'Example Joint Fund',
    quantity: 5,
    price: 30,
    date: '2026-10-06',
    pot: { name: 'Example joint pot' },
  });
  expect(joint.ok(), await joint.text()).toBeTruthy();
  const jointId = (await joint.json()).accountId;
  const alone = await buy(page.request, {
    symbol: 'EXKEPT',
    name: 'Example Kept Fund',
    quantity: 3,
    date: '2026-10-07',
    pot: { name: 'Example admin pot' },
  });
  expect(alone.ok(), await alone.text()).toBeTruthy();
  const aloneId = (await alone.json()).accountId;
  await setOwners(page.request, { [jointId]: { admin: 50, [memberId]: 50 } });
  await page.request.post(`${base}/api/auth/logout`, { data: {} });

  await signIn(page, MEMBER);
  const mine = await buy(page.request, { symbol: 'EXKEPT', name: 'Example Kept Fund', quantity: 10 });
  expect(mine.ok(), await mine.text()).toBeTruthy();
  const mineId = (await mine.json()).accountId;
  const lines = [
    { name: 'Example kept', symbol: 'EXKEPT', accountIds: [mineId], perBuy: 200, every: 'month', day: 1 },
    { name: 'Example joint', symbol: 'EXJOINT', accountIds: [jointId], perBuy: 75, every: 'month', day: 1 },
  ];
  // A line can't name the admin's own pot: the member's plan only links accounts the member sees.
  const named = await page.request.post(`${base}/api/plan/save`, {
    data: { currency: 'EUR', lines: [{ ...lines[0], accountIds: [mineId, aloneId] }, lines[1]] },
  });
  expect(named.status()).toBe(400);
  expect((await named.json()).error).toBe('Choose existing accounts for each plan line.');
  expect((await page.request.post(`${base}/api/plan/save`, { data: { currency: 'EUR', lines } })).ok()).toBeTruthy();
  const answer = await planActual(page.request);
  const row = (name: string) => answer.monthResult.rows.find(item => item.name === name)!;
  // The buys found: the member's €200 whole, the joint €150 at half; the admin's €60 nowhere.
  expect(row('Example kept').buys).toEqual([expect.objectContaining({ accountId: mineId, amount: '200.00' })]);
  expect(row('Example joint').buys).toEqual([expect.objectContaining({ accountId: jointId, amount: '75.00' })]);
  // A hand-kept account doesn't prove its buys are all there is: each line and the total stay unknown, never a sum.
  for (const name of ['Example kept', 'Example joint']) {
    expect(row(name)).toMatchObject({ actual: null, status: 'unknown' });
    expect(row(name).reasons).toContain('Account history does not cover this period.');
  }
  expect(answer.monthResult.actual).toBeNull();

  await page.reload();
  const recorded = step(page, 'What was recorded');
  await expect(recorded).toContainText('Not known for 2 lines.');
  await recorded.getByRole('button', { name: 'What is What was recorded?' }).click();
  await expect(page.locator('.info-pop')).toContainText('Account history does not cover this period.');
  await page.keyboard.press('Escape');
  await expect(recorded).toHaveAttribute('aria-current', 'step');
  await expect(page.locator('.contribution-review')).not.toContainText('bought so far');
  // Each line lists the buys found, at the member's share, and none of the admin's.
  const open = async (name: string) => {
    const details = page.locator(`.plan-actual-line[data-line="${row(name).id}"]`);
    await details.locator('summary').click();
    return details;
  };
  const kept = await open('Example kept');
  await expect(kept).toContainText('€200.00');
  await expect(kept).not.toContainText('Example admin pot');
  await expect(kept).not.toContainText('€60.00');
  const shared = await open('Example joint');
  await expect(shared).toContainText('€75.00');
  await expect(shared).not.toContainText('€150.00');
  await page.getByRole('button', { name: 'Hide amounts' }).first().click();
  await expect(page.locator('.plan-actual')).not.toContainText(/€\s?\d/);
  await expect(page.locator('.contribution-review')).not.toContainText(/€\s?\d/);
  expect(await fitsWidth(page)).toBeTruthy();
});
