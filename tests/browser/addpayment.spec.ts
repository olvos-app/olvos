// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A payment added by hand, and a receipt read into the form: only after a yes for the provider, a draft to check, and
// nothing saved until Add.
import { expect, test } from './clock';
import { fitsWidth, loadWorkspace, setUpAssistant } from './setup';

const account = (id: string, name: string, extra = {}) => ({
  id,
  name,
  institution: 'Example',
  kind: 'Cash',
  currency: 'EUR',
  amount: '120.00',
  asOf: '2026-10-20',
  fx: '1',
  fxDate: '2026-10-20',
  ...extra,
});
const workspace = {
  version: 1,
  demo: false,
  accounts: [
    account('wallet', 'Wallet'),
    account('dollars', 'Dollar wallet', { currency: 'USD' }),
    account('bank', 'Everyday', {
      source: { providerId: 'example', connectionId: 'c1', externalAccountId: 'a1', asOf: '2026-10-20T08:00:00Z' },
    }),
  ],
  transactions: [],
};
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

for (const [width, colorScheme] of [
  [390, 'dark'],
  [1280, 'light'],
] as const) {
  test(`a payment by hand, filled from a receipt, at ${width} in ${colorScheme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await loadWorkspace(page, workspace);
    await setUpAssistant(page);
    expect((await page.request.post('/api/receipts/allow', { data: { enabled: false } })).ok()).toBeTruthy();
    await page.goto('/#/cash-flow');
    // The page's main action on every screen.
    await page.getByRole('button', { name: 'Add a payment' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a payment' });
    // Only the accounts no connection feeds are offered.
    await expect(dialog.getByRole('combobox', { name: 'Account' })).toContainText('Wallet (EUR)');
    await dialog.getByRole('combobox', { name: 'Account' }).click();
    await expect(page.getByRole('option')).toHaveCount(2);
    await page.keyboard.press('Escape');
    // No photo goes before a yes.
    await expect(dialog.getByRole('button', { name: 'Read a receipt' })).toHaveCount(0);
    await expect(dialog).toContainText('The photo is read on your own machine. Olvos doesn’t save it.');
    await dialog.getByRole('switch', { name: 'Read receipts with Ollama' }).click();
    await expect(dialog.getByRole('switch', { name: 'Read receipts with Ollama' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    // Asked for too early, what the receipt then fills in no longer says it is missing.
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(dialog.getByText('Fill this in.')).toHaveCount(2);
    await dialog.locator('input[type=file]').setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: PNG });
    await expect(dialog.getByRole('status')).toContainText('check them before adding');
    await expect(dialog.getByLabel('What it was for')).toHaveValue('Corner Bakery');
    await expect(dialog.getByLabel('Amount (EUR)')).toHaveValue('7.40');
    await expect(dialog.getByText('Fill this in.')).toHaveCount(0);
    await expect(dialog.getByLabel('Day')).toHaveValue('2026-10-18');
    // A draft is never saved by itself.
    const kept = await page.request.post('/api/transactions', { data: {} });
    expect(await kept.json()).toMatchObject({ total: 0 });
    // A euro receipt's amount never stays with a dollar account: it moves to the note, and comes back empty.
    await dialog.getByRole('combobox', { name: 'Account' }).click();
    await page.getByRole('option', { name: 'Dollar wallet (USD)' }).click();
    await expect(dialog.getByLabel('Amount (USD)')).toHaveValue('');
    await expect(dialog.getByLabel('Note')).toHaveValue('Receipt total: 7.40 EUR');
    await dialog.getByRole('combobox', { name: 'Account' }).click();
    await page.getByRole('option', { name: 'Wallet (EUR)' }).click();
    // A second photo takes back what the first one filled in, and keeps what the person typed. This one names no
    // shop, so none is left from the bakery to be saved under it.
    await dialog.getByLabel('Note').fill(`Paid in cash\n${await dialog.getByLabel('Note').inputValue()}`);
    await page.route('**/api/receipts/read', route =>
      route.fulfill({ json: { merchant: null, date: '2026-10-19', total: '12.30', currency: 'EUR' } }),
    );
    await dialog.locator('input[type=file]').setInputFiles({ name: 'second.png', mimeType: 'image/png', buffer: PNG });
    await expect(dialog.getByLabel('Amount (EUR)')).toHaveValue('12.30');
    await expect(dialog.getByLabel('What it was for')).toHaveValue('');
    await expect(dialog.getByLabel('Note')).toHaveValue('Paid in cash');
    await page.unroute('**/api/receipts/read');
    await dialog.getByLabel('What it was for').fill('Corner Bakery');
    await dialog.getByLabel('Amount (EUR)').fill('7.40');
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Corner Bakery').first()).toBeVisible();
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(scroll).toBeLessThanOrEqual(0);
  });
}

test('a payment added by hand is corrected, then deleted after asking, on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadWorkspace(page, workspace);
  const added = await page.request.post('/api/transactions/add', {
    data: { accountId: 'wallet', date: '2026-10-19', amount: '12.34', kind: 'Expense', description: 'Zebra cafe' },
  });
  expect(added.ok()).toBeTruthy();
  await page.goto('/#/cash-flow');
  await page.getByRole('button', { name: 'Zebra cafe' }).click();
  await page.getByRole('dialog', { name: 'Zebra cafe' }).getByRole('button', { name: 'Change payment' }).click();
  const form = page.getByRole('dialog', { name: 'Change a payment' });
  await expect(form.getByRole('combobox', { name: 'Account' })).toContainText('Wallet (EUR)');
  await expect(form.getByLabel('Amount (EUR)')).toHaveValue('12.34');
  await expect(form.getByRole('combobox', { name: 'Category' })).toHaveCount(0);
  await form.getByLabel('Amount (EUR)').fill('21.43');
  await form.getByLabel('What it was for').fill('Zebra bar');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);
  const row = page.getByRole('row').filter({ hasText: 'Zebra bar' });
  await expect(row).toContainText('21.43');
  expect(await fitsWidth(page)).toBe(true);
  await page.getByRole('button', { name: 'Zebra bar' }).click();
  const details = page.getByRole('dialog', { name: 'Zebra bar' });
  await details.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(details).toContainText('The payment goes for good.');
  await details.getByRole('button', { name: 'Delete payment' }).click();
  await expect(details).toHaveCount(0);
  await expect(page.getByText('Zebra bar')).toHaveCount(0);
});
