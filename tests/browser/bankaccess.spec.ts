// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Approving bank access from a source's settings: a refusal is told in that window, and nothing else is saved.
import { expect, test } from './clock';
import { EMPTY, loadWorkspace } from './setup';

test('a refused bank sign-in is explained in the settings window, which stays open and saves nothing', async ({
  page,
}) => {
  await loadWorkspace(page, EMPTY);
  await page.route('**/api/sources', async route => {
    const response = await route.fetch();
    const body = await response.json();
    body.connections = [
      {
        id: '11111111-1111-4111-8111-111111111111',
        providerId: 'enablebanking',
        label: 'Synthetic bank',
        status: 'ready',
        runs: [],
      },
    ];
    await route.fulfill({ response, json: body });
  });
  const reason = 'This return address isn’t registered with the synthetic bank.';
  await page.route('**/api/sources/authorize', route => route.fulfill({ status: 400, json: { error: reason } }));
  let saves = 0;
  await page.route('**/api/sources/configure', route => {
    saves += 1;
    return route.fulfill({ json: {} });
  });
  await page.goto('/#/sources');
  await page.getByRole('button', { name: 'More actions for Synthetic bank' }).click();
  await page.getByRole('menuitem', { name: 'Settings…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Synthetic bank settings' });
  await dialog.getByRole('button', { name: 'Approve access at your bank' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(reason);
  await expect(dialog.getByRole('button', { name: 'Approve access at your bank' })).toBeEnabled();
  expect(saves).toBe(0);
});
