// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Planned transfers: an account that would fall short offers one, the lines move on its day, and it can be removed.
import { expect, test } from './clock';
import { chooseView } from './controls';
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

test('a transfer planned for an account that falls short covers it; nothing is moved, and it can be taken back', async ({
  page,
}) => {
  await loadWorkspace(page, {
    version: 1,
    demo: false,
    accounts: [
      manual('everyday', 'Everyday', 'Cash', '250.00'),
      manual('savings', 'Savings', 'Cash', '5000.00'),
      manual('broker', 'Broker', 'Investments', '9000.00'),
      manual('card', 'Credit card', 'Debt', '300.00', { repaymentDay: 25, paidFrom: 'everyday' }),
    ],
    // One old purchase, so the page has something to show.
    transactions: [
      {
        id: 't1',
        accountId: 'savings',
        date: '2026-09-12',
        description: 'Market',
        amount: '10.00',
        kind: 'Expense',
        category: 'Groceries',
      },
    ],
  });
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Coming up');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Cash forecast' }) });
  const part = card.getByRole('region', { name: 'Account by account' });
  const everyday = part.getByRole('listitem').filter({ hasText: 'Everyday' });
  const savings = part.getByRole('listitem').filter({ hasText: 'Savings' });
  const planned = card.getByRole('region', { name: 'Planned transfers' });
  await expect(planned).toContainText('None planned.');
  await expect(everyday.getByRole('status')).toContainText('it is short by €50.00.');

  await everyday.getByRole('button', { name: 'Plan a transfer to cover it' }).click();
  const dialog = page.getByRole('dialog', { name: 'Plan a transfer' });
  await expect(dialog).toContainText('Olvos never moves money');
  await expect(dialog.getByRole('combobox', { name: 'To', exact: true })).toContainText('Everyday');
  await expect(dialog.getByRole('combobox', { name: 'From', exact: true })).toContainText('Savings');
  await expect(dialog.getByLabel('On', { exact: true })).toHaveValue('2026-10-25');
  await expect(dialog.getByLabel('Amount (EUR)')).toHaveValue('50.00');
  await dialog.getByRole('combobox', { name: 'From', exact: true }).click();
  await page.getByRole('option', { name: 'Everyday' }).click();
  await dialog.getByRole('button', { name: 'Plan it' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Choose two different accounts.');
  await dialog.getByRole('combobox', { name: 'From', exact: true }).click();
  await page.getByRole('option', { name: 'Savings' }).click();
  await dialog.getByLabel('Amount (EUR)').fill('120,00');
  await dialog.getByLabel('On', { exact: true }).fill('2026-10-24');
  await dialog.getByLabel(/Note/).fill('For the card');
  await dialog.getByRole('button', { name: 'Plan it' }).click();
  await expect(dialog).toHaveCount(0);

  const rows = planned.getByRole('listitem');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Oct 24');
  await expect(rows.first()).toContainText('€120.00');
  await expect(rows.first()).toContainText(/Savings\s*Everyday/);
  await expect(rows.first()).toContainText('For the card');
  await expect(everyday).toContainText('€300.00 of card repayments, €120.00 moved in');
  await expect(savings).toContainText('€120.00 moved out');
  await expect(part.getByRole('status')).toHaveCount(0);
  await expect(card.getByText('Starts from €5,250.00')).toBeVisible();

  // One beyond these weeks, out of reachable cash: listed, and said not to count yet.
  await planned.getByRole('button', { name: 'Plan a transfer', exact: true }).click();
  await dialog.getByRole('combobox', { name: 'To', exact: true }).click();
  await page.getByRole('option', { name: 'Broker' }).click();
  await dialog.getByLabel('On', { exact: true }).fill('2027-02-01');
  await dialog.getByLabel('Amount (EUR)').fill('1000');
  await dialog.getByRole('button', { name: 'Plan it' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('after these weeks, so not counted yet');
  const workspace = await (await page.request.get('/api/workspace')).json();
  expect(workspace.accounts.map((a: { amount: string }) => a.amount)).toEqual([
    '250.00',
    '5000.00',
    '9000.00',
    '300.00',
  ]);

  await planned.getByRole('button', { name: 'Remove the transfer planned for Oct 24' }).click();
  await planned.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(everyday.getByRole('status')).toContainText('it is short by €50.00.');
});

test('with nothing regular to forecast yet, a first transfer can still be planned, and starts the forecast', async ({
  page,
}) => {
  await loadWorkspace(page, {
    version: 1,
    demo: false,
    accounts: [manual('everyday', 'Everyday', 'Cash', '250.00'), manual('broker', 'Broker', 'Investments', '9000.00')],
    // Too long ago to say anything about usual spending.
    transactions: [
      {
        id: 't1',
        accountId: 'everyday',
        date: '2025-01-10',
        description: 'Market',
        amount: '10.00',
        kind: 'Expense',
        category: 'Groceries',
      },
    ],
  });
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Coming up');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Cash forecast' }) });
  await expect(card).toContainText('A forecast needs a cash balance and some regular income, bills or usual spending.');
  await card.getByRole('button', { name: 'Plan a transfer', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Plan a transfer' });
  await expect(dialog.getByRole('combobox', { name: 'From', exact: true })).toContainText('Everyday');
  await expect(dialog.getByRole('combobox', { name: 'To', exact: true })).toContainText('Broker');
  await dialog.getByLabel('Amount (EUR)').fill('100');
  await dialog.getByRole('button', { name: 'Plan it' }).click();
  await expect(dialog).toHaveCount(0);
  // Planned for today, it counts today: cash ends 100 lower.
  await expect(card.getByText('Starts from €250.00')).toBeVisible();
  await expect(card.getByRole('region', { name: 'Planned transfers' }).getByRole('listitem')).toHaveCount(1);
  await expect(card).toContainText('€150.00');
});

test('the offered transfer covers a part-owned account in full; with no second account there is no offer', async ({
  page,
}) => {
  const workspace = (accounts: unknown[]) =>
    page.request.post('/api/workspace', {
      data: {
        version: 1,
        demo: false,
        accounts,
        transactions: [
          {
            id: 't1',
            accountId: 'everyday',
            date: '2025-01-10',
            description: 'Market',
            amount: '10.00',
            kind: 'Expense',
            category: 'Groceries',
          },
        ],
      },
    });
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Cash forecast' }) });
  const everyday = card
    .getByRole('region', { name: 'Account by account' })
    .getByRole('listitem')
    .filter({ hasText: 'Everyday' });
  // Only a bank account and a card: nothing a transfer could come from, so none is offered.
  expect(
    (
      await workspace([
        manual('everyday', 'Everyday', 'Cash', '250.00'),
        manual('card', 'Credit card', 'Debt', '300.00', { repaymentDay: 25, paidFrom: 'everyday' }),
      ])
    ).ok(),
  ).toBeTruthy();
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Coming up');
  await expect(everyday.getByRole('status')).toContainText('it is short by €50.00.');
  await expect(card.getByRole('button', { name: /Plan a transfer/ })).toHaveCount(0);

  // Half is yours: 125 against the card's 300 leaves 175 missing, so a transfer of 349.99 (half rounds to 175).
  expect(
    (
      await workspace([
        manual('everyday', 'Everyday', 'Cash', '250.00', { share: 50 }),
        manual('savings', 'Savings', 'Cash', '5000.00'),
        manual('card', 'Credit card', 'Debt', '300.00', { repaymentDay: 25, paidFrom: 'everyday' }),
      ])
    ).ok(),
  ).toBeTruthy();
  await page.reload();
  await chooseView(page, 'Coming up');
  await expect(everyday.getByRole('status')).toContainText('it is short by €175.00.');
  await everyday.getByRole('button', { name: 'Plan a transfer to cover it' }).click();
  const dialog = page.getByRole('dialog', { name: 'Plan a transfer' });
  await expect(dialog.getByLabel('Amount (EUR)')).toHaveValue('349.99');
  await dialog.getByRole('button', { name: 'Plan it' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(everyday).toContainText('€175.00 moved in');
  await expect(everyday.getByRole('status')).toHaveCount(0);
});
