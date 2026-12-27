// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Compare with any ticker in its trading currency; the planning profile is kept on the server for every device.
import { expect, test } from './clock';
import { chooseView, openInputs } from './controls';

test('compare performance with any ticker in its own currency', async ({ page }) => {
  await page.goto('/#/investments');
  await chooseView(page, 'Returns');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Performance', exact: true }) });
  await expect(card).toBeVisible();
  await card.getByRole('combobox', { name: 'Compare with', exact: true }).click();
  await page.getByRole('option', { name: 'Another ticker…', exact: true }).click();
  await card.getByRole('textbox', { name: 'Ticker', exact: true }).fill('exon.de');
  await card.getByRole('combobox', { name: 'Trades in', exact: true }).click();
  await page.getByRole('option', { name: /^EUR/ }).first().click();
  await card.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(card.getByRole('combobox', { name: 'Compare with', exact: true })).toContainText('EXON.DE (EUR)');
  await card.getByRole('button', { name: 'What is Performance figures?', exact: true }).click();
  await expect(page.getByText(/EXON\.DE is in EUR|converted from EUR/)).toBeVisible();
  await page.keyboard.press('Escape');
  // The fixture's prices rise every day, so EXON.DE shows a gain.
  await expect(card.locator('.performance > div', { hasText: 'EXON.DE' })).toContainText(/\+\d+\.\d%/, {
    timeout: 20_000,
  });
  await expect(card.locator('.performance-verdict')).toContainText(/EXON\.DE/);
  await page.reload();
  await expect(card.getByRole('combobox', { name: 'Compare with', exact: true })).toContainText('EXON.DE (EUR)');
});

test('planning numbers are kept on the server, so another device plans with them', async ({ page, otherBrowser }) => {
  await page.goto('/#/planning/retirement');
  await openInputs(page);
  const age = page.getByRole('textbox', { name: /Your age/ });
  await expect(page.getByText('Enter your age; kept for every device')).toBeVisible();
  await age.fill('44');
  await expect(page.getByText('Enter your age; kept for every device')).toHaveCount(0);
  // Another browser, with nothing saved locally, opens with the same age.
  await expect
    .poll(async () => (await (await page.request.get('/api/planning/profile')).json()).values.age, { timeout: 5000 })
    .toBe(44);
  const other = await otherBrowser();
  const second = await other.newPage();
  await second.goto('/#/planning/retirement');
  await openInputs(second);
  await expect(second.getByRole('textbox', { name: /Your age/ })).toHaveValue('44');
  await page.getByRole('button', { name: 'Back to my numbers' }).click();
  await page.getByRole('button', { name: 'Clear what I typed', exact: true }).click();
  await expect
    .poll(async () => (await (await page.request.get('/api/planning/profile')).json()).values, { timeout: 5000 })
    .toEqual({});
});

test('a change made before the saved planning numbers arrive is added to them, never replaces them', async ({
  page,
}) => {
  expect(
    (await page.request.post('/api/planning/profile', { data: { values: { age: 44, spend: 2500 } } })).ok(),
  ).toBeTruthy();
  // Hold the profile back, as a slow connection would, and change two numbers meanwhile.
  let release: () => void = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  let writes = 0;
  await page.route('**/api/planning/profile', async route => {
    if (route.request().method() === 'GET') await held;
    else writes++;
    await route.continue();
  });
  await page.goto('/#/planning/retirement');
  await openInputs(page);
  // Type again until the page shows it: input in the first instant after the page appears can go unseen, and this
  // test is about merging the edits.
  await expect(async () => {
    await page.getByRole('textbox', { name: /Retire at/ }).fill('60');
    await expect(page.getByText('At 60', { exact: true }).first()).toBeVisible({ timeout: 500 });
  }).toPass();
  await expect(async () => {
    await page.getByRole('textbox', { name: /Plan until age/ }).fill('95');
    // A header on a wide screen; on a phone each case is a block whose cells carry the column's name.
    await expect(page.locator('td[data-label="Lasts to 95"]').first()).toBeAttached({ timeout: 500 });
  }).toPass();
  // Well past the pause after typing: nothing is written while the saved numbers are unknown.
  await page.waitForTimeout(1200);
  expect(writes).toBe(0);
  release();
  await expect
    .poll(async () => (await (await page.request.get('/api/planning/profile')).json()).values)
    .toEqual({ age: 44, spend: 2500, retireAge: 60, endAge: 95 });
  await expect(page.getByRole('textbox', { name: /Your age/ })).toHaveValue('44');
});

test('when the saved planning numbers can’t be loaded, this browser never writes over them', async ({ page }) => {
  expect(
    (await page.request.post('/api/planning/profile', { data: { values: { age: 44, spend: 2500 } } })).ok(),
  ).toBeTruthy();
  let writes = 0;
  await page.route('**/api/planning/profile', async route => {
    if (route.request().method() === 'GET') return route.abort();
    writes++;
    await route.continue();
  });
  await page.goto('/#/planning/retirement');
  await openInputs(page);
  await page.getByRole('textbox', { name: /Retire at/ }).fill('60');
  await page.waitForTimeout(1200);
  await page.goto('about:blank');
  expect(writes).toBe(0);
  expect((await (await page.request.get('/api/planning/profile')).json()).values).toEqual({ age: 44, spend: 2500 });
});

test('a plan that can’t be saved says so, and Try again saves it once the server answers', async ({ page }) => {
  let failing = true;
  await page.route('**/api/planning/profile', async route => {
    if (route.request().method() === 'POST' && failing) return route.abort();
    await route.continue();
  });
  await page.goto('/#/planning/retirement');
  await openInputs(page);
  await page.getByRole('textbox', { name: /Retire at/ }).fill('61');
  // Said as being saved while it waits and is sent, never as saved.
  await expect(page.getByRole('status').filter({ hasText: 'Saving…' })).toBeVisible();
  const warning = page.getByRole('alert').filter({ hasText: 'Not saved' });
  await expect(warning).toBeVisible();
  failing = false;
  await warning.getByRole('button', { name: 'Try again' }).click();
  await expect(warning).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Saving…' })).toHaveCount(0);
  await expect
    .poll(async () => (await (await page.request.get('/api/planning/profile')).json()).values.retireAge)
    .toBe(61);
});
