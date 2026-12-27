// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// An open dialog owns a step in the history: Back (the browser's, Android's, an iPhone's edge swipe) closes it first,
// as its Cancel does, and leaves the page; typing is never lost to Back.
import { expect, type Page, test } from './clock';
import { accountAction } from './controls';

/** The history as the page sees it: how many entries, and how many dialog steps the current one stands on. */
const history = (page: Page) =>
  page.evaluate(() => ({
    length: window.history.length,
    dialogs: (window.history.state as { dialogs?: number } | null)?.dialogs ?? 0,
  }));

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/cash-flow');
  await expect(page.getByRole('heading', { name: 'Cash flow', exact: true, level: 1 })).toBeVisible();
  await page.goto('/#/assets');
});

test('Back closes a dialog and keeps the page; typed words are asked about first; the next Back changes the page', async ({
  page,
}) => {
  const dialog = page.getByRole('dialog', { name: 'Apartment', exact: true });
  const heading = page.getByRole('heading', { name: 'Cash flow', exact: true, level: 1 });

  // Nothing typed: Back closes it, and the page stays.
  const before = await history(page);
  await accountAction(page, 'Apartment', 'Edit');
  await expect(dialog).toBeVisible();
  expect(await history(page)).toEqual({ length: before.length + 1, dialogs: 1 });
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/#\/assets$/);
  await expect(page.getByRole('button', { name: /^Apartment\b/ })).toBeVisible();

  // Typed words: Back asks, as Cancel does, and a second Back still doesn't pass the dialog.
  await accountAction(page, 'Apartment', 'Edit');
  await dialog.getByLabel('Name', { exact: true }).fill('Synthetic home');
  await page.goBack();
  const ask = dialog.getByRole('alertdialog', { name: 'Discard what you typed?' });
  await expect(ask).toBeVisible();
  await expect(page).toHaveURL(/#\/assets$/);
  await page.goBack();
  await expect(ask).toBeVisible();
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('Synthetic home');
  await ask.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/#\/assets$/);

  // Closed by its own button: its step goes with it, so the next Back changes the page.
  await accountAction(page, 'Apartment', 'Edit');
  await expect(dialog).toBeVisible();
  await expect.poll(() => history(page)).toEqual({ length: before.length + 1, dialogs: 1 });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  // Its step is gone once the history stands on the page again (quicker than any person presses Back), and the next
  // dialog takes the same place rather than adding to the history.
  await expect.poll(() => history(page)).toEqual({ length: before.length + 1, dialogs: 0 });
  await accountAction(page, 'Apartment', 'Edit');
  await expect(dialog).toBeVisible();
  expect(await history(page)).toEqual({ length: before.length + 1, dialogs: 1 });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect.poll(() => history(page)).toEqual({ length: before.length + 1, dialogs: 0 });
  await page.goBack();
  await expect(heading).toBeVisible();
  await expect(page).toHaveURL(/#\/cash-flow$/);
});

test('a settings section keeps its own step: Back closes a dialog there, then returns to the list', async ({
  page,
}) => {
  await page.goto('/#/settings');
  const list = page.getByRole('heading', { name: 'Settings', exact: true, level: 1 });
  await expect(list).toBeVisible();
  await page.getByRole('button', { name: 'Data & backups', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Back to Settings', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Erase everything/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Back to Settings', exact: true })).toBeVisible();
  await page.goBack();
  await expect(list).toBeVisible();
  await expect(page.getByRole('button', { name: /^Back to / })).toHaveCount(0);
});

test.describe('in the interface preview', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/#/settings/components');
    await expect(preview(page)).toBeVisible();
  });
  const preview = (page: Page) => page.getByRole('heading', { name: 'Interface preview', exact: true, level: 1 });
  const sample = (page: Page) => page.getByRole('dialog', { name: 'Sample dialog', exact: true });
  const second = (page: Page) => page.getByRole('dialog', { name: 'Second sample dialog', exact: true });
  const inner = (page: Page) => page.getByRole('dialog', { name: 'Inner dialog', exact: true });
  const open = async (page: Page) => {
    await page.getByRole('button', { name: 'Open sample dialog', exact: true }).first().click();
    await expect(sample(page)).toBeVisible();
  };
  const assetsAgain = async (page: Page) => {
    await page.goBack();
    await expect(page).toHaveURL(/#\/assets$/);
  };

  test('a dialog replaced by another in one step hands over its step: one Back closes the second', async ({ page }) => {
    const before = await history(page);
    await open(page);
    await sample(page).getByRole('button', { name: 'Next sample', exact: true }).click();
    await expect(second(page)).toBeVisible();
    await expect(sample(page)).toHaveCount(0);
    await expect.poll(() => history(page)).toEqual({ length: before.length + 1, dialogs: 1 });
    await page.goBack();
    await expect(second(page)).toHaveCount(0);
    await expect(preview(page)).toBeVisible();
    expect(await history(page)).toEqual({ length: before.length + 1, dialogs: 0 });
    await assetsAgain(page);
  });

  test('nested: Back closes the inner dialog only, and closing the inner one leaves the outer one its step', async ({
    page,
  }) => {
    const before = await history(page);
    await open(page);
    await sample(page).getByRole('button', { name: 'Open inner dialog', exact: true }).click();
    await expect(inner(page)).toBeVisible();
    expect(await history(page)).toEqual({ length: before.length + 2, dialogs: 2 });
    await page.goBack();
    await expect(inner(page)).toHaveCount(0);
    await expect(sample(page)).toBeVisible();
    expect(await history(page)).toEqual({ length: before.length + 2, dialogs: 1 });
    // Again, closed by its own button this time: the outer one keeps its step.
    await sample(page).getByRole('button', { name: 'Open inner dialog', exact: true }).click();
    await expect(inner(page)).toBeVisible();
    expect(await history(page)).toEqual({ length: before.length + 2, dialogs: 2 });
    await inner(page).getByRole('button', { name: 'Close sample', exact: true }).click();
    await expect(inner(page)).toHaveCount(0);
    await expect.poll(() => history(page)).toEqual({ length: before.length + 2, dialogs: 1 });
    await expect(sample(page)).toBeVisible();
    await page.goBack();
    await expect(sample(page)).toHaveCount(0);
    await expect(preview(page)).toBeVisible();
    await assetsAgain(page);
  });

  test('two quick Backs close two dialogs, and the page stays', async ({ page }) => {
    await open(page);
    await sample(page).getByRole('button', { name: 'Open inner dialog', exact: true }).click();
    await expect(inner(page)).toBeVisible();
    await page.goBack();
    await page.goBack();
    await expect(inner(page)).toHaveCount(0);
    await expect(sample(page)).toHaveCount(0);
    await expect(preview(page)).toBeVisible();
    expect((await history(page)).dialogs).toBe(0);
    await assetsAgain(page);
  });

  test('a reload with a dialog open lands on the page, and the next Back changes it', async ({ page }) => {
    const before = await history(page);
    await open(page);
    await page.reload();
    await expect(preview(page)).toBeVisible();
    await expect(sample(page)).toHaveCount(0);
    await expect.poll(() => history(page)).toEqual({ length: before.length + 1, dialogs: 0 });
    await assetsAgain(page);
  });
});

test('a page chosen from inside a dialog takes the dialog’s step: one Back returns', async ({ page }) => {
  // The bell in a bar (on a phone the alerts open from More, a dialog of its own first).
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/cash-flow');
  await expect(page.getByRole('heading', { name: 'Cash flow', exact: true, level: 1 })).toBeVisible();
  const before = await history(page);
  await page
    .getByRole('button', { name: /^Alerts(?: \(\d+\))?$/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog', { name: 'Alerts', exact: true });
  await expect(dialog).toBeVisible();
  expect(await history(page)).toEqual({ length: before.length + 1, dialogs: 1 });
  await dialog.getByRole('button', { name: 'Alert settings', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/#\/settings\/alerts$/);
  await expect.poll(() => history(page)).toEqual({ length: before.length + 1, dialogs: 0 });
  await page.goBack();
  await expect(page).toHaveURL(/#\/cash-flow$/);
  await expect(page.getByRole('heading', { name: 'Cash flow', exact: true, level: 1 })).toBeVisible();
});

// Closing a dialog takes its step away with a step back, which lands a moment later. A page chosen, or an address
// typed, in that moment stays: the step back never undoes it. The step back is held for 150 ms here, so the page
// change always comes first.
for (const how of ['typed', 'chosen'] as const) {
  test(`a page ${how} just as a dialog closes is the page shown`, async ({ page }) => {
    const dialog = page.getByRole('dialog', { name: 'Apartment', exact: true });
    await accountAction(page, 'Apartment', 'Edit');
    await expect(dialog).toBeVisible();
    await page.evaluate(() => {
      const go = window.history.go.bind(window.history);
      window.history.go = (delta?: number) => void window.setTimeout(() => go(delta), 150);
    });
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    if (how === 'typed') {
      await page.evaluate(() => (window.location.hash = '#/cash-flow'));
    } else {
      await page
        .getByRole('navigation', { name: 'Quick navigation' })
        .getByRole('button', { name: 'Cash flow' })
        .click();
    }
    await page.waitForTimeout(400);
    await expect(page).toHaveURL(/#\/cash-flow$/);
    await expect(page.getByRole('heading', { name: 'Cash flow', exact: true, level: 1 })).toBeVisible();
    expect((await history(page)).dialogs).toBe(0);
    // Back returns to the page the dialog was on, its address and what is shown agreeing; no dialog's step is met.
    await page.goBack();
    await page.waitForTimeout(400);
    await expect(page).toHaveURL(/#\/assets$/);
    await expect(page.getByRole('heading', { name: 'Accounts & assets', exact: true, level: 1 })).toBeVisible();
    expect((await history(page)).dialogs).toBe(0);
  });
}
