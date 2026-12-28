// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Statement import, encrypted backup and restore, and keeping history after a source is removed.
import { expect, type Page, test } from './clock';
import { choose, removeSource } from './controls';
const password = 'synthetic-complete-backup-password';

async function post(page: Page, path: string, body: unknown) {
  const response = await page.request.post(`/api/${path}`, { data: body });
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}

test('import a statement, back up, restore and keep history after removing the source', async ({ page }, info) => {
  const book = await (await page.request.get(`/api/sources`)).json();
  for (const c of book.connections) await removeSource(page, c.id);
  await post(page, 'workspace', { version: 1, demo: false, accounts: [], transactions: [] });
  const connection = await post(page, 'sources/connect', {
    providerId: 'etoro',
    label: 'Statement test account',
    credentials: { apiKey: 'synthetic-public', userKey: 'synthetic-private' },
  });
  const snapshot = await post(page, 'sources/preview', { connectionId: connection.id });
  await post(page, 'sources/apply', {
    connectionId: connection.id,
    previewId: snapshot.id,
    accountId: 'new',
    fxMode: 'auto',
  });
  await post(page, 'sources/details', { connectionId: connection.id });
  const before = await (await page.request.get(`/api/workspace`)).json();
  const accountId = before.accounts[0].id;

  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto(`/#/investments/${accountId}`);
  await page.getByRole('button', { name: 'Import statement', exact: true }).click();
  const importer = page.getByRole('dialog', { name: 'Import statement', exact: true });
  const destination = importer.getByText(/^Destination: /);
  await expect(destination).toBeVisible();
  await expect(destination.locator('strong')).toHaveText(/\S/);
  const csv =
    'Position ID,Action,Long / Short,Amount,Units / Contracts,Open Date,Close Date,Profit(USD),Total Fees (USD)\n300,Buy EXMPL,Long,100,2,01/01/2026 12:00:00,01/06/2026 12:00:00,25,1\n902,Buy OLDER,Long,50,1,01/01/2018,15/03/2019,12.5,0.1';
  await importer
    .getByLabel('Account statement', { exact: true })
    .setInputFiles({ name: 'synthetic-closed.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await importer.getByRole('checkbox').check();
  // A conflict in a statement of cash alone shows the amount already saved beside the file's.
  await page.route('**/api/statements/preview', route =>
    route.fulfill({
      json: {
        id: 'synthetic',
        archiveId: 'synthetic',
        rows: [
          {
            kind: 'activity',
            sheet: 'Activity',
            row: 2,
            identity: 'synthetic-1',
            status: 'conflict',
            record: { description: 'Synthetic deposit', date: '2026-01-05', amount: '120.00', currency: 'USD' },
            saved: { amount: '100.00' },
          },
        ],
        errors: [],
        ignored: [],
        warnings: [],
        counts: { new: 0, duplicates: 0, conflicts: 1, invalid: 0 },
      },
    }),
  );
  await importer.getByRole('button', { name: 'Preview statement', exact: true }).click();
  await expect(importer.getByRole('row', { name: /Synthetic deposit/ })).toContainText(/120\.00.*100\.00/);
  await page.unroute('**/api/statements/preview');
  await importer.getByRole('button', { name: 'Choose another file', exact: true }).click();
  await importer
    .getByLabel('Account statement', { exact: true })
    .setInputFiles({ name: 'synthetic-closed.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await importer.getByRole('checkbox').check();
  await importer.getByRole('button', { name: 'Preview statement', exact: true }).click();
  await expect(importer.getByRole('cell', { name: /^already saved/i })).toHaveCount(1);
  await expect(importer.getByRole('cell', { name: /^new/i })).toHaveCount(1);
  await importer.getByRole('button', { name: 'Import reviewed rows', exact: true }).click();
  await expect(importer).toHaveCount(0);
  expect(await (await page.request.get(`/api/workspace`)).json()).toEqual(before);

  await page.getByRole('button', { name: /reporting dates$/ }).click();
  await page.getByRole('button', { name: 'All time', exact: true }).click();
  await page.getByRole('button', { name: 'Apply period', exact: true }).click();
  await choose(page, 'Source sections', 'Closed positions');
  await expect(page.getByRole('cell', { name: /OLDER/ }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('button', { name: 'Data & backups', exact: true })
    .click();
  const backups = page.getByRole('region', { name: 'Backups & recovery', exact: true });
  await backups.getByLabel('Backup password', { exact: true }).fill(password);
  await backups.getByLabel('Confirm backup password', { exact: true }).fill(password);
  const download = page.waitForEvent('download');
  await backups.getByRole('button', { name: 'Download complete backup', exact: true }).click();
  const path = info.outputPath('synthetic-encrypted-backup.json');
  await (await download).saveAs(path);
  await expect(backups.getByRole('status')).toBeVisible();

  await post(page, 'workspace/change', {
    demo: before.demo,
    change: before.accounts.map((was: object) => ({ was, now: { ...was, name: 'Changed after backup' } })),
  });
  await backups.getByRole('combobox', { name: 'Backup action', exact: true }).click();
  await page.getByRole('option', { name: 'Restore complete backup', exact: true }).click();
  await backups.getByLabel('Complete backup file', { exact: true }).setInputFiles(path);
  await backups.getByLabel('Restore password', { exact: true }).fill('wrong-password');
  await backups.getByRole('button', { name: 'Review restore', exact: true }).click();
  await expect(backups.getByRole('alert')).toContainText('Could not unlock');
  await backups.getByLabel('Restore password', { exact: true }).fill(password);
  await backups.getByRole('button', { name: 'Review restore', exact: true }).click();
  await expect(backups.getByText('Historical records', { exact: true })).toBeVisible();
  await expect(backups.getByRole('button', { name: 'Restore this backup', exact: true })).toBeDisabled();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await backups.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  await backups.getByRole('checkbox').check();
  await expect(backups.getByRole('button', { name: 'Restore this backup', exact: true })).toBeEnabled();
  // Restoring reloads the page; navigating before that finishes races with it.
  const reloaded = page.waitForEvent('load');
  await backups.getByRole('button', { name: 'Restore this backup', exact: true }).click();
  await reloaded;
  await expect
    .poll(async () => (await (await page.request.get(`/api/workspace`)).json()).accounts[0].name)
    .toBe(before.accounts[0].name);

  // The restore's reload can still be in flight here (WebKit): a navigation with a new query string supersedes it
  // instead of racing it, so the page opens on Sources and not back on Settings.
  await page.goto(`/?restored=1#/sources`);
  await page.getByRole('button', { name: /More actions for/ }).click();
  await page.getByRole('menuitem', { name: 'Remove source', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Remove source' })
    .getByRole('button', { name: 'Remove source', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Saved history' })).toBeVisible();
  await expect(page.getByText(/closed trades/)).toBeVisible();
});
