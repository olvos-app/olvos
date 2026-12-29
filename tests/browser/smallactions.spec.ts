// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Small actions do what they say, once: search keeps the keyboard, a held key and a double press count once, and a
// list says which of its options is next.
import { expect, test } from './clock';
import { loadWorkspace } from './setup';

test.beforeEach(async ({ page }) => {
  await loadWorkspace(page);
});

test('search keeps the keyboard inside, and Escape closes it wherever the focus is', async ({ page }) => {
  await page.goto('/#/overview');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
  const search = page.getByRole('dialog', { name: /search/i });
  await search.getByRole('combobox').fill('overview');
  // Every group is named once.
  const groups = await search.locator('.palette-group').allTextContents();
  expect(new Set(groups).size).toBe(groups.length);
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Tab');
    const outside = await page.evaluate(
      () => document.activeElement !== document.body && !document.activeElement?.closest('.palette'),
    );
    expect(outside).toBe(false);
  }
  // Wherever Tab has left the focus: in Safari that can be the page itself.
  await page.keyboard.press('Escape');
  await expect(search).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+k');
  // The microphone, in the browsers that have one.
  const speak = search.getByRole('button').first();
  if (await speak.count()) await speak.focus();
  await page.keyboard.press('Escape');
  await expect(search).toHaveCount(0);
});

test('adding a repeating payment twice in a hurry adds it once', async ({ page }) => {
  let asked = 0;
  await page.route('**/api/recurring/add', async route => {
    asked++;
    await new Promise(resolve => setTimeout(resolve, 400));
    await route.fulfill({ json: { ok: true } });
  });
  await page.goto('/#/cash-flow');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Recurring', exact: false }) });
  await card.getByRole('button', { name: 'Add', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Synthetic gym');
  await dialog.getByLabel(/^Amount/).fill('20');
  const add = dialog.getByRole('button', { name: 'Add', exact: true });
  await add.dblclick();
  await expect(dialog).toHaveCount(0);
  expect(asked).toBe(1);
});

test('a searchable list names the option the arrow keys are on', async ({ page }) => {
  await page.goto('/#/settings/display');
  await page
    .getByRole('combobox', { name: /currency/i })
    .first()
    .click();
  const field = page.locator('.select-content.searchable input');
  await field.fill('dollar');
  await page.keyboard.press('ArrowDown');
  const active = await field.getAttribute('aria-activedescendant');
  await expect(page.locator(`[id="${active}"]`)).toHaveAttribute('data-highlighted', '');
});
