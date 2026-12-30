// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The sharing pack: choose parts, preview the file itself, and save exactly what was previewed; names can be left
// out, and any change asks for a new preview first.
import { readFile } from 'node:fs/promises';

import { expect, test } from './clock';
import { fitsWidth } from './setup';

for (const [width, colorScheme] of [
  [390, 'dark'],
  [1280, 'light'],
] as const) {
  test(`a sharing pack is previewed, then saved as previewed, at ${width} in ${colorScheme}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const accounts = (await (await page.request.get('/api/workspace')).json()) as {
      accounts: { name: string; institution?: string; kind: string }[];
    };
    const named = accounts.accounts.find(a => a.kind === 'Cash')!;
    await page.goto('/#/settings/data');
    await page.getByRole('button', { name: 'Make a pack' }).click();
    const dialog = page.getByRole('dialog', { name: 'Sharing pack' });
    const save = dialog.getByRole('button', { name: 'Save the file' });
    await expect(save).toBeDisabled();
    await dialog.getByLabel('Investments').check();
    await dialog.getByLabel('A note at the top (optional)').fill('For our <b>adviser</b>.');
    await dialog.getByRole('button', { name: 'Preview' }).click();
    const file = page.frameLocator('iframe.pack-preview');
    await expect(file.getByRole('heading', { name: 'Money summary' })).toBeVisible();
    for (const part of [
      'Net worth and its months',
      'Accounts and balances',
      'Debts',
      'Investments',
      'Spending by category',
    ]) {
      await expect(file.getByRole('heading', { name: part })).toBeVisible();
    }
    await expect(file.getByRole('heading', { name: 'Goals' })).toHaveCount(0);
    // A note is text, never markup.
    await expect(file.getByText('For our <b>adviser</b>.')).toBeVisible();
    await expect(file.locator('body')).toContainText(named.name);
    expect(await fitsWidth(page)).toBe(true);

    // A change asks for a new preview before anything can be saved.
    await dialog.getByLabel('Leave out account names and banks').check();
    await expect(save).toBeDisabled();
    await expect(page.locator('iframe.pack-preview')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Preview' }).click();
    await expect(file.getByText(/Cash account 1/).first()).toBeVisible();
    await expect(file.locator('body')).not.toContainText(named.name);
    const shown = await page.locator('iframe.pack-preview').getAttribute('srcdoc');

    const download = page.waitForEvent('download');
    await save.click();
    const path = testInfo.outputPath('pack.html');
    await (await download).saveAs(path);
    const saved = await readFile(path, 'utf8');
    expect(saved).toBe(shown);
    expect(saved).not.toContain('<script');
    expect(saved).toContain("default-src 'none'");
    expect(saved).not.toContain(named.name);
  });
}

test('a preview still on its way when a choice changes is dropped, never shown or saved', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  let release: () => void = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  await page.route('**/api/export/pack', async route => {
    await held;
    await route.continue();
  });
  await page.goto('/#/settings/data');
  await page.getByRole('button', { name: 'Make a pack' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sharing pack' });
  await dialog.getByRole('button', { name: 'Preview' }).click();
  await dialog.getByLabel('Leave out account names and banks').check();
  release();
  await expect(dialog.getByRole('button', { name: 'Preview' })).toBeEnabled();
  await expect(page.locator('iframe.pack-preview')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Save the file' })).toBeDisabled();
});

test('a note typed for the pack isn’t lost to a stray Escape, and once saved the dialog just closes', async ({
  page,
}) => {
  await page.goto('/#/settings/data');
  await page.getByRole('button', { name: 'Make a pack' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sharing pack' });
  const note = dialog.getByLabel('A note at the top (optional)');
  await note.fill('For the mortgage meeting.');
  await page.keyboard.press('Escape');
  await dialog.getByRole('button', { name: 'Keep editing' }).click();
  await expect(note).toHaveValue('For the mortgage meeting.');
  await dialog.getByRole('button', { name: 'Preview' }).click();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Save the file' }).click();
  await download;
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});
