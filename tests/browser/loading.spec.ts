// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Errors, slow requests and local connection health use synthetic data and intercepted local APIs.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { fitsWidth, loadWorkspace } from './setup';

test('cash-flow and transaction failures have independent retries and never claim an empty period', async ({
  page,
}) => {
  await page.route('**/api/cashflow', route =>
    route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }),
  );
  await page.route('**/api/transactions', route =>
    route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }),
  );
  await page.goto('/#/cash-flow');
  await expect(page.getByText('Could not load cash-flow totals.', { exact: true })).toBeVisible();
  await expect(page.getByText('Could not load transactions.', { exact: true })).toBeVisible();
  await expect(page.getByText('No transactions in this period', { exact: true })).toHaveCount(0);
  await expect(page.getByText('No income this period', { exact: true })).toHaveCount(0);
  await page.unroute('**/api/cashflow');
  await page.getByRole('button', { name: 'Retry cash flow', exact: true }).click();
  await expect(page.getByText('Could not load cash-flow totals.', { exact: true })).toHaveCount(0);
  await page.unroute('**/api/transactions');
  await page.getByRole('button', { name: 'Retry transactions', exact: true }).click();
  await expect(page.getByText('Could not load transactions.', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('cell', { name: /Salary/ }).first()).toBeVisible();
});
test('slow investment history shows a shaped placeholder, then actual holdings', async ({ page }) => {
  let release: () => void = () => {};
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  await page.route('**/api/insights', async route => {
    await held;
    await route.continue();
  });
  await page.goto('/#/investments');
  await expect(page.getByRole('status', { name: 'Loading holdings', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^AAPL,? Apple\b/ })).toHaveCount(0);
  release();
  await expect(page.getByRole('button', { name: /^AAPL,? Apple\b/ })).toBeVisible();
});
test('in German a label keeps its capital in the loading and retry sentences', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('olvos-language', 'de'));
  let release: () => void = () => {};
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  await page.route('**/api/insights', async route => {
    await held;
    await route.continue();
  });
  await page.goto('/#/investments');
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await expect(page.getByRole('status', { name: 'Wird geladen: Positionen', exact: true })).toBeVisible();
  await expect(page.getByText('Wird geladen: Positionen…', { exact: true })).toBeVisible();
  release();

  await page.route('**/api/cashflow', route =>
    route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }),
  );
  await page.goto('/#/cash-flow');
  await expect(page.getByRole('button', { name: 'Erneut laden: Cashflow', exact: true })).toBeVisible();
});
for (const colorScheme of ['light', 'dark'] as const) {
  test(`expired bank access is visible beside cash totals on phones in ${colorScheme}`, async ({ page }) => {
    const workspace = demoWorkspace();
    workspace.accounts[0].source = {
      providerId: 'test-bank',
      connectionId: 'synthetic-bank',
      externalAccountId: 'synthetic-cash',
      asOf: new Date().toISOString(),
    };
    await loadWorkspace(page, workspace);
    await page.route('**/api/sources', route =>
      route.fulfill({
        json: {
          providers: [],
          connections: [
            {
              id: 'synthetic-bank',
              status: colorScheme === 'dark' ? 'ready' : 'expired',
              consentExpiresAt: '2000-01-01T00:00:00Z',
            },
          ],
        },
      }),
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.goto('/#/cash-flow');
    const health = page.getByRole('complementary', { name: 'Data needing attention', exact: true });
    const chip = health.getByRole('button', { name: /account to check/ });
    await expect(chip).toHaveClass(/urgent/);
    await chip.click();
    const list = page.locator('.health-list');
    await expect(list).toContainText('Bank access expired');
    await expect(list).toContainText('Everyday account');
    await expect(list.getByRole('button', { name: 'Open sources', exact: true })).toBeVisible();
    expect(await fitsWidth(page)).toBeTruthy();
    await page.unroute('**/api/sources');
    await page.locator('.health-list').getByRole('button', { name: 'Open sources', exact: true }).click();
    await expect(page).toHaveURL(/#\/sources$/);
    await expect(page.getByRole('heading', { name: /Bring your accounts together|Sources/, level: 1 })).toBeVisible();
  });
}

test('while a page’s code loads, a page-shaped placeholder stands in, then the page replaces it', async ({ page }) => {
  await page.goto('/#/settings');
  await expect(page.getByRole('navigation', { name: 'Settings sections', exact: true })).toBeVisible();
  // Hold back scripts not loaded yet, so the next page has to wait for its code.
  await page.route(/\/assets\/(?!index).*\.js$/, async route => {
    await new Promise(resolve => setTimeout(resolve, 1500));
    await route.continue();
  });
  await page.goto('/#/planning');
  const placeholder = page.getByRole('status', { name: 'Loading', exact: true });
  await expect(placeholder).toBeVisible();
  await expect(page.locator('.page-skeleton .sk').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Planning', exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('.page-skeleton')).toHaveCount(0);
});
test('sources, market data and household say when they could not load, and a retry brings them back', async ({
  page,
}) => {
  for (const path of ['**/api/sources', '**/api/market-providers', '**/api/household']) {
    await page.route(path, route =>
      route.request().method() === 'GET'
        ? route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
        : route.continue(),
    );
  }
  await page.goto('/#/sources');
  await expect(page.getByText('Could not load your sources.', { exact: true })).toBeVisible();
  await expect(page.getByText('No sources yet', { exact: true })).toHaveCount(0);
  await page.unroute('**/api/sources');
  await page.getByRole('button', { name: 'Retry sources', exact: true }).click();
  await expect(page.getByText('Could not load your sources.', { exact: true })).toHaveCount(0);

  await page.goto('/#/settings/market');
  await expect(page.getByText('Market data settings could not be loaded.', { exact: true })).toBeVisible();
  await page.unroute('**/api/market-providers');
  await page.getByRole('button', { name: 'Retry market data', exact: true }).click();
  await expect(page.getByText('Yahoo Finance', { exact: false }).first()).toBeVisible();

  await page.goto('/#/settings/household');
  await expect(page.getByText('Could not load the household.', { exact: true })).toBeVisible();
  await page.unroute('**/api/household');
  await page.getByRole('button', { name: 'Retry household', exact: true }).click();
  await expect(page.getByText('Could not load the household.', { exact: true })).toHaveCount(0);
});

// A broker, and an exchange (coins live in Investments too): each opens its own account. The last names the end that
// is missing when the history stops early, not the first day known.
for (const [id, other, from, to, said] of [
  ['ibkr', 'crypto', '2026-09-01', '2026-10-20', 'Money in and out known from Sep 1'],
  ['crypto', 'ibkr', '2026-09-01', '2026-10-20', 'Money in and out known from Sep 1'],
  ['ibkr', 'crypto', '2026-07-01', '2026-08-15', 'Money in and out known up to Aug 15'],
] as const) {
  test(`a gap in an account’s past is said as history, not as a connection to fix, and opens the account (${id}, ${from})`, async ({
    page,
  }) => {
    const workspace = demoWorkspace();
    const account = workspace.accounts.find(a => a.id === id)!;
    account.source = {
      providerId: 'test-broker',
      connectionId: 'synthetic-broker',
      externalAccountId: `synthetic-${id}`,
      asOf: new Date().toISOString(),
    };
    await loadWorkspace(page, workspace);
    await page.route('**/api/sources', route =>
      route.fulfill({ json: { providers: [], connections: [{ id: 'synthetic-broker', status: 'ready' }] } }),
    );
    // The source answers, but its money-in/out coverage is limited to this case's interval.
    await page.route('**/api/insights', async route => {
      const answer = await (await route.fetch()).json();
      // A connected account with no saved details has no entry: one shaped like another account's stands in.
      const template = answer.accounts?.[other];
      if (!template?.change) return route.fulfill({ json: answer });
      answer.accounts[id] = { ...template, ...answer.accounts[id] };
      answer.accounts[id].change = {
        ...template.change,
        startDate: '2026-08-01',
        cashMovementsComplete: false,
        coverage: { from, to },
      };
      await route.fulfill({ json: answer });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#/investments');
    const health = page.getByRole('complementary', { name: 'Data needing attention', exact: true });
    const chip = health.getByRole('button', { name: '1 account with gaps in its history' });
    await expect(chip).not.toHaveClass(/urgent/);
    await chip.click();
    const list = page.locator('.health-list');
    await expect(list).toContainText(said);
    await expect(list.getByRole('button', { name: 'Open sources' })).toHaveCount(0);
    expect(await fitsWidth(page)).toBeTruthy();
    await list.getByRole('button', { name: 'See account', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#/investments/${id}`));
  });
}

test('a period whose payments can’t be read shows none of the last period’s, and trying again brings its own', async ({
  page,
}) => {
  await page.goto('/#/cash-flow');
  const rows = page.locator('.transactions-table .row-open');
  await expect(rows.first()).toBeVisible();
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  let failing = true;
  await page.route('**/api/transactions', async route => {
    await held;
    if (failing) await route.fulfill({ status: 503, json: { error: 'Failed' } });
    else await route.continue();
  });
  await page.getByRole('button', { name: 'Previous period' }).first().click();
  // While it loads the last rows can be seen, but not opened or edited.
  await expect(page.locator('.table-wrap[inert] .transactions-table')).toHaveCount(1);
  release();
  await expect(page.getByText('Could not load transactions.', { exact: true })).toBeVisible();
  await expect(rows).toHaveCount(0);
  await expect(page.locator('.table-wrap[aria-busy]')).toHaveCount(0);
  failing = false;
  await page.getByRole('button', { name: 'Retry transactions', exact: true }).click();
  await expect(rows.first()).toBeVisible();
  await expect(page.locator('.transactions-table')).toContainText('Sep');
});
