// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A household member keeps their own workplace pension: added from Sources at their own sign-in, a buy their employer
// paid for, and only their own pot in what they are shown. A server of its own with sign-in on.

import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { addPerson, ownServer } from './ownserver';
import { fitsWidth } from './setup';

const ADMIN = 'synthetic horse battery';
const MEMBER = 'another synthetic phrase';
let base = '';
let stop = () => {};
let store: Awaited<ReturnType<typeof ownServer>>['store'];
const sample = demoWorkspace().accounts.map((a: { name: string }) => a.name);

test.beforeEach(async ({ playwright }) => {
  const own = await ownServer({ OLVOS_PASSWORD: ADMIN });
  ({ base, stop } = own);
  store = own.store;
  const api = await playwright.request.newContext({ baseURL: base });
  await api.post('/api/auth/login', { data: { password: ADMIN } });
  await addPerson(api, 'Sam', MEMBER);
  await api.dispose();
  // The admin is still exploring the sample.
  store.save(demoWorkspace());
});
test.afterEach(() => stop());

test('a member adds their own pension pot, with their employer’s buy, and sees only their own accounts', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${base}/#/sources`);
  await page.locator('input[type="password"]').fill(MEMBER);
  await page.locator('input[type="password"]').press('Enter');
  const pension = page.locator('.catalog-item').filter({ hasText: 'A pension pot' });
  await expect(pension).toBeVisible();
  await pension.click();
  const dialog = page.getByRole('dialog');
  // While the household is on the sample, the member is told it is the admin's to leave, not to do it themselves.
  await expect(dialog).toContainText('The household is still on sample data');
  await expect(dialog).not.toContainText('Start with your own data');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  // Connecting a source says the same, with no start-over button that only the admin may use.
  await page.goto(`${base}/#/sources`);
  await page.reload();
  await page.locator('.catalog-item').first().click();
  await expect(dialog).toContainText('The household is still on sample data');
  await expect(dialog.getByRole('button', { name: 'Start with my own data' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  // The admin has started with real data: their accounts, none of them the member's to see.
  store.save({ ...demoWorkspace(), demo: false });
  await page.goto(`${base}/#/sources`);
  await page.reload();
  await expect(pension).toBeVisible();
  await pension.click();
  await dialog.getByRole('textbox', { name: 'Fund name' }).fill('Example Member Fund');
  await dialog.getByRole('textbox', { name: 'Code' }).fill('GB00EXAMPLE88');
  await dialog.getByRole('button', { name: 'Use this fund' }).click();
  await dialog.getByRole('textbox', { name: 'How many' }).fill('4');
  await dialog.getByRole('textbox', { name: 'Price per unit' }).fill('2.50');
  await dialog.getByRole('combobox', { name: 'Pension pot' }).click();
  await page.getByRole('option', { name: 'A new pot' }).click();
  await dialog.getByRole('textbox', { name: 'Pot name' }).fill('Example member pot');
  await dialog.getByRole('button', { name: 'My employer', exact: true }).click();
  await dialog.getByLabel('Date', { exact: true }).fill('2026-09-01');
  await dialog.getByRole('combobox', { name: 'Currency' }).click();
  await page.getByRole('option', { name: /GBP/ }).first().click();
  await dialog.getByRole('button', { name: 'Add holding' }).click();
  await expect(dialog).toHaveCount(0);
  // What the member is served holds their pot and none of the admin's accounts.
  const { accounts } = await (await page.request.get(`${base}/api/workspace`)).json();
  const names = accounts.map((a: { name: string }) => a.name);
  expect(names).toContain('Example member pot');
  for (const name of sample) expect(names).not.toContain(name);
  const pot = accounts.find((a: { name: string }) => a.name === 'Example member pot');
  expect(pot.currency).toBe('GBP');
  expect(pot.amount).toBe('10.00');
  // Its page names the employer's buy, and nothing of the admin's shows anywhere on Investments.
  await page.goto(`${base}/#/investments/${pot.id}`);
  const paid = page.locator('.card').filter({ hasText: 'Paid in' }).first();
  // £10 paid by the employer, in the page's euros at the sample rate; nothing paid by the member.
  await expect(paid).toContainText(/By your employer\s*€12\.50/);
  await expect(paid).toContainText(/By you\s*€0\.00/);
  await page.goto(`${base}/#/investments`);
  await expect(page.locator('main')).toContainText('Example member pot');
  for (const name of sample) await expect(page.locator('main')).not.toContainText(name);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('a member’s second pot with the same fund stays its own, and a currency with no daily rate is refused in plain words', async ({
  page,
}) => {
  // The admin has started with real data.
  store.save({ ...demoWorkspace(), demo: false });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${base}/#/sources`);
  await page.locator('input[type="password"]').fill(MEMBER);
  await page.locator('input[type="password"]').press('Enter');
  const dialog = page.getByRole('dialog');
  const addPot = async (fund: string, code: string, units: string, price: string, pot: string, currency: RegExp) => {
    await page.goto(`${base}/#/sources`);
    await page.reload();
    const pension = page.locator('.catalog-item').filter({ hasText: 'A pension pot' });
    const more = page.getByRole('button', { name: 'Add a source', exact: true });
    await expect(pension.or(more).first()).toBeVisible();
    if (!(await pension.isVisible())) await more.click();
    await pension.click();
    await dialog.getByRole('textbox', { name: 'Fund name' }).fill(fund);
    await dialog.getByRole('textbox', { name: 'Code' }).fill(code);
    await dialog.getByRole('button', { name: 'Use this fund' }).click();
    await dialog.getByRole('textbox', { name: 'How many' }).fill(units);
    await dialog.getByRole('textbox', { name: 'Price per unit' }).fill(price);
    await dialog.getByRole('combobox', { name: 'Pension pot' }).click();
    await page.getByRole('option', { name: 'A new pot' }).click();
    await dialog.getByRole('textbox', { name: 'Pot name' }).fill(pot);
    await dialog.getByRole('button', { name: 'Me', exact: true }).click();
    await dialog.getByLabel('Date', { exact: true }).fill('2026-09-15');
    await dialog.getByRole('combobox', { name: 'Currency' }).click();
    await page.getByRole('option', { name: currency }).first().click();
    await dialog.getByRole('button', { name: 'Add holding' }).click();
  };
  await addPot('Example Member Fund', 'GB00EXAMPLE88', '4', '2.50', 'Example member pot', /GBP/);
  await expect(dialog).toHaveCount(0);
  // The same fund, in a second pot of its own.
  await addPot('Example Member Fund', 'GB00EXAMPLE88', '20', '2.00', 'Example second pot', /GBP/);
  await expect(dialog).toHaveCount(0);
  // A currency with no daily rate: refused in plain words, the form kept, nothing created.
  await addPot('Example Krona Fund', 'SE00EXAMPLE11', '5', '2.00', 'Example krona pot', /SEK/);
  await expect(dialog.getByRole('alert')).toContainText('No daily exchange rate for SEK yet');
  await expect(dialog.getByRole('textbox', { name: 'Pot name' })).toHaveValue('Example krona pot');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  const { accounts } = await (await page.request.get(`${base}/api/workspace`)).json();
  const pot = (name: string) => accounts.find((a: { name: string }) => a.name === name);
  expect(pot('Example member pot')?.amount).toBe('10.00');
  expect(pot('Example second pot')?.amount).toBe('40.00');
  expect(pot('Example second pot')?.id).not.toBe(pot('Example member pot')?.id);
  expect(pot('Example krona pot')).toBeUndefined();
  for (const name of sample) expect(accounts.map((a: { name: string }) => a.name)).not.toContain(name);
  // On a day with no pound rate, each pot keeps the rate saved with it: a figure, never zero, on a phone.
  await page.route('**/api/fx', async route => {
    const answer = await (await route.fetch()).json();
    delete answer.rates.GBP;
    await route.fulfill({ json: answer });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${base}/#/assets`);
  const investments = page.getByRole('region', { name: 'Investments' });
  await expect(investments.locator('.group-head .num')).toHaveText('€62.50');
  await expect(investments).toContainText('£40.00');
  await expect(page.locator('main')).not.toContainText('€0.00');
  expect(await fitsWidth(page)).toBeTruthy();
});
