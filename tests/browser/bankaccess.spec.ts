// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Approving bank access from a source's settings: a refusal is told in that window, and nothing else is saved. And the
// return address a backup brought from another server: asked about on Sources until it is answered.
import { expect, test } from './clock';
import { EMPTY, fitsWidth, loadWorkspace } from './setup';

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

for (const [choice, sent] of [
  ['Use this server’s address', ''],
  ['Keep it', 'https://old.example.com/api/sources/callback'],
] as const) {
  test(`a return address from another server is asked about: ${choice}`, async ({ page }) => {
    await loadWorkspace(page, EMPTY);
    await page.route('**/api/sources', async route => {
      const response = await route.fetch();
      const body = await response.json();
      const id = '11111111-1111-4111-8111-111111111111';
      body.connections = [{ id, providerId: 'enablebanking', label: 'Synthetic bank', status: 'ready', runs: [] }];
      body.redirectUrl = 'https://old.example.com/api/sources/callback';
      body.returnCheck = true;
      await route.fulfill({ response, json: body });
    });
    let saved: unknown;
    await page.route('**/api/settings', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      saved = route.request().postDataJSON().redirectUrl;
      return route.fulfill({ json: { redirectUrl: saved || null } });
    });
    await page.goto('/#/sources');
    const question = page.getByText('still sends bank sign-ins back to old.example.com');
    await expect(question).toBeVisible();
    expect(await fitsWidth(page)).toBe(true);
    await page.getByRole('button', { name: choice }).click();
    await expect(question).toHaveCount(0);
    expect(saved).toBe(sent);
  });
}

test('after a restore a source asks for one sync to resume, and a new one for its first', async ({ page }) => {
  const source = (id: string, label: string, extra = {}) => ({
    id,
    label,
    providerId: 'enablebanking',
    status: 'configured',
    runs: [],
    ...extra,
  });
  const account = (connectionId: string) => ({
    id: `account-${connectionId}`,
    name: `Account of ${connectionId}`,
    institution: 'Example',
    kind: 'Cash',
    currency: 'EUR',
    amount: '120.00',
    asOf: '2026-10-18',
    fx: '1',
    fxDate: '2026-10-18',
    source: {
      providerId: 'enablebanking',
      connectionId,
      externalAccountId: connectionId,
      asOf: '2026-10-18T08:00:00Z',
    },
  });
  await loadWorkspace(page, { ...EMPTY, accounts: ['restored', 'new'].map(account) });
  await page.route('**/api/sources', async route => {
    const response = await route.fetch();
    const body = await response.json();
    body.connections = [
      source('restored', 'Synthetic bank', { lastAppliedAt: '2026-10-18T08:00:00Z' }),
      source('new', 'Synthetic broker'),
    ];
    await route.fulfill({ response, json: body });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/sources');
  await expect(page.getByText('Sync once to resume')).toHaveCount(1);
  await expect(page.getByText('Ready for first sync')).toHaveCount(1);
  expect(await fitsWidth(page)).toBe(true);
});
