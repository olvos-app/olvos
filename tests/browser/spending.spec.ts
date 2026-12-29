// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Recurring payments, compared with usual, and the cash forecast.
import { expect, test } from './clock';
import { accountAction, chooseView } from './controls';
import { fitsWidth } from './setup';

test('spending insights: recurring payments with price changes, and categories against usual', async ({ page }) => {
  const today = new Date();
  const month = (offset: number, day: number) => {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - offset, day));
    return d.toISOString().slice(0, 10);
  };
  const transactions = [3, 2, 1, 0].flatMap(offset => [
    {
      id: `s${offset}`,
      date: month(offset, 1),
      description: 'NORVIK STREAM',
      amount: offset ? '9.99' : '11.99',
      category: 'Subscriptions',
    },
    {
      id: `g${offset}`,
      date: month(offset, 1),
      description: 'QORVEX MARKET',
      amount: offset ? '50.00' : '150.00',
      category: 'Groceries',
    },
  ]);
  const account = {
    id: 'bank',
    name: 'Everyday',
    institution: 'Example Bank',
    kind: 'Cash',
    currency: 'EUR',
    amount: '500.00',
    asOf: month(0, 1),
    fx: '1',
    fxDate: month(0, 1),
  };
  const saved = await page.request.post(`/api/workspace`, {
    data: {
      version: 1,
      demo: false,
      accounts: [account],
      transactions: transactions.map(t => ({ ...t, accountId: 'bank', kind: 'Expense' })),
    },
  });
  expect(saved.ok()).toBeTruthy();

  await page.goto('/#/cash-flow');
  const recurring = page.locator('section', { has: page.getByRole('heading', { name: 'Recurring payments' }) });
  await expect(recurring.getByRole('button', { name: 'Manage Norvik Stream' })).toBeVisible();
  await expect(recurring.getByText(/up 20%/)).toBeVisible();
  await expect(recurring.getByText(/About .* a month/)).toBeVisible();

  const usual = page.locator('section', { has: page.getByRole('heading', { name: 'Compared with usual' }) });
  await expect(usual.getByText(/more than usual/)).toBeVisible();
  await usual.getByRole('button', { name: /Groceries/ }).click();
  await expect(page.getByRole('button', { name: 'Show all categories, not only Groceries' })).toBeVisible();
});

test('recurring: correct a detection, add one by hand, and see what is due', async ({ page }) => {
  const account = {
    id: 'bank',
    name: 'Everyday',
    institution: 'Example Bank',
    kind: 'Cash',
    currency: 'EUR',
    amount: '500.00',
    asOf: '2026-10-20',
    fx: '1',
    fxDate: '2026-10-20',
  };
  const months = [4, 3, 2, 1, 0];
  const date = (back: number) => new Date(Date.now() - (5 + back * 30) * 86_400_000).toISOString().slice(0, 10);
  const rows = months.map(m => ({
    id: `r${m}`,
    accountId: 'bank',
    date: date(m),
    description: 'VELDA GYM',
    amount: '25.00',
    kind: 'Expense',
    category: 'Subscriptions',
  }));
  const saved = await page.request.post(`/api/workspace`, {
    data: { version: 1, demo: false, accounts: [account], transactions: rows },
  });
  expect(saved.ok()).toBeTruthy();
  await page.goto('/#/cash-flow');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Recurring payments' }) });

  await card.getByRole('button', { name: 'Add' }).click();
  const add = page.getByRole('dialog', { name: 'Add a recurring payment' });
  await add.getByLabel('Name').fill('Harbour Rent');
  await add.getByLabel(/Amount/).fill('800');
  await add.getByRole('button', { name: 'Add' }).click();
  await expect(card.getByText('Harbour Rent').first()).toBeVisible();
  await expect(card.getByText(/2 payments/)).toBeVisible();
  await expect(card.getByText(/due in 30 days/)).toHaveCount(0);

  await card.getByRole('button', { name: 'Manage Velda Gym' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'No, hide it' }).click();
  await expect(card.getByRole('button', { name: 'Manage Velda Gym' })).toHaveCount(0);
  await card.getByText('1 hidden').click();
  await card.getByRole('button', { name: 'Restore' }).click();
  await expect(card.getByRole('button', { name: 'Manage Velda Gym' })).toBeVisible();
});

test('cash forecast: the day it runs short, its lowest point, a warning, and what it assumes', async ({ page }) => {
  const account = {
    id: 'bank',
    name: 'Everyday',
    institution: 'Example Bank',
    kind: 'Cash',
    currency: 'EUR',
    amount: '300.00',
    asOf: '2026-10-20',
    fx: '1',
    fxDate: '2026-10-20',
  };
  const day = (back: number) => new Date(Date.now() - (5 + back * 30) * 86_400_000).toISOString().slice(0, 10);
  const rows = [4, 3, 2, 1, 0].map(m => ({
    id: `f${m}`,
    accountId: 'bank',
    date: day(m),
    description: 'VELDA RENT',
    amount: '900.00',
    kind: 'Expense',
    category: 'Housing',
  }));
  const saved = await page.request.post(`/api/workspace`, {
    data: { version: 1, demo: false, accounts: [account], transactions: rows },
  });
  expect(saved.ok()).toBeTruthy();
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Coming up');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Cash forecast' }) });
  // Rent takes more than is held, so the first day short leads and the lowest point is said under it.
  const lead = card.locator('.stat-answer');
  await expect(lead.getByText('Below zero from', { exact: true })).toBeVisible();
  await expect(lead).toContainText(/At its lowest -€[\d,.]+ on \w+ \d+/);
  await expect(card.getByRole('alert')).toContainText('below zero');
  await expect(card.getByText(/One-off income isn’t counted/)).toHaveCount(0);
  await card.getByRole('button', { name: 'What is Cash forecast figures?' }).click();
  await expect(page.getByText(/One-off income isn’t counted/)).toBeVisible();
  await page.keyboard.press('Escape');
  const runway = page.locator('section', { has: page.getByRole('heading', { name: 'Cash runway' }) });
  await expect(runway.getByRole('img', { name: /of usual spending, on a scale to a year/ })).toBeVisible();
  await card.getByRole('button', { name: '90 days' }).click();
  await expect(card.getByText(/^By Jan \d+/)).toBeVisible();
});

test('cash forecast: income taken as regular by mistake can be left out, and counted again', async ({ page }) => {
  const account = {
    id: 'bank',
    name: 'Everyday',
    institution: 'Example Bank',
    kind: 'Cash',
    currency: 'EUR',
    amount: '1000.00',
    asOf: '2026-10-20',
    fx: '1',
    fxDate: '2026-10-20',
  };
  const day = (back: number) => new Date(Date.now() - (5 + back * 30) * 86_400_000).toISOString().slice(0, 10);
  const rows = [4, 3, 2, 1, 0].flatMap(m => [
    {
      id: `p${m}`,
      accountId: 'bank',
      date: day(m),
      description: 'ZENTRA PAYROLL',
      amount: '2000.00',
      kind: 'Income',
      category: 'Salary',
    },
    {
      id: `s${m}`,
      accountId: 'bank',
      date: day(m),
      description: 'VELDA SHOP',
      amount: '300.00',
      kind: 'Expense',
      category: 'Groceries',
    },
  ]);
  expect(
    (
      await page.request.post(`/api/workspace`, {
        data: { version: 1, demo: false, accounts: [account], transactions: rows },
      })
    ).ok(),
  ).toBeTruthy();
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Coming up');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Cash forecast' }) });
  await expect(card.getByText(/\+€2,000(\.00)? income/)).toBeVisible();
  await card.getByText('Regular income it counts', { exact: true }).click();
  await card.getByRole('button', { name: 'Not regular', exact: true }).click();
  await expect(card.getByText(/\+€0(\.00)? income/)).toBeVisible();
  await expect(card.getByText(/not counted/)).toBeVisible();
  await card.getByRole('button', { name: 'Count it again', exact: true }).click();
  await expect(card.getByText(/\+€2,000(\.00)? income/)).toBeVisible();
});

test('cash forecast: a card’s repayment day, unknown until set, then counted on that day', async ({ page }) => {
  const account = (id: string, name: string, kind: string, amount: string) => ({
    id,
    name,
    institution: 'Example Bank',
    kind,
    currency: 'EUR',
    amount,
    asOf: '2026-10-19',
    fx: '1',
    fxDate: '2026-10-19',
  });
  // The test clock is 20 October 2026: five months of card spending before it.
  const day = (back: number) => `2026-${String(9 - back).padStart(2, '0')}-12`;
  const rows = [4, 3, 2, 1, 0].flatMap(m => [
    {
      id: `p${m}`,
      accountId: 'bank',
      date: day(m),
      description: 'ZENTRA PAYROLL',
      amount: '2000.00',
      kind: 'Income',
      category: 'Salary',
    },
    {
      id: `c${m}`,
      accountId: 'card',
      date: day(m),
      description: 'VELDA SHOP',
      amount: '400.00',
      kind: 'Expense',
      category: 'Groceries',
    },
  ]);
  const accounts = [account('bank', 'Everyday', 'Cash', '1000.00'), account('card', 'Orbit card', 'Debt', '350.00')];
  expect(
    (
      await page.request.post(`/api/workspace`, {
        data: { version: 1, demo: false, accounts, transactions: rows },
      })
    ).ok(),
  ).toBeTruthy();
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Coming up');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Cash forecast' }) });
  await card.getByText('Card repayments it counts', { exact: true }).click();
  await expect(card.getByText(/Orbit card, repayment day unknown/)).toBeVisible();

  await page.goto('/#/assets');
  await accountAction(page, 'Orbit card', 'Edit');
  await page.getByText('More options', { exact: true }).click();
  await page.getByLabel(/Repayment day/).fill('25');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.goto('/#/cash-flow');
  await card.getByText('Card repayments it counts', { exact: true }).click();
  await expect(
    card.getByText(/Orbit card, day 25, as set on the card\. Next: €350(\.00)? on .*, the whole balance\./),
  ).toBeVisible();
});

test('a one-word payment name gives two letters, like any other name', async ({ page }) => {
  await page.goto('/#/cash-flow');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Recurring payments' }) });
  const row = card.locator('.list-row, li').filter({ hasText: 'Electricity' }).first();
  await expect(row.getByText('EL', { exact: true })).toBeVisible();
  await expect(card.getByText('ELEC', { exact: true })).toHaveCount(0);
});

test('a recurring payment opens from anywhere on its row', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/cash-flow');
  const row = page.locator('.recurring-row:not(.held-shape *)').first();
  await row.scrollIntoViewIfNeeded();
  const name = (await row.locator('strong').first().textContent())!.trim();
  const box = (await row.boundingBox())!;
  // A finger where a finger can be, on the name rather than the pencil.
  const touch = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
  if (touch) await page.touchscreen.tap(box.x + 60, box.y + box.height / 2);
  else await page.mouse.click(box.x + 60, box.y + box.height / 2);
  await expect(page.getByRole('dialog')).toContainText(name);
});

for (const width of [1280, 390]) {
  test(`spending with no exchange rate shows as not known at ${width}px, never as nothing spent`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/api/spending', async route => {
      const json = await (await route.fetch()).json();
      json.changes = {
        ...json.changes,
        soFar: true,
        unit: 'month',
        compared: [{ from: '2026-09-01', to: '2026-09-30' }],
        total: null,
        usual: 60,
        unconverted: 1,
        categories: [
          { name: 'Groceries', current: 90, usual: 40, change: 50 },
          { name: 'Eating out', current: null, usual: 20, change: null },
        ],
      };
      json.recurring.unconverted = 2;
      await route.fulfill({ json });
    });
    await page.route('**/api/spending/months', async route => {
      const json = await (await route.fetch()).json();
      const values = json.months.map((_: string, i: number) => (i === json.months.length - 2 ? null : 20));
      json.categories = [{ name: 'Eating out', values, total: null }];
      await route.fulfill({ json: { ...json, unconverted: 1 } });
    });
    await page.goto('/#/cash-flow');
    const usual = page.locator('section', { has: page.getByRole('heading', { name: 'Compared with usual' }) });
    await expect(
      usual.getByText('1 payment has no exchange rate, so its category can’t be compared with usual.'),
    ).toBeVisible();
    await expect(usual.locator('.usual-summary')).toHaveCount(0);
    await expect(usual.getByRole('button', { name: /Eating out/ })).toContainText('not known');
    await expect(usual.getByRole('button', { name: /Eating out/ })).toContainText('—');
    await expect(usual.getByRole('button', { name: /Groceries/ })).toContainText('50');
    const recurring = page.locator('section', { has: page.getByRole('heading', { name: 'Recurring payments' }) });
    await expect(recurring.getByText('2 bills are in a currency with no exchange rate, so left out.')).toBeVisible();
    expect(await fitsWidth(page)).toBe(true);
    await chooseView(page, 'Trends');
    const trends = page.locator('.card').filter({ hasText: 'Categories over time' });
    await expect(trends.getByText('1 payment has no exchange rate, so its month isn’t known.')).toBeVisible();
    await expect(trends.getByRole('button', { name: /Eating out/ })).toContainText('—');
    expect(await fitsWidth(page)).toBe(true);
  });
}
