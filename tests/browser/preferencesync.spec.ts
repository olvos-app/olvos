// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// How Olvos looks follows a person to another device: a choice made in one browser is there in a fresh one. Choices
// about one screen or moment (hidden amounts) stay on the device they were made on.
import { expect, type Page, test } from './clock';

const values = async (page: Page) => (await (await page.request.get('/api/preferences')).json()).values ?? {};
/** Choices made on another device, saved as an earlier app does: the whole set. */
const chosenElsewhere = async (page: Page, changes: Record<string, string>) =>
  page.request.post('/api/preferences', { data: { values: { ...(await values(page)), ...changes } } });

test('appearance chosen in one browser is there in another; hidden amounts stay behind', async ({
  page,
  otherBrowser,
}) => {
  await page.goto('/#/settings/appearance');
  await page
    .getByRole('radio', { name: /Slate/ })
    .or(page.getByRole('button', { name: /Slate/ }))
    .first()
    .click();
  await page.getByRole('button', { name: 'Compact', exact: true }).click();
  await page.keyboard.press('Shift+H');
  await expect(page.locator('html')).toHaveAttribute('data-preset', 'slate');
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  await expect
    .poll(async () => (await (await page.request.get('/api/preferences')).json()).values?.['olvos-density'])
    .toBe('compact');

  const other = await otherBrowser();
  const second = await other.newPage();
  await second.goto('/#/overview');
  await expect(second.locator('html')).toHaveAttribute('data-preset', 'slate');
  await expect(second.locator('html')).toHaveAttribute('data-density', 'compact');
  await expect(second.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
  expect(await second.evaluate(() => localStorage.getItem('olvos-hidden'))).toBeNull();
});

test('a choice made just before a reload is kept, not replaced by the older saved copy', async ({ page }) => {
  await page.goto('/#/settings/appearance');
  await page.getByRole('button', { name: 'Compact', exact: true }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  await page.getByRole('button', { name: 'Comfortable', exact: true }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-density', 'comfortable');
});

test('a browser that has opened before draws at once, and still takes a choice made elsewhere since', async ({
  page,
}) => {
  await page.goto('/#/overview');
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('olvos-preferences-seen'))).toBe('1');
  // The saved choices take their time: the page is there before they answer.
  let release = () => {};
  const held = new Promise<void>(done => (release = done));
  await page.route('**/api/preferences', async route => {
    if (route.request().method() === 'GET') await held;
    await route.continue();
  });
  // Meanwhile another device chose a denser look.
  const saved = (await (await page.request.get('/api/preferences')).json()).values ?? {};
  await page.request.post('/api/preferences', { data: { values: { ...saved, 'olvos-density': 'compact' } } });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-density', 'comfortable');
  release();
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
});

// A first opening in a new browser waits briefly for the saved choices; when they come later than that, the page
// (already showing) takes them as soon as they land. With something started, what would change its meaning or place (the
// currency, the region format, the detail level) waits for the next opening.
test('a fresh browser takes saved choices that answer after the short wait', async ({ page, otherBrowser }) => {
  await chosenElsewhere(page, { 'olvos-density': 'compact', 'olvos-currency': 'USD' });
  const fresh = async (touch: boolean) => {
    const context = await otherBrowser();
    const other = await context.newPage();
    let release = () => {};
    const held = new Promise<void>(done => (release = done));
    await other.route('**/api/preferences', async route => {
      if (route.request().method() === 'GET') await held;
      await route.continue();
    });
    await other.goto('/#/overview');
    // Past the wait: the page shows, on this browser's defaults.
    await expect(other.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
    await expect(other.locator('html')).toHaveAttribute('data-density', 'comfortable');
    if (touch) await other.getByRole('heading', { name: 'Overview', exact: true }).click();
    release();
    return other;
  };
  // Left alone: the late answer is taken at once, and kept on the next opening.
  const quiet = await fresh(false);
  await expect(quiet.locator('html')).toHaveAttribute('data-density', 'compact');
  await expect(quiet.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
  await quiet.unroute('**/api/preferences');
  await quiet.reload();
  await expect(quiet.locator('html')).toHaveAttribute('data-density', 'compact');
  await expect(quiet.getByRole('main')).toContainText('$');
  // Busy (a press before it came): the look is taken in place, the currency by the next opening.
  const busy = await fresh(true);
  await expect(busy.locator('html')).toHaveAttribute('data-density', 'compact');
  await expect(busy.getByRole('main')).not.toContainText('$');
  await busy.unroute('**/api/preferences');
  await busy.reload();
  await expect(busy.getByRole('main')).toContainText('$');
});

test('text entered without a key or a press stays when saved choices arrive late', async ({ page }) => {
  await page.goto('/#/settings');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('olvos-preferences-seen'))).toBe('1');
  let release = () => {};
  const held = new Promise<void>(done => (release = done));
  await page.route('**/api/preferences', async route => {
    if (route.request().method() === 'GET') await held;
    await route.continue();
  });
  await chosenElsewhere(page, { 'olvos-density': 'compact' });
  await page.reload();
  // As autofill, dictation or a paste puts it there: an input event alone.
  const field = page.getByRole('main').getByRole('searchbox').first();
  await field.fill('backup');
  const same = await field.elementHandle();
  release();
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  await expect(field).toHaveValue('backup');
  expect(await same!.evaluate(el => el.isConnected), 'the field is the same one, never drawn again').toBe(true);
});

const compact = (page: Page) => page.getByRole('button', { name: 'Compact', exact: true }).click();

test('a device with an older copy saves only what is changed on it', async ({ page }) => {
  await page.goto('/#/settings/appearance');
  await compact(page);
  await expect.poll(async () => (await values(page))['olvos-density']).toBe('compact');
  // Chosen on another device while this page stays open.
  await chosenElsewhere(page, { 'olvos-density': 'comfortable' });
  await page
    .getByRole('radio', { name: /Slate/ })
    .or(page.getByRole('button', { name: /Slate/ }))
    .first()
    .click();
  await expect.poll(async () => (await values(page))['olvos-preset']).toBe('slate');
  expect((await values(page))['olvos-density']).toBe('comfortable');
});

test('a save that failed is sent again later, alone, and the other device’s choices are taken', async ({ page }) => {
  await page.goto('/#/settings/appearance');
  await page.route('**/api/preferences', route =>
    route.request().method() === 'POST' ? route.abort() : route.fallback(),
  );
  await compact(page);
  await page.waitForTimeout(800);
  await chosenElsewhere(page, { 'olvos-preset': 'slate' });
  await page.unroute('**/api/preferences');
  await page.reload();
  await expect.poll(() => values(page)).toMatchObject({ 'olvos-density': 'compact', 'olvos-preset': 'slate' });
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  await expect(page.locator('html')).toHaveAttribute('data-preset', 'slate');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('olvos-preferences-unsaved'))).toBeNull();
});

test('two tabs keep each other’s choices, and a choice cleared elsewhere is cleared here', async ({
  page,
  context,
}) => {
  await page.goto('/#/settings/appearance');
  const other = await context.newPage();
  await other.goto('/#/settings/appearance');
  await compact(page);
  await other
    .getByRole('radio', { name: /Slate/ })
    .or(other.getByRole('button', { name: /Slate/ }))
    .first()
    .click();
  await expect.poll(() => values(page)).toMatchObject({ 'olvos-density': 'compact', 'olvos-preset': 'slate' });
  await other.close();
  const hide = (pages: string) => chosenElsewhere(page, { 'olvos-hidden-pages': pages });
  const kept = () => page.evaluate(() => localStorage.getItem('olvos-hidden-pages'));
  await hide('markets');
  await page.reload();
  await expect.poll(kept).toBe('markets');
  await hide('');
  await page.reload();
  await expect.poll(kept).toBe('');
});

test('saved choices that can’t be read are said so, never sent over, and this device goes on with its own', async ({
  page,
}) => {
  const sent: string[] = [];
  await page.route('**/api/preferences', route => {
    if (route.request().method() === 'POST') sent.push(route.request().postData() ?? '');
    return route.fulfill({ status: 409, json: { error: 'Couldn’t be read.', data: { reason: 'unreadable' } } });
  });
  await page.goto('/#/settings/appearance');
  await expect(page.getByText('The choices saved for you couldn’t be read.')).toBeVisible();
  await compact(page);
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  await expect(page.getByText('The choices saved for you couldn’t be read.')).toBeVisible();
  expect(sent).toEqual([]);
});
