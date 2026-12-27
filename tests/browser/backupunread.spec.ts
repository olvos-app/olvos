// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A saved value this version can't read is said where the admin looks after a backup: beside the scheduled one, also
// after a reload, and after one made by hand. On a phone, on a server of its own.
import { readFile } from 'node:fs/promises';

import { expect, test } from './clock';
import { ownServer } from './ownserver';
import { fitsWidth } from './setup';

const SENTENCE = /can’t read \(a member’s watchlist\)\. It stays in the file but isn’t restored/;
const PASSWORD = 'synthetic-backup-password';
let own: Awaited<ReturnType<typeof ownServer>>;

test.beforeAll(async () => {
  own = await ownServer({ OLVOS_BACKUP_PASSWORD: PASSWORD });
  own.store.save({
    version: 1,
    demo: false,
    accounts: [
      {
        id: 'cash',
        name: 'Synthetic current',
        kind: 'Cash',
        institution: 'Synthetic bank',
        currency: 'EUR',
        amount: '1000.00',
        fx: '1',
        asOf: '2026-10-20',
        fxDate: '2026-10-20',
      },
    ],
    transactions: [],
  });
});
test.afterAll(() => own.stop());

test('what a backup can’t bring back is said beside the scheduled one and after one made by hand', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${own.base}/#/settings/data`);
  const card = page.getByRole('region', { name: 'Backups & recovery', exact: true });
  await card.getByRole('button', { name: 'Back up now' }).click();
  await expect(card.getByText('1 account and 0 transactions came back')).toBeVisible();
  await expect(card.getByText('can’t read')).toHaveCount(0);

  own.store.cache.put('watchlist-v1@member-7', ['OLD']);
  await card.getByRole('button', { name: 'Back up now' }).click();
  await expect(card.getByText(SENTENCE)).toBeVisible();
  await page.reload();
  await expect(card.getByText(SENTENCE)).toBeVisible();
  await expect(page.getByText('member-7')).toHaveCount(0);

  // Made by hand: said at once, and the file is the backup alone.
  await card.getByLabel('Backup password', { exact: true }).fill(PASSWORD);
  await card.getByLabel('Confirm backup password', { exact: true }).fill(PASSWORD);
  const download = page.waitForEvent('download');
  await card.getByRole('button', { name: 'Download complete backup', exact: true }).click();
  const file = await readFile(await (await download).path(), 'utf8');
  expect(Object.keys(JSON.parse(file))).not.toContain('unread');
  await expect(card.getByRole('status').filter({ hasText: SENTENCE })).toBeVisible();
  expect(await fitsWidth(page)).toBe(true);
});
