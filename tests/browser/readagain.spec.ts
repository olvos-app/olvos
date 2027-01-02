// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What couldn't be read says so where it is missing, with a way to read it again, and a form asks before its typing goes.
import { expect, test } from './clock';
import { EMPTY, loadWorkspace } from './setup';

const failing = { status: 503, json: { error: 'Synthetic failure' } };

for (const tool of ['rates', 'convert'] as const) {
  test(`without exchange rates, ${tool} offers to read them again`, async ({ page }) => {
    let down = true;
    await page.route('**/api/fx', route => (down ? route.fulfill(failing) : route.fallback()));
    await page.goto(tool === 'rates' ? '/#/tools/rates' : '/#/tools');
    const card = page.locator('.settings-card');
    const again = card.getByRole('button', { name: 'Try again' });
    await expect(again).toBeVisible();
    down = false;
    await again.click();
    await expect(again).toHaveCount(0);
    await expect(tool === 'rates' ? card.getByRole('table') : card.locator('.converter')).toBeVisible();
  });
}

test('a currency with no past year to show says so', async ({ page }) => {
  await page.route('**/api/fx/series', route => route.fulfill({ json: { points: [] } }));
  await page.goto('/#/tools/rates');
  await expect(page.getByRole('row').filter({ hasText: 'USD' }).first()).toContainText('No history');
});

test('trades that couldn’t be read are named at the chart and read again there', async ({ page }) => {
  const day = (i: number) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
  const points = Array.from({ length: 290 }, (_, i) => ({ date: day(i), close: 480, open: 479, high: 482, low: 478 }));
  await page.route('**/api/markets/chart', route =>
    route.fulfill({
      json: { symbol: 'VOO', name: 'VOO', kind: 'ETF', currency: 'USD', price: 480, start: 480, at: day(289), points },
    }),
  );
  let down = true;
  await page.route('**/api/history', route => (down ? route.fulfill(failing) : route.fallback()));
  await page.goto('/#/investments');
  await page.locator('.holding-name', { hasText: 'VOO' }).first().click();
  const chart = page.locator('.holding-chart');
  const note = chart.getByRole('alert').filter({ hasText: 'your buys and sells' });
  await expect(note).toBeVisible();
  down = false;
  await note.getByRole('button', { name: 'Try again' }).click();
  await expect(note).toHaveCount(0);
  await expect(chart.locator('.pro-trade-entry').first()).toBeAttached();
});

test('Data & backups leads to the checks, whatever the detail', async ({ page }) => {
  await page.goto('/#/settings/data');
  await page.getByRole('button', { name: 'Check my data' }).click();
  await expect(page).toHaveURL(/#\/settings\/health$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Data health' })).toBeVisible();
});

test('spending habits that couldn’t be read again stay on show, and say so', async ({ page }) => {
  await loadWorkspace(page);
  let down = false;
  await page.route('**/api/spending', route => (down ? route.fulfill(failing) : route.fallback()));
  await page.goto('/#/cash-flow');
  const usual = page.getByRole('heading', { name: 'Compared with usual' });
  const recurring = page.locator('section', { has: page.getByRole('heading', { name: 'Recurring payments' }) });
  const first = recurring.getByRole('button', { name: /^Manage / }).first();
  await expect(first).toBeVisible();
  // Hiding one saves, and the card is read again.
  await first.click();
  down = true;
  await page.getByRole('dialog').getByRole('button', { name: 'No, hide it' }).click();
  const note = page.getByRole('alert').filter({ hasText: 'your spending habits' });
  await expect(note).toBeVisible();
  await expect(usual).toBeVisible();
  down = false;
  await note.getByRole('button', { name: 'Try again' }).click();
  await expect(note).toHaveCount(0);
  await recurring.getByText('1 hidden').click();
  await recurring.getByRole('button', { name: 'Restore' }).click();
  await expect(recurring.getByText('1 hidden')).toHaveCount(0);
});

test('a source’s settings ask before a name typed there is lost', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  await page.route('**/api/sources', async route => {
    const response = await route.fetch();
    const body = await response.json();
    const id = '11111111-1111-4111-8111-111111111111';
    body.connections = [{ id, providerId: 'enablebanking', label: 'Synthetic bank', status: 'ready', runs: [] }];
    await route.fulfill({ response, json: body });
  });
  await page.goto('/#/sources');
  const open = async () => {
    await page.getByRole('button', { name: 'More actions for Synthetic bank' }).click();
    await page.getByRole('menuitem', { name: 'Settings…' }).click();
  };
  const dialog = page.getByRole('dialog', { name: 'Synthetic bank settings' });
  await open();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await open();
  await dialog.getByLabel('Source name').fill('Another name');
  await page.keyboard.press('Escape');
  await dialog.getByRole('button', { name: 'Keep editing' }).click();
  await expect(dialog.getByLabel('Source name')).toHaveValue('Another name');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});
