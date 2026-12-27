// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The year in review never shows one household view's figures under the other while the new ones are read. A server
// of its own with sign-in on.

import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { ownServer } from './ownserver';

const ADMIN = 'synthetic horse battery';
let base = '';
let stop = () => {};

const account = (id: string, ownerId: string) => ({
  id,
  name: `Synthetic ${id}`,
  institution: 'Manual',
  kind: 'Cash',
  currency: 'EUR',
  amount: '100.00',
  asOf: '2026-10-01',
  fx: '1',
  fxDate: '2026-10-01',
  owners: { [ownerId]: 100 },
});
const income = (id: string, amount: string) => ({
  id: `pay-${id}`,
  accountId: id,
  date: '2026-09-10',
  description: 'Synthetic pay',
  amount,
  kind: 'Income',
  category: 'Salary',
});

test.beforeAll(async ({ playwright }) => {
  const own = await ownServer({ OLVOS_PASSWORD: ADMIN });
  ({ base, stop } = own);
  const store = own.store;
  const api = await playwright.request.newContext({ baseURL: base });
  await api.post('/api/auth/login', { data: { password: ADMIN } });
  await api.post('/api/household/add', { data: { name: 'Sam' } });
  const { people } = await (await api.get('/api/household')).json();
  const member = people.find((person: { role: string }) => person.role === 'member').id;
  store.save({
    ...demoWorkspace(),
    demo: false,
    accounts: [account('mine', 'admin'), account('theirs', member)],
    transactions: [income('mine', '1000.00'), income('theirs', '9000.00')],
  });
  await api.dispose();
});
test.afterAll(() => stop());

test('switching to just me takes the household’s year off the screen before the new one is read', async ({ page }) => {
  // The switch sits in the sidebar, which a phone doesn't have.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(base);
  await page.locator('input[type="password"]').fill(ADMIN);
  await page.locator('input[type="password"]').press('Enter');
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible();
  await page.goto(`${base}/#/cash-flow/reports?view=year`);
  const answer = page.locator('.stat-answer');
  await expect(answer).toContainText('10,000');

  let hold = true;
  let release: () => void = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  await page.route('**/api/reports/year', async route => {
    if (hold) await held;
    await route.fallback();
  });
  // The notice comes with the workspace's new answer, while the year's own is still held.
  await page.getByRole('button', { name: 'Display options', exact: true }).click();
  await page.getByRole('button', { name: 'Just mine', exact: true }).click();
  await expect(page.getByRole('note').filter({ hasText: 'Show household' })).toBeVisible();
  await expect(page.getByText('10,000')).toHaveCount(0);
  hold = false;
  release();
  await expect(answer).toContainText('1,000');
  await expect(page.getByText('10,000')).toHaveCount(0);

  // Back to the household with a read that fails: neither view's figures stand in, and a retry brings them.
  let broken = true;
  await page.route('**/api/reports/year', route =>
    broken ? route.fulfill({ status: 500, json: { error: 'Synthetic failure' } }) : route.fallback(),
  );
  await page.getByRole('button', { name: 'Show household' }).click();
  await expect(page.getByText(/the year in review/)).toBeVisible();
  await expect(answer).toHaveCount(0);
  // The workspace's own answer asks for the year once more: that read is refused too before the retry is pressed.
  await expect(page.getByRole('button', { name: 'Show household' })).toHaveCount(0);
  await page.waitForLoadState('networkidle');
  broken = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(answer).toContainText('10,000');
});
