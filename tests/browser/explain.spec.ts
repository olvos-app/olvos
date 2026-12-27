// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Pressing a headline figure opens what it is made of: each account at your share, how its value is known, and what is
// left out. Its total is the figure pressed.
import { expect, test } from './clock';
import { chooseView } from './controls';
import { loadWorkspace } from './setup';

const account = (id: string, kind: string, amount: string, extra = {}) => ({
  id,
  name: `Sample ${id}`,
  institution: 'Manual valuation',
  kind,
  currency: 'EUR',
  amount,
  fx: '1',
  asOf: '2026-10-01',
  fxDate: '2026-10-01',
  ...extra,
});
const row = (id: string, accountId: string, kind: string, amount: string, date: string, extra = {}) => ({
  id,
  accountId,
  date,
  description: `Sample ${id}`,
  amount,
  kind,
  category: kind === 'Transfer' ? 'Internal transfer' : kind === 'Income' ? 'Salary' : 'Housing',
  ...extra,
});

test.beforeEach(async ({ page }) => {
  await loadWorkspace(page, {
    version: 1,
    demo: false,
    accounts: [
      account('everyday', 'Cash', '2000.00'),
      account('joint', 'Cash', '1000.00', { share: 50 }),
      account('house', 'Property', '300000', { asOf: '2026-01-15' }),
      account('card', 'Debt', '400.00'),
      account('unread', 'Cash', '0.00', { balanceUnknown: true }),
    ],
    transactions: [
      row('pay', 'everyday', 'Income', '3000.00', '2026-10-15'),
      row('rent', 'joint', 'Expense', '1200.00', '2026-10-03'),
      row('move', 'everyday', 'Transfer', '500.00', '2026-10-10'),
    ],
  });
});

test('net worth opens its parts: each account at your share, a value typed long ago, and what is left out', async ({
  page,
}) => {
  await page.goto('/');
  const figure = page.getByRole('button', { name: /what makes up your net worth$/i });
  await figure.click();
  const dialog = page.getByRole('dialog', { name: 'What makes up your net worth' });
  await expect(dialog).toContainText(
    '4 accounts, 1 at your share, 4 valued by hand, 1 not updated lately. 1 left out.',
  );
  const parts = dialog.getByRole('list', { name: 'Accounts' }).getByRole('listitem');
  await expect(parts).toHaveCount(4);
  await expect(parts.filter({ hasText: 'Sample joint' })).toContainText('50% yours');
  await expect(parts.filter({ hasText: 'Sample joint' })).toContainText('€500.00');
  await expect(parts.filter({ hasText: 'Sample house' })).toContainText('not updated since Jan 15');
  await expect(parts.filter({ hasText: 'Sample card' })).toContainText('-€400.00');
  // The total is the figure pressed.
  await expect(dialog.locator('.explain-row.total strong')).toHaveText('€302,100.00');
  await expect(figure).toContainText('€302,100');
  await expect(dialog.getByRole('region', { name: 'Left out' })).toContainText(
    'Sample unreadNo statement has said its balance yet',
  );
});

test('money in, out and kept open their accounts, and say what stays out of them', async ({ page }) => {
  // The suite's date is in October: the page opens on this month.
  await page.goto('/#/cash-flow');
  const out = page.getByRole('button', { name: /what makes up Money out$/i });
  await out.click();
  const dialog = page.getByRole('dialog', { name: 'What makes up Money out' });
  // Its first saved payment is in this period: said as it is, since the days before may have had none.
  await expect(dialog).toContainText('1 account, 1 at your share, 1 whose saved payments start in this period.');
  await expect(dialog.getByRole('list', { name: 'Accounts' }).getByRole('listitem')).toHaveText([
    /Sample joint1 payment, 50% yours, first saved payment Oct 3.*€600\.00/,
  ]);
  await expect(dialog.locator('.explain-row.total strong')).toHaveText('€600.00');
  await expect(dialog.getByRole('region', { name: 'Not in these totals' })).toContainText(
    '1 move between your accounts: neither money in nor out',
  );
  await dialog.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: /what makes up Kept$/i }).click();
  const kept = page.getByRole('dialog', { name: 'What makes up Kept' });
  await expect(kept.locator('.explain-row.total strong')).toHaveText('+€2,400.00');
  await expect(kept.getByRole('list', { name: 'Accounts' }).getByRole('listitem')).toHaveCount(2);
});

test.describe('with the sample workspace', () => {
  test.beforeEach(({ page }) => loadWorkspace(page));

  test('investments value opens its accounts, and its total is the value pressed', async ({ page }) => {
    await page.goto('/#/investments');
    const value = page.getByRole('button', { name: /what makes up your investments$/i });
    // Unavailable until the exchange rates have answered: read the figure once it is an amount.
    await expect(value).toContainText('€');
    const shown = (await value.locator('span').first().textContent())!;
    await value.click();
    const dialog = page.getByRole('dialog', { name: 'What makes up your investments' });
    await expect(dialog.getByRole('list', { name: 'Accounts' }).getByRole('listitem').first()).toBeVisible();
    await expect(dialog.locator('.explain-row.total strong')).toHaveText(shown);
  });

  test('a finished month says what each account usually is, adding up to the usual month', async ({ page }) => {
    await page.goto('/#/cash-flow');
    // September is finished: the page compares it with the three months before.
    await page.getByRole('button', { name: 'Previous period' }).first().click();
    await page.getByRole('button', { name: /what makes up Money out$/i }).click();
    const dialog = page.getByRole('dialog', { name: 'What makes up Money out' });
    const parts = dialog.getByRole('list', { name: 'Accounts' }).getByRole('listitem');
    await expect(parts.first()).toContainText('usually');
    // Each account's usual adds up to the usual the total row names.
    const each = await parts.allTextContents();
    const usual = (text: string) => Number(/usually -?€([\d,.]+)/.exec(text)![1].replace(/,/g, ''));
    const total = (await dialog.locator('.explain-row.total').textContent())!;
    const sum = each.filter(text => text.includes('usually')).reduce((s, text) => s + usual(text), 0);
    expect(Math.abs(sum - usual(total))).toBeLessThan(0.02 * each.length);
  });

  test('the forecast’s lowest point opens how cash gets there, adding up to it', async ({ page }) => {
    await page.goto('/#/cash-flow');
    await chooseView(page, 'Coming up');
    const card = page.locator('section', { has: page.getByRole('heading', { name: 'Cash forecast' }) });
    const low = card.getByRole('button', { name: /how cash gets to its lowest point$/i });
    const shown = (await low.locator('span').first().textContent())!;
    await low.click();
    const dialog = page.getByRole('dialog', { name: 'How cash gets to its lowest point' });
    await expect(dialog.getByRole('listitem').first()).toContainText('Cash today');
    await expect(dialog.locator('.explain-row.total strong')).toHaveText(shown);
  });
});
