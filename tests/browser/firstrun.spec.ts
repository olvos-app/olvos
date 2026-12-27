// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// First run as a task: from an empty workspace, each persona reaches a useful overview figure within a budget of
// actions. Every click, choice and typed field counts as one action; waiting and checking don't.
import { expect, test } from './clock';
import { EMPTY, fitsWidth, loadWorkspace } from './setup';

/** Actions allowed from the empty welcome screen to the first useful figure on the overview. */
const BUDGET = { beginner: 5, investor: 9, investorBothBrokers: 16, fromFile: 5 };

function actions() {
  let count = 0;
  return {
    act: async (step: Promise<unknown>) => {
      count += 1;
      await step;
    },
    get count() {
      return count;
    },
  };
}

test.beforeEach(async ({ page }) => {
  await loadWorkspace(page, EMPTY);
});

test('a cash-only beginner types in one balance and sees their net worth', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  const welcome = page.getByRole('region', { name: 'Welcome to Olvos' });
  // Each option lists what it brings in, read from the connector manifests.
  await expect(welcome.getByRole('button', { name: /^Connect your bank/ })).toContainText('Transactions');
  await expect(welcome.getByRole('button', { name: /^Connect your investments/ })).toContainText('Holdings');
  await expect(welcome.getByRole('button', { name: /^Connect your investments/ })).not.toContainText('Transactions');
  await expect(welcome.getByRole('button', { name: /^Start from a file/ })).toContainText('Transactions');
  expect(await fitsWidth(page)).toBeTruthy();

  const steps = actions();
  const { act } = steps;
  await act(welcome.getByRole('button', { name: /^Add what isn.t online/ }).click());
  await act(
    page
      .getByRole('dialog', { name: 'What would you like to add?', exact: true })
      .getByRole('button', { name: /^Bank or cash/ })
      .click(),
  );
  const form = page.getByRole('dialog', { name: 'Add bank or cash', exact: true });
  await act(form.getByLabel('Name', { exact: true }).fill('Everyday account'));
  await act(form.getByLabel('Value', { exact: true }).fill('1200'));
  await act(form.getByRole('button', { name: 'Add', exact: true }).click());

  await expect(page.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible();
  await expect(page.locator('.hero-value')).toContainText('1,200');
  expect(steps.count).toBeLessThanOrEqual(BUDGET.beginner);
});

test('a multi-currency investor connects one broker, then adds a second in another currency', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/overview');
  const welcome = page.getByRole('region', { name: 'Welcome to Olvos' });
  const steps = actions();
  const { act } = steps;

  const currency = welcome.getByRole('combobox', { name: 'Reporting currency', exact: true });
  await expect(currency).toBeEnabled();
  await act(currency.click());
  await act(page.getByRole('option', { name: 'USD', exact: true }).click());

  // The first broker, connected read-only (a synthetic provider in the test server).
  await act(welcome.getByRole('button', { name: /^Connect your investments/ }).click());
  await act(page.getByRole('button', { name: /^eToro\b/ }).click());
  const connect = page.getByRole('dialog', { name: 'Connect eToro', exact: true });
  await act(connect.getByLabel('Public key', { exact: true }).fill('synthetic-public'));
  await act(connect.getByLabel('Private key (user key)', { exact: true }).fill('synthetic-user'));
  await act(connect.getByRole('checkbox').check());
  await act(connect.getByRole('button', { name: 'Connect & preview', exact: true }).click());
  const review = page.getByRole('dialog', { name: 'Review before saving', exact: true });
  await act(review.getByRole('button', { name: 'Save portfolio', exact: true }).click());
  await expect(review).toHaveCount(0);

  await expect(page).toHaveURL(/#\/overview/);
  const hero = page.locator('.hero-value');
  await expect(hero).toContainText('1,540.35');
  expect(steps.count).toBeLessThanOrEqual(BUDGET.investor);

  // A second broker without a connector, in pounds, from the checklist on the overview.
  await act(
    page
      .getByRole('region', { name: 'Getting started' })
      .getByRole('button', { name: /^Add what isn.t online/ })
      .click(),
  );
  await act(
    page
      .getByRole('dialog', { name: 'What would you like to add?', exact: true })
      .getByRole('button', { name: /^Investments/ })
      .click(),
  );
  const form = page.getByRole('dialog', { name: 'Add investments', exact: true });
  await act(form.getByLabel('Name', { exact: true }).fill('Pension fund'));
  await act(form.getByLabel('Value', { exact: true }).fill('1000'));
  await act(form.getByRole('combobox', { name: 'Currency', exact: true }).click());
  await act(page.getByRole('option', { name: 'GBP', exact: true }).click());
  await act(form.getByRole('button', { name: 'Add', exact: true }).click());
  await expect(form).toHaveCount(0);

  await expect(hero).not.toContainText('1,540.35');
  await expect(hero).toContainText('$');
  const saved = await (await page.request.get('/api/workspace')).json();
  expect(saved.accounts.map((a: { currency: string }) => a.currency).sort()).toEqual(['GBP', 'USD']);
  expect(steps.count).toBeLessThanOrEqual(BUDGET.investorBothBrokers);
});

test('an advanced user starts from a statement file and lands on its spending', async ({ page }) => {
  await page.goto('/#/overview');
  const steps = actions();
  const { act } = steps;
  await act(page.getByRole('button', { name: /^Start from a file/ }).click());
  const importing = page.getByRole('dialog', { name: 'Import transactions', exact: true });

  // A few months of synthetic statement rows.
  const rows = Array.from({ length: 30 }, (_, i) => {
    const day = `2026-${String(8 + Math.floor(i / 10)).padStart(2, '0')}-${String((i % 10) + 2).padStart(2, '0')}`;
    return i % 10 === 0 ? `${day},Sample salary ${i},1500.00` : `${day},Sample shop ${i},-${(12.5 + i).toFixed(2)}`;
  });
  await act(
    importing.getByLabel('File to import').setInputFiles({
      name: 'synthetic.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(`Date,Description,Amount\n${rows.join('\n')}\n`),
    }),
  );
  // A CSV doesn't say its currency, so it is chosen; then the file makes its own account in one confirmation.
  await act(importing.getByRole('combobox', { name: 'Currency', exact: true }).click());
  await act(page.getByRole('option', { name: 'EUR', exact: true }).click());
  await act(importing.getByRole('button', { name: 'Create and import 30 transactions', exact: true }).click());
  await expect(importing).toHaveCount(0);

  await expect(page.getByRole('heading', { name: 'Cash flow', level: 1 })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Imported 30 transactions' })).toBeVisible();
  expect(steps.count).toBeLessThanOrEqual(BUDGET.fromFile);
});

test('moving from another server: the first screen offers a backup to restore', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  await page.goto('/#/overview');
  await page.getByRole('button', { name: 'Moving from another Olvos? Restore a backup', exact: true }).click();
  await expect(page).toHaveURL(/#\/settings\/data\?restore=1$/);
  // The backup section opens on Restore, not on making a new backup.
  await expect(page.getByRole('combobox', { name: 'Backup action', exact: true })).toContainText(
    'Restore complete backup',
  );
  await loadWorkspace(page);
});
