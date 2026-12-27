// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A statement file first: the account it describes is made with its rows in one confirmation, found again next time,
// and nothing is saved when the person cancels.
import { expect, type Page, test } from './clock';
import { cashFlowAction } from './controls';
import { EMPTY, fitsWidth, loadWorkspace } from './setup';

const entry = (ref: string, day: string, amount: string, side: 'DBIT' | 'CRDT', party: string) =>
  `<Ntry><Amt Ccy="GBP">${amount}</Amt><CdtDbtInd>${side}</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>${day}</Dt></BookgDt>` +
  `<AcctSvcrRef>${ref}</AcctSvcrRef><NtryDtls><TxDtls><RltdPties><${side === 'DBIT' ? 'Cdtr' : 'Dbtr'}><Nm>${party}</Nm>` +
  `</${side === 'DBIT' ? 'Cdtr' : 'Dbtr'}></RltdPties></TxDtls></NtryDtls></Ntry>`;
const camt = (closing: string, day: string, entries: string[]) => `<?xml version="1.0"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
<Acct><Id><IBAN>XX00TEST00000000001234</IBAN></Id><Ccy>GBP</Ccy><Svcr><FinInstnId><Nm>Example Bank</Nm></FinInstnId></Svcr></Acct>
<Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="GBP">${closing}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>${day}</Dt></Dt></Bal>
${entries.join('\n')}
</Stmt></BkToCstmrStmt></Document>`;
const FIRST = [
  entry('R1', '2026-10-03', '19.99', 'DBIT', 'NORVIK STREAM'),
  entry('R2', '2026-10-05', '400.00', 'CRDT', 'ACME PAY'),
];
const OCTOBER = camt('1250.40', '2026-10-15', FIRST);
const LATER = camt('1300.00', '2026-10-18', [...FIRST, entry('R3', '2026-10-17', '49.60', 'CRDT', 'QORVEX REFUND')]);
const MOVEMENTS =
  'Date,Description,Amount\n2026-10-02,SAMPLE GROCER,-23.40\n2026-10-04,SAMPLE BAKERY,-6.10\n2026-10-09,SAMPLE PAY,900.00\n';

const file = (name: string, text: string) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
type Saved = { accounts: { id: string; name: string; currency: string; amount: string; balanceUnknown?: true }[] };
const saved = async (page: Page) =>
  (await (await page.request.get('/api/workspace')).json()) as Saved & { transactionCount?: number };

async function emptyWorkspace(page: Page) {
  expect((await page.request.post('/api/erase', { data: { confirm: 'ERASE' } })).ok()).toBeTruthy();
  await loadWorkspace(page, EMPTY);
}
async function fromWelcome(page: Page) {
  await page.goto('/#/overview');
  await page
    .getByRole('region', { name: 'Welcome to Olvos' })
    .getByRole('button', { name: /^Start from a file/ })
    .click();
  return page.getByRole('dialog', { name: 'Import transactions', exact: true });
}

test.beforeEach(async ({ page }) => {
  await emptyWorkspace(page);
});

test('first run: a statement creates its account with identity, currency and balance in one confirmation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const importing = await fromWelcome(page);
  // No account has to exist first: the file comes first.
  await importing.getByLabel('File to import').setInputFiles(file('october.xml', OCTOBER));
  const proposal = importing.getByRole('region', { name: 'Create account from statement', exact: true });
  await expect(proposal).toContainText('Example Bank, ••1234, GBP');
  await expect(proposal.getByLabel('Name', { exact: true })).toHaveValue('Example Bank ••1234');
  await expect(proposal).toContainText(/Balance on Oct 15: £1,250\.40/);
  // The full identifier is never shown.
  await expect(importing).not.toContainText('00000000001234');
  expect(await fitsWidth(page)).toBeTruthy();

  await importing.getByRole('button', { name: 'Create and import 2 transactions', exact: true }).click();
  await expect(importing).toHaveCount(0);
  await expect(page).toHaveURL(/#\/cash-flow$/);
  await expect(page.getByRole('status').filter({ hasText: 'Imported 2 transactions' })).toBeVisible();
  await expect(page.getByText('NORVIK STREAM').first()).toBeVisible();
  expect(await fitsWidth(page)).toBeTruthy();

  const { accounts, transactionCount } = await saved(page);
  expect(accounts.map(a => [a.name, a.currency, a.amount, a.balanceUnknown])).toEqual([
    ['Example Bank ••1234', 'GBP', '1250.40', undefined],
  ]);
  expect(transactionCount).toBe(2);
});

test('a file of movements only makes an account whose balance is unknown, and spending fills in', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const importing = await fromWelcome(page);
  await importing.getByLabel('File to import').setInputFiles(file('movements.csv', MOVEMENTS));
  const proposal = importing.getByRole('region', { name: 'Create account from statement', exact: true });
  await expect(proposal).toContainText('Balance unknown');
  // Nothing in the file says the currency, so it is a required choice: no guess, and no confirming without it.
  const currency = proposal.getByRole('combobox', { name: 'Currency', exact: true });
  await expect(currency).toContainText('Choose');
  const confirm = importing.getByRole('button', { name: 'Create and import 3 transactions', exact: true });
  await expect(confirm).toBeDisabled();
  await currency.click();
  await page.getByRole('option', { name: 'EUR', exact: true }).click();
  await expect(currency).toContainText('EUR');
  // The choice closes with focus back on it, as a picker does; only then does the keyboard move on.
  await expect(currency).toBeFocused();
  // By keyboard: the name, then the one confirmation.
  const name = proposal.getByLabel('Name', { exact: true });
  await name.focus();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('Wallet');
  await expect(name).toHaveValue('Wallet');
  await confirm.focus();
  await page.keyboard.press('Enter');
  await expect(importing).toHaveCount(0);
  await expect(page.getByText('SAMPLE GROCER').first()).toBeVisible();
  expect(await fitsWidth(page)).toBeTruthy();

  const { accounts, transactionCount } = await saved(page);
  expect(accounts.map(a => [a.name, a.currency, a.balanceUnknown])).toEqual([['Wallet', 'EUR', true]]);
  expect(transactionCount).toBe(3);
  await page.goto('/#/assets');
  await expect(page.locator('.account-row').filter({ hasText: 'Wallet' })).toContainText('Balance unknown');
  await expect(page.getByText('Incomplete: 1 account has no figure')).toBeVisible();
  // Net worth says it is incomplete rather than presenting the unknown balance as nothing.
  await page.goto('/#/overview');
  await expect(page.getByRole('region', { name: 'Net worth', exact: true })).toContainText('1 balance unknown');
});

test('importing the same account again offers it preselected and adds no duplicates', async ({ page }) => {
  const first = await page.request.post('/api/import/create', {
    data: { name: 'october.xml', text: OCTOBER, accountId: '__new', accountName: 'Everyday' },
  });
  expect(first.ok()).toBeTruthy();
  await page.goto('/#/cash-flow');
  await cashFlowAction(page, 'Import');
  const importing = page.getByRole('dialog', { name: 'Import transactions', exact: true });
  await importing.getByLabel('File to import').setInputFiles(file('later.xml', LATER));
  await expect(importing.getByRole('combobox', { name: 'Destination account', exact: true })).toContainText(
    'Everyday (GBP)',
  );
  await expect(importing).toContainText('Matches ••1234');
  // The newer balance it brings is said before anything is saved.
  await expect(importing).toContainText(/Balance on Oct 18 becomes £1,300\.00/);
  await expect(importing.getByRole('region', { name: 'Create account from statement' })).toHaveCount(0);
  await expect(importing.getByRole('status')).toContainText('1 new transaction, 2 already here');
  await importing.getByRole('button', { name: 'Import 1 transaction', exact: true }).click();
  await expect(importing).toHaveCount(0);

  const { accounts, transactionCount } = await saved(page);
  expect(accounts.map(a => [a.name, a.amount])).toEqual([['Everyday', '1300.00']]);
  expect(transactionCount).toBe(3);
});

test('cancelling leaves the workspace empty', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const importing = await fromWelcome(page);
  await importing.getByLabel('File to import').setInputFiles(file('october.xml', OCTOBER));
  await expect(importing.getByRole('region', { name: 'Create account from statement', exact: true })).toBeVisible();
  await importing.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(importing).toHaveCount(0);
  const { accounts, transactionCount } = await saved(page);
  expect(accounts).toEqual([]);
  expect(transactionCount ?? 0).toBe(0);
});

test('a file from an earlier month opens Cash flow on that month, so its rows are there to see', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const importing = await fromWelcome(page);
  const march = camt('980.00', '2026-03-20', [
    entry('M1', '2026-03-03', '12.50', 'DBIT', 'SAMPLE KIOSK'),
    entry('M2', '2026-03-12', '300.00', 'CRDT', 'SAMPLE WAGES'),
  ]);
  await importing.getByLabel('File to import').setInputFiles(file('march.xml', march));
  await importing.getByRole('button', { name: 'Create and import 2 transactions', exact: true }).click();
  await expect(importing).toHaveCount(0);
  await expect(page).toHaveURL(/#\/cash-flow/);
  await expect(page.getByText('SAMPLE KIOSK').first()).toBeVisible();
});

test('a file with no dates or amounts says so in one line, and its columns can still be chosen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const importing = await fromWelcome(page);
  await importing.getByLabel('File to import').setInputFiles(file('list.csv', 'Name,Colour\nApple,Red\nPear,Green\n'));
  await expect(importing.getByRole('status')).toHaveText(/Couldn’t find dates and amounts in this file/);
  await expect(importing).not.toContainText('day first');
  await expect(importing.getByText('Check how the file was read')).toBeVisible();
  // Nothing stray beside the buttons.
  await expect(importing.locator('.form-actions')).not.toContainText(/\d/);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('with amounts hidden, a file’s first rows show no amounts before its currency is chosen', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem('olvos-hidden', '1'));
  const importing = await fromWelcome(page);
  await importing.getByLabel('File to import').setInputFiles(file('movements.csv', MOVEMENTS));
  const rows = importing.getByRole('list', { name: 'First rows' });
  await expect(rows).toContainText('SAMPLE GROCER');
  await expect(rows).toContainText('••••');
  await expect(rows).not.toContainText(/23\.40|6\.10|900/);
});
