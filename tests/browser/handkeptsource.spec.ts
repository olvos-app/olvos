// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Holdings typed in have no sync or statement: their source card offers adding a holding and says when it changed.
import { expect, test } from './clock';
import { chooseView, overviewView } from './controls';
import { EMPTY, loadWorkspace } from './setup';

test('the card for holdings kept by hand offers adding a holding, with list import in its menu', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  const added = await page.request.post('/api/holdings/add', {
    data: { symbol: 'SYNTH', name: 'Synthetic fund', currency: 'EUR', quantity: 3, price: 50, date: '2026-01-05' },
  });
  expect(added.ok()).toBe(true);
  await page.goto('/#/sources');
  const card = page.locator('.source-card').filter({ hasText: 'Holdings you enter yourself' });
  await expect(card).toBeVisible();
  await expect(card.getByText('Last change')).toBeVisible();
  await expect(card.getByText('1 entry')).toBeVisible();
  await expect(card.getByText('Next sync')).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Import statement' })).toHaveCount(0);
  await card.getByRole('button', { name: /^More actions/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Import a list' })).toBeVisible();
  await page.keyboard.press('Escape');
  await card.getByRole('button', { name: 'Add a holding', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('the Overview names holdings kept by hand with the account’s picture, not letters', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  const added = await page.request.post('/api/holdings/add', {
    data: { symbol: 'SYNTH', name: 'Synthetic fund', currency: 'EUR', quantity: 3, price: 50, date: '2026-01-05' },
  });
  expect(added.ok()).toBe(true);
  await page.goto('/#/');
  await overviewView(page, 'Everything');
  const pictured = page
    .locator('.list-row')
    .filter({ hasText: /Added by hand\s*Updated \d+ min/ })
    .filter({ hasNot: page.locator('.monogram') });
  await expect(pictured.first()).toBeVisible();
});

test('on Investments, the known positions card names the account it rebuilds', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  const added = await page.request.post('/api/holdings/add', {
    data: { symbol: 'SYNTH', name: 'Synthetic fund', currency: 'EUR', quantity: 3, price: 50, date: '2026-01-05' },
  });
  expect(added.ok()).toBe(true);
  await page.goto('/#/investments');
  await chooseView(page, 'Facts and overlap');
  await expect(page.getByText('Added by hand, value over time', { exact: true })).toBeVisible();
});

test('a source named with one long word wraps inside its card on a phone', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  const added = await page.request.post('/api/holdings/add', {
    data: { symbol: 'SYNTH', name: 'Synthetic fund', currency: 'EUR', quantity: 3, price: 50, date: '2026-01-05' },
  });
  expect(added.ok()).toBe(true);
  const long = 'X'.repeat(120);
  await page.route('**/api/sources', async route => {
    const response = await route.fetch();
    const body = await response.json();
    for (const connection of body.connections ?? []) connection.label = long;
    await route.fulfill({ response, json: body });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/sources');
  await expect(page.getByRole('heading', { name: long })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  const card = await page.locator('.source-card').first().boundingBox();
  const heading = await page.getByRole('heading', { name: long }).boundingBox();
  expect(heading!.x + heading!.width).toBeLessThanOrEqual(card!.x + card!.width);
});

test('an account with no source never offers the statement import of the source seen before it', async ({ page }) => {
  const day = '2026-01-05';
  const plain = {
    id: 'plain',
    name: 'Synthetic certificate',
    institution: 'Manual valuation',
    kind: 'Investments',
    currency: 'EUR',
    amount: '500.00',
    fx: '1',
    asOf: day,
    fxDate: day,
  };
  await loadWorkspace(page, { version: 1, demo: false, accounts: [plain], transactions: [] });
  const added = await page.request.post('/api/holdings/add', {
    data: { symbol: 'SYNTH', name: 'Synthetic fund', currency: 'EUR', quantity: 3, price: 50, date: day },
  });
  expect(added.ok()).toBe(true);
  const { accounts } = (await (await page.request.get('/api/workspace')).json()) as { accounts: { id: string }[] };
  const sourced = accounts.find(a => a.id !== 'plain')!.id;
  const offer = page.getByRole('button', { name: 'Import statement' });
  await page.goto(`/#/investments/${sourced}`);
  await expect(offer).toBeVisible();
  // Moving within the app, as the source picker does.
  await page.evaluate(() => (location.hash = '#/investments/plain'));
  await expect(page.getByRole('heading', { level: 1, name: 'Synthetic certificate' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(offer).toHaveCount(0);
});

test('a holding added by hand from Markets shows in Investments at the market price, and can be removed', async ({
  page,
}) => {
  await loadWorkspace(page, EMPTY);
  await page.goto('/#/markets/EXON.DE');
  await page.getByRole('button', { name: 'Add to my holdings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a holding' });
  await expect(dialog).toContainText('Example Overnight Rate ETF');
  await expect(dialog.getByRole('textbox', { name: 'Price per unit' })).toHaveValue('130');
  await dialog.getByRole('textbox', { name: 'How many' }).fill('10');
  await expect(dialog).toContainText(/Cost .*1,300/);
  await dialog.getByRole('button', { name: 'Add holding' }).press('Shift+H');
  // The hide-amounts button sits in the sidebar, or in the More sheet on a phone.
  await expect(dialog).not.toContainText('1,300');
  await dialog.getByRole('button', { name: 'Add holding' }).press('Shift+H');
  await expect(dialog).toContainText(/Cost .*1,300/);
  await expect(page.getByRole('dialog', { name: 'Add a holding' })).toHaveCount(1);
  await expect(dialog.getByRole('textbox', { name: 'How many' })).toHaveValue('10');
  await expect(dialog.getByRole('textbox', { name: 'Price per unit' })).toHaveValue('130');
  await dialog.getByRole('button', { name: 'Add holding' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Example Overnight Rate ETF' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: /^You hold/ })).toBeVisible();

  await page.goto('/#/investments');
  await expect(page.getByText('Example Overnight Rate ETF').first()).toBeVisible();
  await expect(page.locator('.stat').first()).toContainText('1,300');

  await page.getByRole('button', { name: 'Add a holding' }).click();
  const entries = dialog.getByRole('region', { name: 'Added by hand' });
  await expect(entries.getByRole('listitem')).toHaveCount(1);
  await expect(entries).toContainText('Bought 10');
  await entries.getByRole('button', { name: /Remove purchase of Example Overnight Rate ETF/ }).click();
  await dialog
    .getByRole('group', { name: /can’t be undone/ })
    .getByRole('button', { name: 'Remove', exact: true })
    .click();
  await expect(entries).toHaveCount(0);
});
