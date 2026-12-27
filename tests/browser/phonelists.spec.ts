// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Lists a phone reads without scrolling sideways or breaking names: each row has its mark, its name and one figure,
// and opens to the rest.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, type Locator, test } from './clock';
import { chooseView } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

/** How many lines a text takes. */
const lines = (text: Locator) =>
  text.evaluate(e => {
    const range = document.createRange();
    range.selectNodeContents(e);
    return new Set([...range.getClientRects()].map(r => Math.round(r.top))).size;
  });

test.beforeEach(async ({ page }) => {
  const workspace = demoWorkspace();
  workspace.accounts.push({
    id: 'pension',
    name: 'Example workplace pension',
    institution: 'Manual',
    kind: 'Investments',
    currency: 'EUR',
    amount: '30000.00',
    asOf: '2026-10-01',
    fx: '1',
    fxDate: '2026-10-01',
    lockedUntil: 2046,
  });
  await loadWorkspace(page, workspace);
  await page.setViewportSize({ width: 360, height: 800 });
});

test('locked money and sales open to every column a computer shows, each with its mark', async ({ page }) => {
  // Logos are off on the test server: turn them on, and note what is asked for.
  await page.route('**/api/settings', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), logos: true, logosForcedOff: false } });
  });
  const pictures: URLSearchParams[] = [];
  await page.route('**/api/logo?**', route => {
    pictures.push(new URL(route.request().url()).searchParams);
    return route.fulfill({ status: 404 });
  });
  await page.goto('/#/planning/retirement');
  const locked = page.getByRole('list', { name: 'Locked money' });
  await expect(locked.locator('.phone-row-name')).toContainText('Example workplace pension');
  await expect(locked.locator('.phone-row-name')).toContainText('Opens 2046');
  await locked.locator('summary').click();
  for (const name of ['Today', 'Return', 'In today’s money']) {
    await expect(locked.getByText(name, { exact: true })).toBeVisible();
  }

  await page.route('**/api/journal/after', route =>
    route.fulfill({
      json: {
        rows: [
          {
            name: 'Example Holdings International',
            symbol: 'EXON.DE',
            soldOn: '2026-05-01',
            status: 'ready',
            after: { 30: 4, 90: -2, 365: null },
            latest: { move: 12, date: '2026-10-20' },
          },
          { name: 'Example Two', symbol: 'EXTWO.DE', soldOn: '2026-06-01', status: 'missing', after: {}, latest: null },
          {
            name: 'Example Coin',
            symbol: 'EXCOIN-USD',
            logo: { symbol: 'EXCOIN', crypto: true },
            soldOn: '2026-05-02',
            status: 'ready',
            after: { 30: 1, 90: 1, 365: null },
            latest: { move: 1, date: '2026-10-20' },
          },
        ],
        summary: [
          { days: 30, known: 1, higher: 1, average: 4 },
          { days: 90, known: 1, higher: 0, average: -2 },
          { days: 365, known: 0, higher: 0, average: null },
        ],
        waiting: 0,
        omitted: 0,
      },
    }),
  );
  await page.goto('/#/investments');
  await chooseView(page, 'Everything');
  const sales = page.getByRole('list', { name: 'After you sold' });
  await expect(sales.locator('.avatar')).toHaveCount(3);
  // A coin is looked up as a coin, by its own letters; a symbol no source classifies keeps its initials.
  await sales.locator('li').nth(2).scrollIntoViewIfNeeded();
  await expect.poll(() => pictures.filter(p => p.get('id') === 'EXCOIN').map(p => p.get('type'))).toEqual(['crypto']);
  expect(pictures.filter(p => /EXON|EXTWO|EXCOIN-/.test(p.get('id') ?? ''))).toEqual([]);
  const first = sales.locator('li').first();
  await expect(first.locator('.phone-row-value')).toContainText('+12%');
  await first.locator('summary').click();
  await expect(first.getByText('90 days on')).toBeVisible();
  await expect(first).toContainText('-2%');
  // Without prices there is no figure, and the row says why.
  await expect(sales.locator('li').nth(1)).toContainText('No prices for this one');
  await expect(sales.locator('li').nth(1).locator('.phone-row-value strong')).toHaveText('—');
  expect(await fitsWidth(page)).toBeTruthy();
});

test('an account’s bank and date run under its name and amount, and securities show their marks', async ({ page }) => {
  await page.goto('/#/assets');
  const rows = page.locator('.account-main');
  await expect(rows.first()).toBeVisible();
  for (const row of await rows.all()) {
    expect(await lines(row.locator('.grow > small').first()), (await row.textContent())!).toBeLessThanOrEqual(2);
  }
  await page.goto('/#/settings/securities');
  const securities = page.locator('.securities-table tbody tr');
  await expect(securities.first()).toBeVisible();
  expect(await securities.locator('.avatar').count()).toBe(await securities.count());
  expect(await fitsWidth(page)).toBeTruthy();
});
