// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Allocation targets with the monthly plan: where the plan takes the mix, and what stays unknown.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, type Page, test } from './clock';
import { chooseView } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

const plan = (page: Page, lines: object[]) => page.request.post('/api/plan/save', { data: { currency: 'EUR', lines } });

test('the targets card says where the monthly plan takes the mix, and when a line can’t be placed', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  expect((await plan(page, [])).ok()).toBeTruthy();
  await page.goto('/#/investments');
  await chooseView(page, 'Allocation');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Allocation targets' }) });
  await card
    .getByRole('button', { name: /Set targets|Start from/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog', { name: 'Allocation targets' });
  await dialog.getByRole('button', { name: 'Save targets' }).click();
  await expect(dialog).toHaveCount(0);
  const section = card.getByRole('region', { name: 'Your monthly plan' });
  // No plan saved: nothing is said about one.
  await expect(card).toContainText('Investing new money?');
  await expect(section).toHaveCount(0);

  // Everything into crypto every month: the mix leaves the targets, and the plan names where its money goes.
  expect(
    (await plan(page, [{ name: 'Coins', assetClass: 'Crypto', perBuy: 5000, every: 'month', day: 1 }])).ok(),
  ).toBeTruthy();
  await page.reload();
  await expect(section).toContainText(/Takes you more than 5 points off your targets (this month|in \w+ \d{4})/);
  await expect(section).toContainText(
    /the plan’s own split: 100% of each month into Crypto, against a target of \d+%\./,
  );
  await expect(section).toContainText(
    'a month of new money on the plan’s buy dates and minimum trades, if prices stay as they are and nothing is sold.',
  );

  // A line with no asset class can't be placed, so where the plan goes stays unknown, not guessed.
  expect(
    (
      await plan(page, [
        { name: 'Coins', assetClass: 'Crypto', perBuy: 50, every: 'month', day: 1 },
        { name: 'Something', assetClass: null, perBuy: 50, every: 'month', day: 1 },
      ])
    ).ok(),
  ).toBeTruthy();
  await page.reload();
  await expect(section).toContainText(
    '1 plan line can’t be placed in these groups, so where the plan takes you is unknown.',
  );
  // A line buying into an account outside the investments shown (here a bank account) can't be placed either.
  const bank = demoWorkspace().accounts.find((account: { kind: string }) => account.kind === 'Cash');
  expect(
    (
      await plan(page, [
        { name: 'Coins', assetClass: 'Crypto', perBuy: 50, every: 'month', day: 1, accountIds: [bank.id] },
      ])
    ).ok(),
  ).toBeTruthy();
  await page.reload();
  await expect(section).toContainText('1 plan line can’t be placed in these groups');
  await expect.poll(() => fitsWidth(page)).toBe(true);
});

test('a line into an account owned in part counts at your share', async ({ page }) => {
  const workspace = demoWorkspace();
  const crypto = workspace.accounts.find((account: { kind: string }) => account.kind === 'Crypto');
  await loadWorkspace(page, workspace);
  await page.request.post('/api/allocation/save', {
    data: { dimension: 'assetClass', targets: { ETF: 50, Stock: 35, Crypto: 15 } },
  });
  const line = { name: 'Coins', assetClass: 'Crypto', perBuy: 1000, every: 'month', day: 1, accountIds: [crypto.id] };
  expect((await plan(page, [line])).ok()).toBeTruthy();
  await page.goto('/#/investments');
  await chooseView(page, 'Allocation');
  const section = page.getByRole('region', { name: 'Your monthly plan' });
  await expect(section).toContainText('a month of new money');
  const amount = async () =>
    Number((await section.locator('small').innerText()).split(' a month')[0].replace(/[^\d.]/g, ''));
  const whole = await amount();
  expect(whole).toBeGreaterThan(0);
  // Half of the account is someone else's: half of each buy is yours.
  const shared = {
    ...workspace,
    accounts: workspace.accounts.map((a: { id: string }) => (a.id === crypto.id ? { ...a, share: 50 } : a)),
  };
  await loadWorkspace(page, shared);
  await page.reload();
  await expect.poll(amount).toBeCloseTo(whole / 2, 1);
});

test('per holding, a plan line is placed by the holding it buys', async ({ page }) => {
  expect(
    (
      await plan(page, [{ name: 'Sample ETF', symbol: 'VOO', assetClass: 'ETF', perBuy: 400, every: 'month', day: 1 }])
    ).ok(),
  ).toBeTruthy();
  await page.goto('/#/investments');
  await chooseView(page, 'Allocation');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Allocation targets' }) });
  await card.getByRole('combobox').first().click();
  await page.getByRole('option', { name: 'Holding', exact: true }).click();
  await card
    .getByRole('button', { name: /Set targets|Start from/ })
    .first()
    .click();
  await page.getByRole('dialog', { name: 'Allocation targets' }).getByRole('button', { name: 'Save targets' }).click();
  const section = card.getByRole('region', { name: 'Your monthly plan' });
  await expect(section).toContainText(/the plan’s own split: 100% of each month into VOO/);
  await expect(section).not.toContainText('can’t be placed');
});

test('a plan that couldn’t be read says so, with a way to try again', async ({ page }) => {
  await plan(page, []);
  await page.request.post('/api/allocation/save', {
    data: { dimension: 'assetClass', targets: { ETF: 60, Stock: 40 } },
  });
  let fail = true;
  await page.route('**/api/plan?**', route => (fail ? route.fulfill({ status: 500, body: '{}' }) : route.fallback()));
  await page.route('**/api/plan', route => (fail ? route.fulfill({ status: 500, body: '{}' }) : route.fallback()));
  await page.goto('/#/investments');
  await chooseView(page, 'Allocation');
  const section = page.getByRole('region', { name: 'Your monthly plan' });
  await expect(section).toContainText('Couldn’t load your monthly plan.');
  fail = false;
  await section.getByRole('button', { name: 'Try again' }).click();
  // With no plan saved, once read there is nothing to say.
  await expect(section).toHaveCount(0);
});

test('a holding with no exchange rate leaves the mix unknown: no weights, no buys, no plan path', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.request.post('/api/allocation/save', {
    data: { dimension: 'assetClass', targets: { ETF: 60, Stock: 30, Crypto: 10 } },
  });
  expect(
    (await plan(page, [{ name: 'Coins', assetClass: 'Crypto', perBuy: 500, every: 'month', day: 1 }])).ok(),
  ).toBeTruthy();
  // The sample's dollar accounts lose their rate: what's left must not read as the whole mix.
  await page.route('**/api/fx', async route => {
    const response = await route.fetch();
    const body = await response.json();
    delete body.rates.USD;
    await route.fulfill({ response, json: body });
  });
  await page.goto('/#/investments');
  await chooseView(page, 'Allocation');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Allocation targets' }) });
  // The accounts with no rate are named, and what waits on them is said.
  await expect(card.getByRole('status')).toContainText(/No exchange rate for .*Long-term portfolio/);
  await expect(card).toContainText('Drift and buy or sell amounts show once these are known.');
  await expect(card.getByRole('region', { name: 'Your monthly plan' })).toHaveCount(0);
  await expect(card).not.toContainText(/Buy |Sell /);
  // Per holding too.
  await card.getByRole('combobox').first().click();
  await page.getByRole('option', { name: 'Holding', exact: true }).click();
  await expect(card).toContainText('Drift and buy or sell amounts show once these are known.');
});

test('an account whose positions all lack a rate keeps the mix unknown, though its balance is known', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.request.post('/api/allocation/save', {
    data: { dimension: 'assetClass', targets: { ETF: 60, Stock: 30, Crypto: 10 } },
  });
  // The server lists no holdings for the account (each position's currency has no rate) and counts them as unvalued.
  let emptied = '';
  await page.route('**/api/insights*', async route => {
    const response = await route.fetch();
    const body = await response.json();
    const [id, account] =
      Object.entries(body.accounts as Record<string, { holdings: unknown[]; unvalued?: number }>).find(
        ([, a]) => a.holdings.length > 0,
      ) ?? [];
    if (account) {
      emptied = id!;
      account.unvalued = account.holdings.length;
      account.holdings = [];
    }
    await route.fulfill({ response, json: body });
  });
  await page.goto('/#/investments');
  await chooseView(page, 'Allocation');
  expect(emptied).not.toBe('');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Allocation targets' }) });
  // The account whose holdings can't be valued is named, and what waits on it is said.
  await expect(card.getByRole('status')).toContainText(/Value not known: .+\./);
  await expect(card).toContainText('Drift and buy or sell amounts show once these are known.');
  await expect(card).not.toContainText(/Buy |Sell /);
});

test('the plan is compared with targets only when everything held has a value', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const workspace = demoWorkspace();
  await loadWorkspace(page, workspace);
  await page.request.post('/api/allocation/save', {
    data: { dimension: 'assetClass', targets: { ETF: 50, Stock: 35, Crypto: 15 } },
  });
  expect(
    (await plan(page, [{ name: 'Funds', assetClass: 'ETF', perBuy: 300, every: 'month', day: 1 }])).ok(),
  ).toBeTruthy();
  let noRate = false;
  await page.route('**/api/insights', async route => {
    const data = await (await route.fetch()).json();
    if (noRate) {
      const account = Object.values(data.accounts).find(
        (
          a,
        ): a is {
          holdings: { value: string | null; invested: string | null; pnl: string | null }[];
          unvalued?: number;
        } => Boolean((a as { holdings?: unknown[] }).holdings?.length),
      )!;
      // Every listed holding keeps its value; only the account's count of positions it couldn't value says so, as for
      // a position with no rate that has no row of its own.
      account.unvalued = (account.unvalued ?? 0) + 1;
    }
    await route.fulfill({ json: data });
  });
  await page.goto('/#/planning/month');
  await expect(page.getByRole('heading', { name: 'Against your targets' })).toBeVisible();
  await expect(page.getByText('Not compared with your targets')).toHaveCount(0);
  noRate = true;
  await page.reload();
  await expect(page.getByText('Not compared with your targets: something you hold has no value today.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Against your targets' })).toHaveCount(0);
  expect(await fitsWidth(page)).toBeTruthy();
});
