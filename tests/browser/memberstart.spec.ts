// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A member with nothing of their own starts from adding accounts: the household's currency, its sample and restoring
// a backup are the admin's, so they are not offered. A server of its own with sign-in on.

import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { addPerson, ownServer } from './ownserver';

const ADMIN = 'synthetic horse battery';
const MEMBER = 'another synthetic phrase';
let base = '';
let stop = () => {};

test.beforeAll(async ({ playwright }) => {
  const own = await ownServer({ OLVOS_PASSWORD: ADMIN });
  ({ base, stop } = own);
  const store = own.store;
  const api = await playwright.request.newContext({ baseURL: base });
  await api.post('/api/auth/login', { data: { password: ADMIN } });
  await addPerson(api, 'Sam', MEMBER);
  await api.dispose();
  // The admin is exploring the sample; none of it is the member's.
  store.save(demoWorkspace());
});
test.afterAll(() => stop());

test('a member with nothing of their own is offered only what they can do', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${base}/#/overview`);
  await page.locator('input[type="password"]').fill(MEMBER);
  await page.locator('input[type="password"]').press('Enter');
  await expect(page.getByRole('heading', { name: 'Welcome to Olvos', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: /Connect your bank/ })).toBeVisible();
  await expect(page.getByText('Choose your main currency')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Explore with sample data/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Restore a backup/ })).toHaveCount(0);
  await expect(page.getByText('You’re exploring sample data.')).toHaveCount(0);
});
