// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// An overdrawn account shows nothing held and, beside it, its overdraft as a debt: never as a card to repay.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { loadWorkspace } from './setup';

test('an overdraft is listed with the debts, and cash looks ahead from below zero', async ({ page }) => {
  const workspace = demoWorkspace();
  const everyday = workspace.accounts.find(a => a.name === 'Everyday account')!;
  everyday.amount = '0.00';
  const { source: _source, ...rest } = everyday as typeof everyday & { source?: unknown };
  workspace.accounts.push({
    ...rest,
    id: 'overdraft',
    name: 'Everyday account overdraft',
    kind: 'Debt',
    type: 'overdraft',
    overdraftOf: everyday.id,
    amount: '250.00',
  } as never);
  await loadWorkspace(page, workspace);

  await page.goto('/#/assets');
  const main = page.locator('main');
  const row = main.locator('a, button, li, tr').filter({ hasText: 'Everyday account overdraft' }).last();
  await expect(row).toContainText('-€250.00');

  // The forecast starts from what all cash holds, less the overdraft: €250 less than without it.
  const start = () =>
    page.evaluate(async () => {
      const answer = await fetch('/api/forecast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currency: 'EUR', days: 30 }),
      });
      return (await answer.json()).start;
    });
  const below = await start();
  // Nothing a card or loan has is asked of it.
  await page.goto('/#/assets/overdraft');
  await expect(main.getByRole('heading', { name: 'Everyday account overdraft' })).toBeVisible();
  await expect(main).not.toContainText('No loan terms yet');

  workspace.accounts.at(-1)!.amount = '0.00';
  await loadWorkspace(page, workspace);
  expect((await start()) - below).toBeCloseTo(250);
  await page.goto('/#/assets');
  await page.reload();
  await expect(main).toContainText('Everyday account');
  await expect(main, 'once paid back it isn’t listed').not.toContainText('Everyday account overdraft');
});
