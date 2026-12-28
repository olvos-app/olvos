// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Notes on the net worth timeline: add one, see it marked on the chart, change it, remove it.
import { expect, type Page, test } from './clock';
import { choose } from './controls';

/** Notes is in the net worth chart's View menu, named with how many there are. */
async function notes(page: Page, name: string) {
  await page.locator('.hero .chart-view').click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

test('a note is added to the net worth chart, changed, kept across a reload, and removed', async ({ page }) => {
  await page.goto('/#/');
  const chart = page.locator('.hero-chart');
  await expect(chart.locator('.plot-mark')).toHaveCount(0);
  await notes(page, 'Notes');
  const dialog = page.getByRole('dialog', { name: 'Notes on your net worth' });
  const day = await page.evaluate(() => new Date(Date.now() - 20 * 86_400_000).toISOString().slice(0, 10));
  await dialog.getByLabel('Date').fill(day);
  await dialog.getByRole('textbox', { name: 'Note' }).fill('Synthetic flat bought');
  await dialog.getByRole('button', { name: 'Add note' }).click();
  await expect(dialog.getByRole('listitem')).toContainText('Synthetic flat bought');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  // The menu names how many there are.
  await page.locator('.hero .chart-view').click();
  await expect(page.getByRole('menuitem', { name: '1 note', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(chart.locator('.plot-mark')).toHaveCount(1);
  await expect(chart).toContainText('Your notes');
  // Words put in at one go (a paste) are guarded like typed ones.
  await notes(page, '1 note');
  await dialog.getByRole('textbox', { name: 'Note' }).evaluate(input => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input, 'Synthetic pasted words');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('alertdialog', { name: 'Discard what you typed?' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Discard' }).click();
  await expect(dialog).toHaveCount(0);
  await notes(page, '1 note');
  await dialog.getByRole('button', { name: 'Edit note: Synthetic flat bought' }).click();
  await dialog.getByRole('textbox', { name: 'Note' }).fill('Synthetic flat reserved');
  await expect(dialog.getByRole('button', { name: 'Edit note: Synthetic flat bought' })).toBeDisabled();
  await expect(dialog).toContainText('Save or cancel this note to edit another.');
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('alertdialog', { name: 'Discard what you typed?' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Keep editing' }).click();
  await dialog.getByRole('button', { name: 'Save note' }).click();
  await expect(dialog.getByRole('listitem')).toContainText('Synthetic flat reserved');
  await page.reload();
  await notes(page, '1 note');
  await dialog.getByRole('button', { name: 'Remove note: Synthetic flat reserved' }).click();
  await choose(dialog, 'Remove this note?', 'Keep');
  await expect(dialog.getByRole('listitem')).toContainText('Synthetic flat reserved');
  await dialog.getByRole('button', { name: 'Remove note: Synthetic flat reserved' }).click();
  await choose(dialog, 'Remove this note?', 'Remove');
  await expect(dialog).toContainText('No notes yet.');
  await page.keyboard.press('Escape');
  await expect(chart.locator('.plot-mark')).toHaveCount(0);
});

test('words typed while a note is saved stay, as a change to that note', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  await page.route(/\/api\/timeline\/notes\/save/, async route => {
    await held;
    await route.continue();
  });
  await page.goto('/#/');
  await notes(page, 'Notes');
  const dialog = page.getByRole('dialog', { name: 'Notes on your net worth' });
  const text = dialog.getByRole('textbox', { name: 'Note' });
  await text.fill('Synthetic flat');
  await dialog.getByRole('button', { name: 'Add note' }).click();
  await text.fill('Synthetic flat bought');
  release();
  await expect(dialog.getByRole('listitem')).toHaveCount(1);
  await expect(text).toHaveValue('Synthetic flat bought');
  await dialog.getByRole('button', { name: 'Save note' }).click();
  await expect(dialog.getByRole('listitem')).toHaveCount(1);
  await expect(dialog.getByRole('listitem')).toContainText('Synthetic flat bought');
  await expect(text).toHaveValue('');
  await dialog.getByRole('button', { name: 'Remove note: Synthetic flat bought' }).click();
  await choose(dialog, 'Remove this note?', 'Remove');
  await expect(dialog).toContainText('No notes yet.');
});
