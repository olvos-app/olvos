// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A bank or card file: recognised, previewed and saved once.
import { expect, test } from './clock';
import { cashFlowAction } from './controls';

test('import: a bank file is recognised, previewed, then saved once', async ({ page }) => {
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
  const saved = await page.request.post(`/api/workspace`, {
    data: { version: 1, demo: false, accounts: [account], transactions: [] },
  });
  expect(saved.ok()).toBeTruthy();
  await page.goto('/#/cash-flow');
  await cashFlowAction(page, 'Import');
  const dialog = page.getByRole('dialog', { name: 'Import transactions' });
  const ofx = '<OFX><STMTTRN><DTPOSTED>20260305<TRNAMT>-42.50<FITID>F1<NAME>QORVEX MARKET</STMTTRN></OFX>';
  await dialog
    .getByLabel('File to import')
    .setInputFiles({ name: 'statement.ofx', mimeType: 'text/plain', buffer: Buffer.from(ofx) });
  await expect(dialog.getByRole('status')).toContainText('OFX/QFX statement: 1 new transaction');
  await expect(dialog.getByText('QORVEX MARKET')).toBeVisible();
  await dialog.getByRole('button', { name: 'Import 1 transaction' }).click();
  await expect(dialog).toHaveCount(0);
  await cashFlowAction(page, 'Import');
  await dialog
    .getByLabel('File to import')
    .setInputFiles({ name: 'statement.ofx', mimeType: 'text/plain', buffer: Buffer.from(ofx) });
  await expect(dialog.getByRole('status')).toContainText('0 new transactions, 1 already here');
  await expect(dialog.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
});

test('card statement: a payment already synced is recognised and left out', async ({ page }) => {
  const card = {
    id: 'card',
    name: 'Blue Card',
    institution: 'Example Bank',
    kind: 'Debt',
    currency: 'EUR',
    amount: '100.00',
    asOf: '2026-10-20',
    fx: '1',
    fxDate: '2026-10-20',
  };
  const rows = [
    {
      id: 'c1',
      accountId: 'card',
      date: '2026-03-10',
      description: 'POS QORVEX',
      amount: '20.00',
      kind: 'Expense',
      category: 'Groceries',
      externalId: 'bank-1',
    },
  ];
  const saved = await page.request.post(`/api/workspace`, {
    data: { version: 1, demo: false, accounts: [card], transactions: rows },
  });
  expect(saved.ok()).toBeTruthy();
  await page.goto('/#/cash-flow');
  await cashFlowAction(page, 'Import');
  const dialog = page.getByRole('dialog', { name: 'Import transactions' });
  const csv = 'Date,Details,Amount\n2026-03-11,QORVEX MARKET,20.00\n2026-03-14,NORD FUEL,40.00';
  await dialog
    .getByLabel('File to import')
    .setInputFiles({ name: 'card.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(dialog.getByRole('status')).toContainText('1 new transaction');
  await expect(dialog.getByText(/looks like one you already have/)).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: /Purchases are shown as positive/ })).toBeChecked();
  await dialog.getByRole('checkbox', { name: /already have/ }).check();
  await expect(dialog.getByRole('status')).toContainText('2 new transactions');
});
