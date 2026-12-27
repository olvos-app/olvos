// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A jointly held source shows your share everywhere on its page: headline, positions and quantities.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { choose } from './controls';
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

test('a source you own half of shows half its positions, and says so', async ({ page }) => {
  const workspace = demoWorkspace();
  const broker = workspace.accounts.find(account => account.id === 'ibkr')!;
  broker.share = 50;
  await loadWorkspace(page, workspace);

  await page.goto('/#/investments/ibkr');
  await expect(page.getByRole('heading', { name: 'Long-term portfolio', level: 1 })).toBeVisible();
  await expect(page.getByText('amounts and quantities are your 50% share')).toBeVisible();

  await choose(page, 'Source sections', 'Open positions');
  // The sample broker holds 22 Apple shares; half of them are yours.
  const apple = page.locator('.positions-table tbody tr').filter({ hasText: 'Apple' });
  await expect(apple).toBeVisible();
  await expect(apple.locator('td').nth(1)).toHaveText('11');
});

test('totals from a part-owned account say they count your share, while its payments are listed in full', async ({
  page,
}) => {
  const workspace = (share?: number) =>
    page.request.post('/api/workspace', {
      data: {
        version: 1,
        demo: false,
        accounts: [manual('everyday', 'Everyday', 'Cash', '250.00', share ? { share } : {})],
        transactions: [
          {
            id: 't1',
            accountId: 'everyday',
            date: '2026-10-10',
            description: 'Market',
            amount: '100.00',
            kind: 'Expense',
            category: 'Groceries',
          },
        ],
      },
    });
  const about = page.getByRole('button', { name: 'What is Money out, your share?' });
  expect((await workspace()).ok()).toBeTruthy();
  await page.goto('/#/cash-flow');
  await expect(page.getByText('Money out', { exact: true }).first()).toBeVisible();
  await expect(about).toHaveCount(0);
  expect((await workspace(50)).ok()).toBeTruthy();
  await page.reload();
  // The total says it's a share where it stands, and its tip says why the rows add up to more.
  await expect(page.getByText('Money out, your share', { exact: true })).toBeVisible();
  await about.click();
  await expect(page.getByText('Shared accounts count at your share. Their payments are listed in full.')).toBeVisible();
});
