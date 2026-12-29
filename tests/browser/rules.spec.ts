// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Category rules with conditions, checked against the history before they're saved.
import { expect, type Page, test } from './clock';
import { fitsWidth } from './setup';

test('a rule gains conditions after a check against the history', async ({ page }) => {
  expect(
    (
      await page.request.post('/api/categories/rules', {
        data: { rules: [{ text: 'Supermarket', category: 'Groceries' }] },
      })
    ).ok(),
  ).toBeTruthy();
  await page.goto('/#/settings/categories');
  const conditions = page.getByRole('button', { name: 'Conditions for Supermarket', exact: true });
  await conditions.click();
  const editor = page.getByRole('group', { name: 'Conditions for Supermarket', exact: true });
  await editor.getByRole('combobox', { name: 'Direction', exact: true }).click();
  await page.getByRole('option', { name: 'Money out only', exact: true }).click();
  await editor.getByRole('textbox', { name: 'Amount up to', exact: true }).fill('500');
  const save = editor.getByRole('button', { name: 'Save conditions', exact: true });
  await expect(save).toBeDisabled();
  await editor.getByRole('button', { name: 'Check against history', exact: true }).click();
  await expect(editor.getByRole('status')).toContainText(/Matches \d+ transactions in your history/);
  await save.click();
  await expect(page.getByText('money out, up to 500')).toBeVisible();
  const saved = await (await page.request.get('/api/categories')).json();
  expect(saved.rules).toEqual([{ text: 'Supermarket', category: 'Groceries', kind: 'Expense', max: '500' }]);
});

test('a rule’s amounts are read in the region’s format: 1,234 is a thousand and more, never 1.234', async ({
  page,
}) => {
  expect(
    (
      await page.request.post('/api/categories/rules', {
        data: { rules: [{ text: 'Supermarket', category: 'Groceries' }] },
      })
    ).ok(),
  ).toBeTruthy();
  await page.goto('/#/settings/categories');
  await page.getByRole('button', { name: 'Conditions for Supermarket', exact: true }).click();
  const editor = page.getByRole('group', { name: 'Conditions for Supermarket', exact: true });
  await editor.getByRole('textbox', { name: 'Amount from', exact: true }).fill('1,234');
  await editor.getByRole('button', { name: 'Check against history', exact: true }).click();
  await editor.getByRole('button', { name: 'Save conditions', exact: true }).click();
  await expect.poll(async () => (await (await page.request.get('/api/categories')).json()).rules[0].min).toBe('1234');
});

test('a rule tags what it matches; the tag shows on the transactions and goes with the rule', async ({ page }) => {
  expect(
    (
      await page.request.post('/api/categories/rules', {
        data: { rules: [{ text: 'Supermarket', category: 'Groceries' }] },
      })
    ).ok(),
  ).toBeTruthy();
  await page.goto('/#/settings/categories');
  await page.getByRole('button', { name: 'Conditions for Supermarket', exact: true }).click();
  const editor = page.getByRole('group', { name: 'Conditions for Supermarket', exact: true });
  await editor.getByRole('textbox', { name: /^Tag\b/ }).fill('Weekly shop');
  await editor.getByRole('button', { name: 'Check against history', exact: true }).click();
  await editor.getByRole('button', { name: 'Save conditions', exact: true }).click();
  await expect(page.getByText('tagged “Weekly shop”')).toBeVisible();

  await page.goto('/#/cash-flow?q=weekly%20shop');
  const table = page.locator('.transactions-table');
  await expect(table.getByRole('button', { name: 'Weekly shop' }).first()).toBeVisible();

  expect((await page.request.post('/api/categories/rules', { data: { rules: [] } })).ok()).toBeTruthy();
  await page.reload();
  await expect(table.getByRole('button', { name: 'Weekly shop' })).toHaveCount(0);
});

test('a rule can be added in Settings, and it recategorises the history', async ({ page }) => {
  await page.goto('/#/settings/categories');
  const form = page.getByRole('form', { name: 'Add rule', exact: true });
  const add = form.getByRole('button', { name: 'Add rule', exact: true });
  await expect(add).toBeDisabled();
  await form.getByRole('textbox', { name: 'When the description contains', exact: true }).fill('Supermarket');
  await form.getByRole('combobox', { name: 'Category', exact: true }).click();
  await page.getByRole('option', { name: 'Groceries', exact: true }).click();
  await add.click();
  await expect(page.getByRole('status').filter({ hasText: /^Rule added\./ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Conditions for Supermarket', exact: true })).toBeVisible();
  const saved = await (await page.request.get('/api/categories')).json();
  expect(saved.rules).toEqual([{ text: 'Supermarket', category: 'Groceries' }]);
});

test('a long unbroken rule wraps inside its row and keeps its buttons in the card', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const text = 'SUPERMARKETCHAINWITHAVERYLONGNAMEWRITTENWITHOUTANYSPACESATALLONTHESTATEMENTLINE';
  expect(
    (await page.request.post('/api/categories/rules', { data: { rules: [{ text, category: 'Groceries' }] } })).ok(),
  ).toBeTruthy();
  await page.goto('/#/settings/categories');
  const conditions = page.getByRole('button', { name: `Conditions for ${text}`, exact: true });
  await expect(conditions).toBeVisible();
  const row = page.locator('.setting-row', { has: conditions });
  const [button, box] = await Promise.all([conditions.boundingBox(), row.boundingBox()]);
  expect(button!.x + button!.width).toBeLessThanOrEqual(box!.x + box!.width + 1);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('a check says how much money the change moves between categories', async ({ page }) => {
  expect(
    (
      await page.request.post('/api/categories/rules', {
        data: { rules: [{ text: 'Supermarket', category: 'Shopping' }] },
      })
    ).ok(),
  ).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/settings/categories');
  await page.getByRole('button', { name: 'Conditions for Supermarket', exact: true }).click();
  const editor = page.getByRole('group', { name: 'Conditions for Supermarket', exact: true });
  await editor.getByRole('textbox', { name: 'Amount up to', exact: true }).fill('1');
  await editor.getByRole('button', { name: 'Check against history', exact: true }).click();
  const status = editor.getByRole('status');
  await expect(status).toContainText('Over the last 12 months, at your share:');
  await expect(status.getByRole('listitem').first()).toContainText(/^Shopping to .+, \d+ payments?€?[\d,.]+/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

/** Two rules saved, and Settings → Categories open on them. */
async function twoRules(page: Page) {
  const rules = [
    { text: 'Supermarket', category: 'Groceries' },
    { text: 'Synthetic gym', category: 'Shopping' },
  ];
  expect((await page.request.post('/api/categories/rules', { data: { rules } })).ok()).toBeTruthy();
  await page.goto('/#/settings/categories');
}
const savedRules = async (page: Page) =>
  (await (await page.request.get('/api/categories')).json()).rules as { text: string; category: string }[];

test('a rule’s change waits for another rule’s, so neither undoes the other; one that fails keeps the editor open', async ({
  page,
}) => {
  await twoRules(page);
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  await page.route('**/api/categories/rules', async route => {
    await held;
    await route.fallback();
  });
  const first = page.getByRole('combobox', { name: 'Category for Supermarket', exact: true });
  const second = page.getByRole('combobox', { name: 'Category for Synthetic gym', exact: true });
  await first.click();
  await page.getByRole('option', { name: 'Shopping', exact: true }).click();
  await expect(second).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Delete rule Synthetic gym', exact: true })).toBeDisabled();
  // The one being saved keeps the focus.
  await expect(first).toBeFocused();
  release();
  await expect(second).toBeEnabled();
  await second.click();
  await page.getByRole('option', { name: 'Health', exact: true }).click();
  await expect.poll(async () => (await savedRules(page)).map(r => r.category)).toEqual(['Shopping', 'Health']);
  // Not saved: what was typed is still there to try again.
  await page.route('**/api/categories/rules', route =>
    route.fulfill({ status: 500, json: { error: 'Synthetic failure' } }),
  );
  await page.getByRole('button', { name: 'Conditions for Supermarket', exact: true }).click();
  const editor = page.getByRole('group', { name: 'Conditions for Supermarket', exact: true });
  await editor.getByRole('textbox', { name: 'Amount up to', exact: true }).fill('500');
  await editor.getByRole('button', { name: 'Check against history', exact: true }).click();
  await editor.getByRole('button', { name: 'Save conditions', exact: true }).click();
  await expect(page.getByText('Synthetic failure')).toBeVisible();
  await expect(editor.getByRole('textbox', { name: 'Amount up to', exact: true })).toHaveValue('500');
});

test('a rule edited while it is being checked has to be checked again', async ({ page }) => {
  await twoRules(page);
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  await page.route('**/api/categories/rules/preview', async route => {
    await held;
    await route.fallback();
  });
  await page.getByRole('button', { name: 'Conditions for Supermarket', exact: true }).click();
  const editor = page.getByRole('group', { name: 'Conditions for Supermarket', exact: true });
  const upTo = editor.getByRole('textbox', { name: 'Amount up to', exact: true });
  await upTo.fill('500');
  const answer = page.waitForResponse('**/api/categories/rules/preview');
  await editor.getByRole('button', { name: 'Check against history', exact: true }).click();
  await upTo.fill('5');
  release();
  await answer;
  await page.waitForTimeout(150);
  await expect(editor.getByRole('status')).toHaveCount(0);
  await expect(editor.getByRole('button', { name: 'Save conditions', exact: true })).toBeDisabled();
});
