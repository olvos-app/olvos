// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Comparing a statement's closing balance with the balance saved for the same day: information only, never a verdict, and
// nothing is saved.
import { expect, test } from './clock';
import { cashFlowAction } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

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
// The same account linked to the test server's synthetic bank connection, which has a balance saved for 20 October.
const synced = {
  ...account,
  id: 'statement-bank',
  source: {
    connectionId: 'synthetic-statement-bank',
    providerId: 'enablebanking',
    externalAccountId: 'synthetic-statement',
    asOf: '2026-10-20',
  },
};
const ofx =
  'OFXHEADER:100\n<OFX><STMTRS><CURDEF>EUR<BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261020<TRNAMT>-4.00' +
  '<FITID>C1<NAME>QORVEX</BANKTRANLIST><LEDGERBAL><BALAMT>118.31<DTASOF>20261020</LEDGERBAL></STMTRS></OFX>';

for (const [width, scheme] of [
  [390, 'dark'],
  [1280, 'light'],
] as const) {
  test(`statement details sit beside the balance saved that day without a verdict at ${width} px`, async ({ page }) => {
    await loadWorkspace(page, { version: 1, demo: false, accounts: [account], transactions: [] });
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/#/cash-flow');
    await cashFlowAction(page, 'Import');
    const dialog = page.getByRole('dialog', { name: 'Import transactions' });
    await dialog
      .getByLabel('File to import')
      .setInputFiles({ name: 'statement.ofx', mimeType: 'text/plain', buffer: Buffer.from(ofx) });
    await expect(dialog.getByRole('status')).toContainText('OFX/QFX statement: 1 new transaction');
    const writes: string[] = [];
    page.on('request', r => {
      if (r.method() !== 'GET' && /\/api\/import\/(commit|create)|\/api\/workspace$/.test(r.url())) {
        writes.push(r.url());
      }
    });

    // An account kept by hand has no saved balance to put beside the statement: the real server says so.
    await dialog.getByRole('button', { name: 'Compare statement details' }).click();
    await expect(dialog).toContainText('No balance is saved for Everyday on');

    // A synced account with a balance saved for that day, read end to end from the server: both shown, the saved
    // one by its date only (no time was saved), no verdict.
    expect((await page.request.post('/test/statement-day')).ok()).toBeTruthy();
    await loadWorkspace(page, { version: 1, demo: false, accounts: [synced], transactions: [] });
    await page.reload();
    // The test's own setup above isn't the comparison's doing.
    writes.length = 0;
    await cashFlowAction(page, 'Import');
    await dialog
      .getByLabel('File to import')
      .setInputFiles({ name: 'statement2.ofx', mimeType: 'text/plain', buffer: Buffer.from(ofx) });
    await expect(dialog.getByRole('status')).toContainText('OFX/QFX statement');
    await dialog.getByRole('button', { name: 'Compare statement details' }).click();
    const details = dialog.getByRole('region', { name: 'Compare statement details' });
    await expect(details).toContainText('Same day; balance basis may differ');
    await expect(details.getByRole('term')).toHaveText([
      /Statement closing balance/,
      'Balance saved for that day, date only',
    ]);
    await expect(details.getByRole('definition')).toHaveText(['€118.31', '€118.30']);
    await expect(details).not.toContainText(/match|differen|0\.01|sync/i);

    // A saved time is named with its zone, so it can't read as another day.
    await page.route('**/api/import/compare', route =>
      route.fulfill({
        json: {
          status: 'same-day',
          statement: { amount: '118.31', date: '2026-10-20', currency: 'EUR' },
          account: { id: 'statement-bank', name: 'Everyday', currency: 'EUR' },
          saved: { amount: '118.30', date: '2026-10-20', time: '2026-10-20T22:30:00.000Z', zone: 'UTC' },
        },
      }),
    );
    await dialog
      .getByLabel('File to import')
      .setInputFiles({ name: 'statement3.ofx', mimeType: 'text/plain', buffer: Buffer.from(ofx) });
    await dialog.getByRole('button', { name: 'Compare statement details' }).click();
    await expect(details.getByRole('term').last()).toHaveText(/Balance saved for that day, (22:30|10:30\sPM) UTC/);
    expect(await fitsWidth(page)).toBe(true);
    expect(writes).toEqual([]);
  });
}
