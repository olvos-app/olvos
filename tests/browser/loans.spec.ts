// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Loans and mortgages: their terms, the equity in what they paid for, and a hand-kept loan's own page.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { accountAction, amounts } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

test('a linked mortgage keeps its recorded balance and survives reload on a private mobile view', async ({ page }) => {
  const workspace = demoWorkspace();
  const originalBalance = workspace.accounts.find(account => account.id === 'loan')!.amount;
  await loadWorkspace(page, workspace);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/#/assets');
  await accountAction(page, 'Home mortgage', 'Edit');
  const editor = page.getByRole('dialog', { name: 'Home mortgage', exact: true });
  await editor.getByRole('checkbox', { name: 'Estimate a repayment schedule' }).check();
  await editor.getByLabel('Original principal', { exact: true }).fill('150000.00');
  await editor.getByLabel('Annual rate (%)', { exact: true }).fill('4');
  await editor.getByLabel('Loan start date', { exact: true }).fill('2020-01-31');
  await editor.getByLabel('Term (months)', { exact: true }).fill('360');
  await editor.getByRole('combobox', { name: 'Linked asset', exact: true }).click();
  const search = page.getByRole('combobox', { name: /^Search linked asset$/i });
  if (await search.isVisible()) await search.fill('Apartment');
  await page.getByRole('option', { name: 'Apartment', exact: true }).click();
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const card = page
    .locator('section.card')
    .filter({ has: page.getByRole('heading', { name: /^Home mortgage, loan estimate/ }) });
  await expect(card.getByText('Linked to Apartment', { exact: true })).toBeVisible();
  await expect(card.getByText('Actual minus expected', { exact: true })).toBeVisible();
  await expect(card.getByRole('group', { name: 'Home mortgage expected balance', exact: true })).toBeVisible();
  const property = page.getByRole('button', { name: /^Apartment\b/ });
  await expect(property).toContainText(/Equity: .*88[.,\s\u00a0\u202f]500/);
  const saved = await (await page.request.get('/api/workspace')).json();
  expect(saved.accounts.find(account => account.id === 'loan').amount).toBe(originalBalance);
  expect(saved.accounts.find(account => account.id === 'loan').loan).toEqual({
    annualRate: 4,
    originalPrincipal: '150000.00',
    startDate: '2020-01-31',
    termMonths: 360,
    frequency: 'monthly',
    linkedAssetId: 'home',
  });
  await page.reload();
  await expect(card.getByText('Linked to Apartment', { exact: true })).toBeVisible();
  await amounts(page, 'Hide');
  await expect(card.getByText('Loan chart hidden while amounts are hidden.')).toBeVisible();
  await expect(page.getByRole('img', { name: /Home mortgage expected balance/ })).toHaveCount(0);
  await expect(property).toContainText(/Equity: .*•••••/);
  expect(await fitsWidth(page)).toBeTruthy();
  await card.getByRole('button', { name: 'Edit terms for Home mortgage' }).click();
  await expect(editor.getByLabel('Original principal', { exact: true })).toHaveValue('150000.00');
  await editor.getByRole('checkbox', { name: 'Estimate a repayment schedule' }).uncheck();
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(card).toHaveCount(0);
  const others = page
    .locator('section.card')
    .filter({ has: page.getByRole('heading', { name: /^(Other debts|Loan estimates)$/ }) });
  await expect(others.getByRole('button', { name: 'Edit terms for Home mortgage' })).toBeVisible();
  await expect(others.getByText('No loan terms yet').first()).toBeVisible();
  await expect(property).not.toContainText('Equity:');
});

for (const how of ['its bank', 'its repayment set up here']) {
  test(`a card known by ${how} is not listed under loan estimates without terms`, async ({ page }) => {
    const workspace = demoWorkspace();
    const card = workspace.accounts.find(account => account.id === 'card')!;
    Object.assign(
      card,
      how === 'its bank' ? { type: 'credit_card' } : { paidFrom: workspace.accounts.find(a => a.kind === 'Cash')!.id },
    );
    await loadWorkspace(page, workspace);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#/assets');
    await page.reload();
    const loans = page
      .locator('section.card')
      .filter({ has: page.getByRole('heading', { name: /^(Other debts|Loan estimates)$/ }) });
    await expect(loans.getByRole('button', { name: 'Edit terms for Home mortgage' })).toBeVisible();
    await expect(loans.getByRole('button', { name: 'Edit terms for Credit card' })).toHaveCount(0);
  });
}

test('a loan with a repayment day and no terms yet stays listed, as does one its bank calls a loan', async ({
  page,
}) => {
  const workspace = demoWorkspace();
  const loan = workspace.accounts.find(account => account.id === 'loan')!;
  Object.assign(loan, { repaymentDay: 1, type: 'loan' });
  await loadWorkspace(page, workspace);
  await page.goto('/#/assets');
  const loans = page
    .locator('section.card')
    .filter({ has: page.getByRole('heading', { name: /^(Other debts|Loan estimates)$/ }) });
  await expect(loans.getByRole('button', { name: 'Edit terms for Home mortgage' })).toBeVisible();
});

test('Edit terms opens on the loan terms, ticked, with the first term focused, not the balance', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/assets');
  await page.getByRole('button', { name: 'Edit terms for Home mortgage' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('checkbox', { name: 'Estimate a repayment schedule' })).toBeChecked();
  await expect(dialog.getByLabel('Original principal', { exact: true })).toBeFocused();
});

test('a hand-kept loan’s page says what is owed, as a positive amount', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/assets/loan');
  const answer = page.locator('.stats > .stat-answer');
  await expect(answer).toContainText('Owed now');
  await expect(answer).toContainText('€96,500.00');
  await expect(answer).not.toContainText('-€');
  await expect(page.getByRole('button', { name: 'Update balance' }).filter({ visible: true })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Balances recorded' })).not.toContainText('-€');
});
