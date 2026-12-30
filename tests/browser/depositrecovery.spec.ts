// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// From a deposit the plan can't see to a known one: the reason leads to Sources, a statement is previewed, cancelled,
// then imported, and the plan counts its deposit. A server of its own with one synthetic eToro connection, so no
// other test sees that source.

import ExcelJS from 'exceljs';

import { DEPOSIT_REASONS } from '../../shared/planning/planactual.mjs';
import { type APIRequestContext, expect, type Page, test } from './clock';
import { ownServer } from './ownserver';

let base = '';
let stop = () => {};
let api: APIRequestContext;
let accountId = '';

// Each test starts from its own new server, with nothing imported.
test.beforeEach(async ({ playwright }) => {
  const own = await ownServer();
  ({ base, stop } = own);
  const store = own.store;
  store.save({ version: 1, demo: false, accounts: [], transactions: [] });
  api = await playwright.request.newContext({ baseURL: base });
  const post = async (path: string, data: unknown) => {
    const response = await api.post(`/api/${path}`, { data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  const connection = await post('sources/connect', {
    providerId: 'etoro',
    label: 'Synthetic eToro',
    credentials: { apiKey: 'synthetic-public', userKey: 'synthetic-private' },
  });
  const preview = await post('sources/preview', { connectionId: connection.id });
  await post('sources/apply', { connectionId: connection.id, previewId: preview.id, accountId: 'new', fxMode: 'auto' });
  await post('sources/details', { connectionId: connection.id });
  accountId = (await (await api.get('/api/workspace')).json()).accounts[0].id;
});
test.afterEach(async () => {
  await api?.dispose();
  stop();
});

/** A minimal English eToro statement: its period covers October to the 19th, with one deposit of $250 on the 5th. */
async function statement() {
  const book = new ExcelJS.Workbook();
  const summary = book.addWorksheet('Account Summary');
  summary.addRow(['Start Date', '01/10/2026']);
  summary.addRow(['End Date', '19/10/2026']);
  const activity = book.addWorksheet('Account Activity');
  activity.addRow([
    'Date',
    'Type',
    'Details',
    'Amount',
    'Units',
    'Realized Equity Change',
    'Realized Equity',
    'Balance',
    'Position ID',
  ]);
  activity.addRow(['05/10/2026 09:00:00', 'Deposit', 'Synthetic transfer', 250, '-', 250, 250, 250, '-']);
  return {
    name: 'synthetic-etoro.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await book.xlsx.writeBuffer()),
  };
}

const savePlan = async (currency: string) => {
  const saved = await api.post('/api/plan/save', {
    data: {
      currency,
      lines: [{ name: 'Synthetic ETF', symbol: 'EXMPL', accountIds: [accountId], perBuy: 100, every: 'month', day: 1 }],
    },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();
};

async function deposits(page: Page) {
  await page.goto(`${base}/#/planning/month`);
  const comparison = page.getByRole('region', { name: 'Plan against actual' });
  const row = comparison.locator('summary').filter({ hasText: 'Deposits into linked accounts' });
  await expect(row).toBeVisible();
  return { comparison, row };
}

async function openImport(page: Page) {
  await page.getByRole('button', { name: 'More actions for Synthetic eToro' }).click();
  await page.getByRole('menuitem', { name: 'Import statement' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import statement' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Account statement', { exact: true }).setInputFiles(await statement());
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: 'Preview statement', exact: true }).click();
  return dialog;
}

async function importStatement(page: Page) {
  await page.goto(`${base}/#/sources`);
  const dialog = await openImport(page);
  await expect(dialog.getByRole('cell', { name: /^new/i })).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Import reviewed rows', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test('a deposit the connection can’t date becomes known from an imported statement', async ({ page }) => {
  await savePlan('USD');
  await page.setViewportSize({ width: 390, height: 844 });
  const before = await (await api.get('/api/workspace')).json();

  // Unknown, with the reason its source gives and the way to Sources.
  let { comparison, row } = await deposits(page);
  await expect(row).toContainText('Unknown');
  await row.click();
  await expect(comparison.getByText(DEPOSIT_REASONS.statement)).toBeVisible();
  await comparison.getByRole('link', { name: 'Open Sources' }).click();
  await expect(page).toHaveURL(/#\/sources$/);

  // Previewed, then cancelled: nothing is kept and the plan still can't see the deposit.
  let dialog = await openImport(page);
  const newRows = dialog.getByRole('cell', { name: /^new/i });
  await expect(newRows).toHaveCount(1);
  await expect(dialog.getByRole('row').filter({ hasText: 'Synthetic transfer' })).toContainText('250.00');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  ({ row } = await deposits(page));
  await expect(row).toContainText('Unknown');

  // Imported: the deposit is counted in the plan's own currency, and balances are untouched.
  await importStatement(page);
  expect(await (await api.get('/api/workspace')).json()).toEqual(before);
  ({ comparison, row } = await deposits(page));
  await expect(row).toContainText('$250.00');
  await expect(row).not.toContainText('Unknown');
  await row.click();
  await expect(comparison.getByText(DEPOSIT_REASONS.statement)).toHaveCount(0);

  // Kept after a reload, and the same file imported again adds nothing.
  await page.reload();
  ({ row } = await deposits(page));
  await expect(row).toContainText('$250.00');
  await page.goto(`${base}/#/sources`);
  dialog = await openImport(page);
  await expect(dialog.getByRole('cell', { name: 'Already saved' })).toHaveCount(1);
  await expect(dialog.getByRole('cell', { name: /^new/i })).toHaveCount(0);
  // Confirmed too: importing only duplicates adds nothing, and the deposit is still counted once.
  await dialog.getByRole('button', { name: 'Import reviewed rows', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await (await api.get('/api/workspace')).json()).toEqual(before);
  ({ row } = await deposits(page));
  await expect(row).toContainText('$250.00');
  await page.reload();
  ({ row } = await deposits(page));
  await expect(row).toContainText('$250.00');
});

test('an imported deposit with no exchange rate for its day stays unknown in a plan in another currency', async ({
  page,
}) => {
  // The synthetic rates are dated today, after the deposit: converting it would need a rate the server doesn't have.
  await importStatement(page);
  await savePlan('EUR');
  const { comparison, row } = await deposits(page);
  await expect(row).toContainText('Unknown');
  await row.click();
  await expect(comparison.getByText(/dated exchange rate/)).toBeVisible();
  await expect(comparison.getByRole('link', { name: 'Open Sources' })).toHaveCount(0);
});
