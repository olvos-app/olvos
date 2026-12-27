// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// An open dialog is all there is: the page behind is inert, and while it asks whether to discard what was typed, only
// that question can be reached.
import { expect, test } from './clock';
import { EMPTY, loadWorkspace } from './setup';

test('a dialog shuts the page out, and its discard question shuts out the form until answered', async ({
  page,
  browserName,
}) => {
  await page.goto('/#/overview');
  const root = page.locator('#root');
  await expect(root).not.toHaveAttribute('inert');
  await page.locator('.hero .chart-view').click();
  await page.getByRole('menuitem', { name: 'Notes', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Notes on your net worth' });
  await expect(dialog).toBeVisible();
  await expect(root).toHaveAttribute('inert', '');
  // Tab goes round inside it.
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate(el => el.contains(document.activeElement))).toBe(true);
  }
  const note = dialog.getByRole('textbox', { name: 'Note' });
  await note.fill('Synthetic words');
  await page.keyboard.press('Escape');
  const ask = dialog.getByRole('alertdialog', { name: 'Discard what you typed?' });
  await expect(ask).toBeVisible();
  // Only the question: the form under it is inert, so Tab stays on its two buttons.
  expect(await note.evaluate(el => el.closest('[inert]') !== null)).toBe(true);
  // Safari's Tab skips buttons unless the person turns that on, so the buttons-only question is checked elsewhere.
  if (browserName !== 'webkit') {
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Tab');
      expect(await ask.evaluate(el => el.contains(document.activeElement))).toBe(true);
    }
  }
  // Keep editing goes back to the field the typing was in.
  await ask.getByRole('button', { name: 'Keep editing' }).click();
  await expect(note).toBeFocused();
  await expect(note).toHaveValue('Synthetic words');
  await page.keyboard.press('Escape');
  await dialog.getByRole('alertdialog').getByRole('button', { name: 'Discard' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(root).not.toHaveAttribute('inert');
});

test('Escape closes an open dropdown first, then the dialog around it', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Escape is a keyboard key');
  await page.goto('/#/planning');
  await page
    .getByRole('button', { name: /Set up my plan|Edit/ })
    .first()
    .click();
  const plan = page.getByRole('dialog', { name: 'Your investment plan' });
  await plan
    .getByRole('combobox', { name: /how often/ })
    .first()
    .click();
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(plan).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(plan).toHaveCount(0);

  await loadWorkspace(page, EMPTY);
  await page.goto('/#/investments');
  await page.reload();
  await page.getByRole('button', { name: 'Add a holding' }).first().click();
  const add = page.getByRole('dialog', { name: 'Add a holding' });
  await add.getByRole('combobox', { name: 'Asset' }).fill('exon');
  await expect(add.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(add.getByRole('listbox')).toHaveCount(0);
  await expect(add).toBeVisible();
  // Something was typed: closing asks first.
  await page.keyboard.press('Escape');
  await add
    .getByRole('alertdialog', { name: 'Discard what you typed?' })
    .getByRole('button', { name: 'Discard' })
    .click();
  await expect(add).toHaveCount(0);
});
