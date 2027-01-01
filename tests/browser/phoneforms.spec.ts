// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a form refuses or asks is seen whole: in view, marked at its field, and never under the pinned buttons.
import type { Locator, Page } from '@playwright/test';

import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { chooseView } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

/** Nothing is drawn over the element: a press at its middle and near its edges lands on it. */
const uncovered = (el: Locator) =>
  el.evaluate(node => {
    const r = node.getBoundingClientRect();
    return [0.15, 0.5, 0.85].every(at => {
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height * at);
      return Boolean(hit && (node.contains(hit) || hit.contains(node)) && !hit.matches('.form-actions'));
    });
  });
const own = async (page: Page) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadWorkspace(page, { ...demoWorkspace(), demo: false });
};

test('a budget that isn’t an amount is marked, said and brought into view on a phone', async ({ page }) => {
  await own(page);
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Everything');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Budgets' }) });
  await card.getByRole('button', { name: /^(Edit|Set budgets)$/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Monthly budgets' });
  const housing = dialog.getByRole('textbox', { name: 'Housing monthly budget' });
  await housing.fill('abc');
  const last = dialog.getByRole('textbox', { name: /monthly budget$/ }).last();
  const save = dialog.getByRole('button', { name: 'Save budgets' });
  // Refused once, and again from the far end of the form.
  for (let i = 0; i < 2; i++) {
    await last.focus();
    await save.click();
    await expect(housing).toBeFocused();
  }
  await expect(housing).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByText('Enter a number.')).toBeInViewport({ ratio: 1 });
  await housing.fill('900');
  await expect(dialog.getByText('Enter a number.')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Save budgets' }).click();
  await expect(dialog).toHaveCount(0);
});

test('the discard question covers the buttons, and nothing shows through or over it', async ({ page }) => {
  await own(page);
  await page.goto('/#/assets');
  await page
    .getByRole('button', { name: /^Add account or asset/ })
    .first()
    .click();
  await page.getByRole('button', { name: /Bank or cash/ }).click();
  const add = page.getByRole('dialog', { name: 'Add bank or cash' });
  await add.getByRole('textbox', { name: 'Name' }).fill('Synthetic');
  await page.keyboard.press('Escape');
  const ask = add.getByRole('alertdialog', { name: 'Discard what you typed?' });
  for (const part of [ask.getByText('Discard what you typed?'), ...(await ask.getByRole('button').all())]) {
    await expect(part).toBeInViewport({ ratio: 1 });
    expect(await uncovered(part)).toBe(true);
  }
  const gap = await ask.evaluate(el => Math.abs(innerHeight - el.getBoundingClientRect().bottom));
  expect(gap).toBeLessThan(2);
});

test('at twice the text size a payment’s amount and category stay whole', async ({ page }) => {
  await own(page);
  await page.goto('/#/cash-flow');
  await expect(page.locator('.transactions-table tbody tr').first()).toBeVisible();
  // As the phone app sets it for a system text size of 200% (src/lib/textsize.ts).
  await page.evaluate(() => {
    const root = document.documentElement;
    root.style.setProperty('font-size', '200%');
    root.style.setProperty('--text-beyond', '1.6');
    root.toggleAttribute('data-text-beyond', true);
  });
  const cut = await page.locator('.transactions-table td.amount').evaluateAll(
    cells =>
      cells.filter(cell => {
        const box = cell.closest('.table-wrap')!.getBoundingClientRect();
        return [...cell.querySelectorAll(':scope > span, .chip')].some(
          el => el.getBoundingClientRect().right > box.right + 1,
        );
      }).length,
  );
  expect(cut).toBe(0);
  expect(await fitsWidth(page)).toBe(true);
});
