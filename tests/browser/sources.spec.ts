// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A source from connecting to removing it, and finding one in the catalogue.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { violations } from './axe';
import { expect, type Page, test } from './clock';
import { choose, overviewView } from './controls';
import { EMPTY, fitsWidth, loadWorkspace } from './setup';

async function workspace(page: Page) {
  return (await page.request.get(`/api/workspace`)).json();
}

async function checkDialog(page: Page, title: string) {
  const dialog = page.getByRole('dialog', { name: title, exact: true });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    // 390 px phone and 200%-equivalent desktop reflow width.
    for (const width of [390, 720]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
    }
    expect(await violations(page, dialog)).toEqual([]);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ colorScheme: 'light' });
}

test('connect, review, save, drill into the source, rename, disconnect and remove', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/#/sources`);
  // The catalog opens on every region, whatever the browser's language.
  await expect(page.getByRole('combobox', { name: 'Region', exact: true })).toHaveText('All regions');
  await expect(page.getByRole('button', { name: /^Banks via Enable Banking\b/ })).toBeVisible();
  await choose(page, 'Kind of source', 'Investments');
  await page.getByRole('button', { name: /^eToro\b/ }).click();
  const connect = page.getByRole('dialog', { name: 'Connect eToro', exact: true });
  const preview = connect.getByRole('button', { name: 'Connect & preview', exact: true });
  // The sample workspace can't hold real data: the dialog says so before any key is typed.
  await expect(connect.getByRole('status')).toContainText('sample workspace');
  // What it brings is said before connecting: how far back it reads, from its own code.
  const reach = connect.getByRole('list', { name: 'What this source brings' });
  await expect(reach).toContainText('The first sync reads back 364 days.');
  // No steps to a button that can't work: only the way on.
  await expect(preview).toHaveCount(0);
  await expect(connect.getByLabel('Public key', { exact: true })).toHaveCount(0);
  await connect.getByRole('button', { name: 'Start with my own data', exact: true }).click();
  await expect(connect).toHaveCount(0);
  await page.getByRole('button', { name: /Start fresh/ }).click();
  await page.goto(`/#/sources`);
  await choose(page, 'Kind of source', 'Investments');
  await page.getByRole('button', { name: /^eToro\b/ }).click();
  await expect(connect.getByRole('status')).toHaveCount(0);
  await expect(connect.getByText('Read-only API key')).toBeVisible();
  await connect.getByLabel('Public key', { exact: true }).fill('synthetic-public');
  await connect.getByLabel('Private key (user key)', { exact: true }).fill('synthetic-user');
  await connect.getByRole('checkbox').check();
  await expect(preview).toBeEnabled();
  await preview.click();

  const review = page.getByRole('dialog', { name: 'Review before saving', exact: true });
  await expect(review.getByText(/1,540\.35/).first()).toBeVisible();
  await checkDialog(page, 'Review before saving');
  // Closed without saving: connected, but nothing of it in the app yet.
  await review.getByRole('button', { name: 'Close preview', exact: true }).click();
  const card = page.locator('.source-card').filter({ hasText: 'eToro' });
  await expect(card).toContainText('Nothing imported yet');
  await page.waitForTimeout(5100);
  await card.getByRole('button', { name: 'Review and import', exact: true }).click();
  await review.getByRole('button', { name: 'Save portfolio', exact: true }).click();
  await expect(review).toHaveCount(0);
  await expect(page).toHaveURL(/#\/overview/);
  // The confirmation, not the Overview's own loading states (also status regions) while it fills in.
  await expect(page.getByRole('status').filter({ hasText: 'saved.' })).toContainText('Next time, just press Sync now');
  const saved = await workspace(page);
  expect(saved.accounts).toHaveLength(1);
  expect(saved.accounts[0].amount).toBe('1540.35');
  expect(JSON.stringify(saved)).not.toContain('synthetic-user');

  await page.goto(`/#/sources`);
  await page.waitForTimeout(5100);
  await page.getByRole('button', { name: 'Sync now', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'is up to date' })).toBeVisible();
  await expect(review).toHaveCount(0);

  await page.getByRole('button', { name: /More actions for/ }).click();
  await page.getByRole('menuitem', { name: 'Settings…', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'My eToro portfolio settings', exact: true });
  await checkDialog(page, 'My eToro portfolio settings');
  await settings.getByLabel('Source name', { exact: true }).fill('Core portfolio');
  await settings.getByRole('combobox', { name: 'Automatic sync', exact: true }).click();
  await page.getByRole('option', { name: 'Off (sync by hand)', exact: true }).click();
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(settings).toHaveCount(0);
  const sourceBook = await (await page.request.get(`/api/sources`)).json();
  expect(sourceBook.connections[0].syncEvery).toBe('off');

  await expect(page.getByRole('heading', { name: 'Core portfolio', exact: true })).toBeVisible();
  const updated = await workspace(page);
  expect(updated.accounts[0].name).toBe('Core portfolio');
  expect(updated.accounts[0].amount).toBe(saved.accounts[0].amount);
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: 'Overview', exact: true })
    .click();
  await overviewView(page, 'Everything');
  await expect(page.locator('[data-widget="accounts"]').getByText('Core portfolio', { exact: true })).toBeVisible();
  await expect(page.locator('[data-widget="sources"]').getByText('Core portfolio', { exact: true })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: /^Accounts & assets/ })
    .click();
  await expect(page.getByRole('heading', { name: 'Accounts & assets', level: 1 })).toBeVisible();
  await expect(page.getByText('Core portfolio', { exact: true })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: 'Sources', exact: true })
    .click();

  await page.getByRole('button', { name: 'View investments', exact: true }).click();
  await expect(page).toHaveURL(/#\/investments\/.+/);
  await choose(page, 'Investment source', 'All sources');
  await expect(page).toHaveURL(/#\/investments$/);
  await expect(page.getByRole('cell', { name: /EXMPL/ })).toBeVisible();
  await choose(page, 'Investment source', 'Core portfolio');
  await choose(page, 'Source sections', 'Open positions');
  await expect(page.getByRole('cell', { name: /EXMPL/ })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/#\/investments\/[^?]+$/);
  await page.goForward();

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const edit = page.getByRole('dialog', { name: 'Core portfolio', exact: true });
  await expect(edit.getByLabel('Value', { exact: true })).toHaveCount(0);
  await edit.getByLabel('Name', { exact: true }).fill('My connected portfolio');
  await edit.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'My connected portfolio', level: 1 })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => fitsWidth(page)).toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 1000 });

  await page.goto(`/#/sources`);
  await page.getByRole('button', { name: /More actions for/ }).click();
  await page.getByRole('menuitem', { name: 'Disconnect', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Disconnect source' })
    .getByRole('button', { name: 'Disconnect source', exact: true })
    .click();
  await expect(page.getByText('Disconnected', { exact: true })).toBeVisible();
  expect((await workspace(page)).accounts).toHaveLength(1);

  await page.getByRole('button', { name: /More actions for/ }).click();
  await page.getByRole('menuitem', { name: 'Remove source', exact: true }).click();
  await checkDialog(page, 'Remove source');
  await page
    .getByRole('dialog', { name: 'Remove source' })
    .getByRole('button', { name: 'Remove source', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Bring your accounts together' })).toBeVisible();
  const kept = await workspace(page);
  expect(kept.accounts).toHaveLength(1);
  expect(kept.accounts[0].source).toBeUndefined();
});

test('reporting currency and theme recalculate and persist without changing data', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/#/overview`);
  const before = await workspace(page);
  // On desktop the currency sits in the sidebar's Display menu.
  await page.getByRole('button', { name: 'Display options', exact: true }).click();
  const currency = page.getByRole('combobox', { name: 'Reporting currency', exact: true });
  await expect(currency).toBeEnabled();
  const hero = page.locator('.hero-value');
  const initial = await hero.innerText();
  await currency.click();
  await page.getByRole('option', { name: 'USD', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(hero).not.toHaveText(initial);
  await expect(hero).toContainText('$');
  await page.getByRole('button', { name: /^Theme: / }).click();
  const theme = await page.locator('html').getAttribute('data-theme');
  await page.reload();
  await page.getByRole('button', { name: 'Display options', exact: true }).click();
  await expect(currency).toHaveText('USD');
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme!);
  expect(await workspace(page)).toEqual(before);
});

test('optional source fields wait under More options, and what is entered there is used', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  await page.goto(`/#/sources`);
  await choose(page, 'Kind of source', 'Crypto');
  await page.getByRole('button', { name: /^Solana wallet\b/ }).click();
  const connect = page.getByRole('dialog', { name: 'Connect Solana wallet', exact: true });
  const rpc = connect.getByLabel('RPC URL');
  await expect(rpc).toBeHidden();
  await connect.getByText('More options', { exact: true }).click();
  await expect(rpc).toBeVisible();
  await rpc.fill('http://synthetic.example');
  await connect.getByLabel('Wallet addresses').fill('11111111111111111111111111111111');
  await connect.getByRole('button', { name: 'Connect & preview', exact: true }).click();
  await expect(connect.getByRole('alert')).toContainText('must start with https://');
  await page.keyboard.press('Escape');
});

test('a chosen region that hides every match says so and shows all regions again, keeping the search', async ({
  page,
}) => {
  await page.goto(`/#/sources`);
  const search = page.getByRole('textbox', { name: 'Search sources', exact: true });
  await search.fill('SimpleFIN');
  await expect(page.getByRole('button', { name: /^Banks via SimpleFIN\b/ })).toBeVisible();
  await page.getByRole('combobox', { name: 'Region', exact: true }).click();
  await page.getByRole('option', { name: 'Europe', exact: true }).click();
  await expect(page.getByText('No sources match in this region', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Show all regions', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Banks via SimpleFIN\b/ })).toBeVisible();
  await expect(search).toHaveValue('SimpleFIN');
});

test('automatic detail reads exclude banks and run once for a shared investment connection', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Uses the desktop sidebar');
  const demo = demoWorkspace();
  const template = demo.accounts[0];
  const source = (id: string) => ({
    providerId: 'sample',
    connectionId: id,
    externalAccountId: id,
    asOf: new Date().toISOString(),
  });
  const accounts = [
    { ...template, id: 'bank', kind: 'Cash', source: source('bank-connection') },
    { ...template, id: 'card', kind: 'Debt', source: source('bank-connection') },
    { ...template, id: 'broker-a', kind: 'Investments', source: source('broker-connection') },
    { ...template, id: 'broker-b', kind: 'Investments', source: source('broker-connection') },
  ];
  const requested: string[] = [];
  await page.route('**/api/workspace', route => route.fulfill({ json: { version: 1, demo: false, accounts } }));
  await page.route('**/api/insights', route => {
    const { from, to } = route.request().postDataJSON();
    return route.fulfill({ json: { from, to, accounts: {} } });
  });
  await page.route('**/api/sources/details', route => {
    requested.push(route.request().postDataJSON().connectionId);
    return route.fulfill({ json: {} });
  });
  await page.goto('/#/overview');
  await expect.poll(() => requested).toEqual(['broker-connection']);
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: 'Cash flow', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Cash flow', level: 1, exact: true })).toBeVisible();
  expect(requested).toEqual(['broker-connection']);
});

test('unknown position values stay unknown and refresh failures are shown as errors', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Reads a table column hidden on phones');
  const workspace = demoWorkspace();
  const account = workspace.accounts.find(a => a.id === 'ibkr')!;
  account.source = { ...account.source!, connectionId: 'connected-broker' };
  await page.route('**/api/workspace', route => route.fulfill({ json: workspace }));
  await page.route('**/api/sources/details', route =>
    route.fulfill({ status: 503, json: { error: 'Provider temporarily unavailable.' } }),
  );
  await page.route('**/api/history', route =>
    route.fulfill({
      json: {
        total: 1,
        page: 0,
        pages: 1,
        rows: [
          {
            externalId: 'unknown-position',
            symbol: 'SAMPLE',
            name: 'Missing valuation',
            openedAt: '2026-01-01T12:00:00Z',
            direction: 'Long',
            quantity: '1',
            invested: '100.00',
            pnl: null,
            leverage: 1,
            currency: 'USD',
          },
        ],
      },
    }),
  );
  await page.goto('/#/investments/ibkr');
  await choose(page, 'Source sections', 'Open positions');
  const row = page.getByRole('row').filter({ hasText: 'Missing valuation' });
  await expect(row).toBeVisible();
  const cells = row.getByRole('cell');
  await expect(cells.nth(3).locator('strong')).toHaveText('—');
  await expect(cells.nth(4)).toHaveText('—');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Provider temporarily unavailable.');
  await expect(page.getByRole('status')).toHaveCount(0);
  await page.route('**/api/settings', route =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 503, json: { error: 'Settings could not be saved.' } })
      : route.continue(),
  );
  await page.goto('/#/settings/data');
  const sync = page.getByRole('combobox', { name: 'Automatic sync', exact: true });
  await expect(sync).toHaveText('Daily');
  await sync.click();
  await page.getByRole('option', { name: 'Off (sync by hand)', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Settings could not be saved.');
  await expect(sync).toHaveText('Daily');
});

test('on a phone the kind of source is one chooser, so Crypto is never off the edge', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/#/sources');
  const add = page.getByRole('button', { name: 'Add a source', exact: true });
  if (await add.count()) await add.first().click();
  const chooser = page.getByRole('combobox', { name: 'Kind of source' });
  await expect(chooser).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test('at 320 px the first screen’s catalogue keeps every row whole, its arrow included', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/#/sources');
  const grid = page.locator('.catalog-grid').first();
  await expect(grid.locator('.catalog-item').first()).toBeVisible();
  const beyond = await page
    .locator('.catalog-grid')
    .evaluateAll(grids =>
      grids.flatMap(g =>
        [...g.querySelectorAll('.catalog-item')].map(
          item => item.getBoundingClientRect().right - g.getBoundingClientRect().right,
        ),
      ),
    );
  expect(beyond.length).toBeGreaterThan(5);
  expect(Math.max(...beyond)).toBeLessThan(1);
  expect(await fitsWidth(page)).toBeTruthy();
});
